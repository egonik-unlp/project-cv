/**
 * The local reconciliation + preview app.
 *
 *   npm run ui            http://localhost:4173
 *   PORT=5000 npm run ui
 *
 * Zero dependencies: Node's own http server, a handful of JSON endpoints, and a
 * plain HTML/CSS/JS front end in ui/. State is recomputed from disk on every
 * request, so the preview always reflects what a build would actually write.
 */

import { readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, normalize } from "node:path";

import { isRequiredPath, runPipeline, stripPrivate, writeOutputs } from "./pipeline.ts";
import { fingerprintFor } from "./merge.ts";
import { describeAll } from "./describe.ts";
import { project, viewsOf } from "./project.ts";
import { DEFAULT_STYLE, languageOf, styleFor, toLatex, TYPEFACES } from "./latex.ts";
import { availableEngines, LATEX_DIR, typeset } from "./typeset.ts";
import { CUSTOM, OMIT } from "./model.ts";
import type { Decision } from "./model.ts";
import { DECISIONS_FILE, ROOT } from "./paths.ts";

const PORT = Number(process.env.PORT ?? 4173);
const UI_DIR = join(ROOT, "ui");

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".tex": "text/plain; charset=utf-8",
};

/**
 * Starting values for a brand-new record.
 *
 * Every required field gets an empty value of the right shape, so the record
 * materialises in the editor straight away. The empties fail validation on
 * purpose: the export stays blocked, and the Preview tab names each field still
 * to be filled in. Bilingual fields are seeded per language so that later edits,
 * which address `role.en` directly, cannot be clobbered by the seed object.
 */
function seedFor(collection: string): Record<string, unknown> {
  const spec = describeAll()[collection];
  const seed: Record<string, unknown> = {};
  if (!spec) return seed;

  for (const f of spec.fields) {
    if (f.optional) continue;
    switch (f.kind) {
      case "number":
        seed[f.name] = 0;
        break;
      case "boolean":
        seed[f.name] = false;
        break;
      case "enum":
        seed[f.name] = f.options?.[0] ?? "";
        break;
      case "bilingual":
        seed[`${f.name}.en`] = "";
        seed[`${f.name}.es`] = "";
        break;
      case "period":
        seed[f.name] = { start: "", end: null, ongoing: false };
        break;
      case "chips":
        seed[f.name] = [];
        break;
      case "json":
        seed[f.name] = {};
        break;
      default:
        seed[f.name] = "";
    }
  }
  return seed;
}

/** Everything the front end needs, recomputed from disk. */
function snapshot() {
  const built = runPipeline({ includeTranslations: true, includeDrafts: true });
  const drafts = new Set(built.sources.filter((s) => s.draft).map((s) => s.id));

  return {
    generatedAt: built.generatedAt,
    sources: built.sources.map((s) => ({
      id: s.id,
      label: s.label,
      document: s.document,
      lang: s.lang,
      priority: s.priority,
      draft: Boolean(s.draft),
    })),
    questions: built.questions,
    // Which of those fields the schema will not let you drop.
    required: Object.fromEntries(built.questions.map((q) => [q.path, isRequiredPath(q.path)])),
    decisions: built.decisionFile.decisions,
    // The preview shows the public export, exactly as a website would receive it.
    cv: built.data ? stripPrivate(built.data) : built.raw,
    // The editor needs everything, private records included — they are just as
    // editable, they simply never leave this machine.
    full: built.data ?? built.raw,
    // The databank read through each view, exactly as the export writes it.
    views: built.data ? viewsOf(built.data) : [],
    projections: built.data
      ? Object.fromEntries(
          viewsOf(built.data).map((v) => [
            v.key,
            project(stripPrivate(built.data!) as never, v.key),
          ]),
        )
      : {},
    valid: built.data !== null,
    issues: built.issues,
    warnings: built.warnings,
    provenance: Object.fromEntries(built.provenance),
    draftSources: [...drafts],
    // Field descriptors, so the editor can build controls from the schema.
    spec: describeAll(),
    // What the Design tab needs: the styling of each view, the fallback for a
    // view that has none, the faces on offer and whether a PDF is possible here.
    styles: (built.data?.styles ?? []) as unknown[],
    defaultStyle: DEFAULT_STYLE,
    typefaces: Object.fromEntries(
      Object.entries(TYPEFACES).map(([key, face]) => [key, { label: face.label, css: face.css }]),
    ),
    engines: availableEngines(),
    hidden: [...built.hiddenRecords],
    notes: Object.fromEntries(
      [...built.claims].flatMap(([path, list]) => {
        const note = list.find((c) => c.note)?.note;
        return note ? [[path, note] as const] : [];
      }),
    ),
  };
}

function readDecisions(): Record<string, Decision> {
  try {
    return JSON.parse(readFileSync(DECISIONS_FILE, "utf8")).decisions ?? {};
  } catch {
    return {};
  }
}

function saveDecisions(decisions: Record<string, Decision>) {
  writeFileSync(DECISIONS_FILE, `${JSON.stringify({ version: 1, decisions }, null, 2)}\n`);
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function sendJSON(res: ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(text);
}

function sendFile(res: ServerResponse, path: string, root: string = UI_DIR) {
  // Keep the served tree inside the one directory, whatever the request asked for.
  const resolved = normalize(path);
  if (!resolved.startsWith(root)) {
    res.writeHead(403).end("forbidden");
    return;
  }
  try {
    statSync(resolved);
  } catch {
    res.writeHead(404).end("not found");
    return;
  }
  res.writeHead(200, {
    "content-type": MIME[extname(resolved)] ?? "application/octet-stream",
    "cache-control": "no-store",
  });
  res.end(readFileSync(resolved));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
  const route = `${req.method} ${url.pathname}`;

  try {
    if (route === "GET /api/state") {
      sendJSON(res, 200, snapshot());
      return;
    }

    /* Record one answer. `source` is a source id, or the CUSTOM / OMIT marker. */
    if (route === "POST /api/decision") {
      const body = await readBody(req);
      const path = String(body.path ?? "");
      const source = String(body.source ?? "");
      const fingerprint = String(body.fingerprint ?? "");
      if (!path || !source || !fingerprint) {
        sendJSON(res, 400, { error: "path, source and fingerprint are required" });
        return;
      }
      if (source === CUSTOM && body.value === undefined) {
        sendJSON(res, 400, { error: "a hand-written answer needs a value" });
        return;
      }

      const decisions = readDecisions();
      const decision: Decision = {
        path,
        source,
        fingerprint,
        decidedAt: new Date().toISOString(),
      };
      if (source === CUSTOM) decision.value = body.value;
      if (typeof body.note === "string" && body.note) decision.note = body.note;
      decisions[path] = decision;
      saveDecisions(decisions);

      sendJSON(res, 200, snapshot());
      return;
    }

    /* Undo an answer, putting the question back in the queue. */
    if (route === "DELETE /api/decision") {
      const body = await readBody(req);
      const path = String(body.path ?? "");
      const decisions = readDecisions();
      delete decisions[path];
      saveDecisions(decisions);
      sendJSON(res, 200, snapshot());
      return;
    }

    /*
     * Set one field from the editor.
     *
     * Unlike /api/decision this takes no fingerprint: the editor writes fields
     * that were never in the question queue, so the server derives the right
     * one from the current claims.
     */
    if (route === "PUT /api/field") {
      const body = await readBody(req);
      const path = String(body.path ?? "");
      if (!path || body.value === undefined) {
        sendJSON(res, 400, { error: "path and value are required" });
        return;
      }
      const built = runPipeline();
      const decisions = readDecisions();
      decisions[path] = {
        path,
        source: CUSTOM,
        value: body.value,
        fingerprint: fingerprintFor(built.claims, path),
        decidedAt: new Date().toISOString(),
      };
      saveDecisions(decisions);
      sendJSON(res, 200, snapshot());
      return;
    }

    /*
     * Set several fields at once.
     *
     * One decision per field, exactly as `PUT /api/field` writes them — but one
     * request and one pipeline run, which is what makes applying a whole preset
     * feel like a single act rather than twenty.
     */
    if (route === "PUT /api/fields") {
      const body = await readBody(req);
      const fields = (body.fields ?? {}) as Record<string, unknown>;
      const paths = Object.keys(fields);
      if (paths.length === 0) {
        sendJSON(res, 400, { error: "fields is required" });
        return;
      }
      const built = runPipeline();
      const decisions = readDecisions();
      const now = new Date().toISOString();
      for (const path of paths) {
        decisions[path] = {
          path,
          source: CUSTOM,
          value: fields[path],
          fingerprint: fingerprintFor(built.claims, path),
          decidedAt: now,
        };
      }
      saveDecisions(decisions);
      sendJSON(res, 200, snapshot());
      return;
    }

    /* Add an empty record; the editor fills it in field by field. */
    if (route === "POST /api/record") {
      const body = await readBody(req);
      const collection = String(body.collection ?? "");
      const key = String(body.key ?? "").trim();
      if (!collection || !key) {
        sendJSON(res, 400, { error: "collection and key are required" });
        return;
      }
      if (!/^[a-z0-9][a-z0-9-]*$/.test(key)) {
        sendJSON(res, 400, { error: "key must be lower-case letters, digits and dashes" });
        return;
      }

      const built = runPipeline();
      const exists = [...built.claims.keys()].some((p) => p.startsWith(`${collection}/${key}/`));
      if (exists) {
        sendJSON(res, 409, { error: `${collection}/${key} already exists` });
        return;
      }

      const decisions = readDecisions();
      // Un-delete rather than duplicate, if this key was struck out before.
      delete decisions[`${collection}/${key}`];
      const fields = { ...seedFor(collection), ...(body.fields ?? {}) };
      for (const [field, value] of Object.entries(fields)) {
        decisions[`${collection}/${key}/${field}`] = {
          path: `${collection}/${key}/${field}`,
          source: CUSTOM,
          value,
          fingerprint: "manual",
          decidedAt: new Date().toISOString(),
        };
      }
      saveDecisions(decisions);
      sendJSON(res, 200, snapshot());
      return;
    }

    /* Strike out a whole record, sources included. */
    if (route === "DELETE /api/record") {
      const body = await readBody(req);
      const collection = String(body.collection ?? "");
      const key = String(body.key ?? "");
      if (!collection || !key) {
        sendJSON(res, 400, { error: "collection and key are required" });
        return;
      }
      const decisions = readDecisions();
      const id = `${collection}/${key}`;

      if (body.restore === true) {
        delete decisions[id];
      } else {
        // Drop this record's own field-level edits, then mark it deleted.
        for (const path of Object.keys(decisions)) {
          if (path.startsWith(`${id}/`)) delete decisions[path];
        }
        decisions[id] = {
          path: id,
          source: OMIT,
          fingerprint: "record",
          decidedAt: new Date().toISOString(),
        };
      }
      saveDecisions(decisions);
      sendJSON(res, 200, snapshot());
      return;
    }

    /*
     * The LaTeX source for one view.
     *
     * Generated from the same projection the Preview tab renders, so the two
     * cannot disagree about what is on the CV — only about how it is set.
     */
    if (route === "GET /api/latex") {
      const built = runPipeline();
      if (!built.data) {
        sendJSON(res, 409, { error: "the data does not validate", issues: built.issues });
        return;
      }
      const key = url.searchParams.get("view") ?? "";
      const projection = project(stripPrivate(built.data) as never, key);
      if (!projection) {
        sendJSON(res, 404, { error: `no view "${key}"` });
        return;
      }
      const lang = url.searchParams.get("lang") === "es" ? "es" : url.searchParams.get("lang") === "en" ? "en" : languageOf(projection.view);
      sendJSON(res, 200, {
        view: key,
        lang,
        tex: toLatex(projection, styleFor(built.data.styles, key), lang),
        engines: availableEngines(),
      });
      return;
    }

    /* Write out/latex/<view>.tex, and compile it when a TeX engine is around. */
    if (route === "POST /api/latex") {
      const body = await readBody(req);
      const built = runPipeline();
      if (!built.data) {
        sendJSON(res, 409, { error: "the data does not validate", issues: built.issues });
        return;
      }
      const key = String(body.view ?? "");
      const projection = project(stripPrivate(built.data) as never, key);
      if (!projection) {
        sendJSON(res, 404, { error: `no view "${key}"` });
        return;
      }
      const lang = body.lang === "es" ? "es" : body.lang === "en" ? "en" : languageOf(projection.view);
      const source = toLatex(projection, styleFor(built.data.styles, key), lang);
      const result = typeset(key, source, body.compile !== false);
      sendJSON(res, 200, { ...result, tex: result.tex, source });
      return;
    }

    /*
     * Give a view a style record of its own.
     *
     * Seeded from `DEFAULT_STYLE`, as a set of ordinary `__custom__` decisions —
     * the same thing any edit writes, so it can be reverted field by field.
     */
    if (route === "POST /api/style") {
      const body = await readBody(req);
      const view = String(body.view ?? "");
      if (!view) {
        sendJSON(res, 400, { error: "view is required" });
        return;
      }
      const key = `${view}-style`;
      const decisions = readDecisions();
      delete decisions[`styles/${key}`];
      for (const [field, value] of Object.entries({ view, ...DEFAULT_STYLE })) {
        const path = `styles/${key}/${field}`;
        decisions[path] = {
          path,
          source: CUSTOM,
          value,
          fingerprint: "manual",
          decidedAt: new Date().toISOString(),
        };
      }
      saveDecisions(decisions);
      sendJSON(res, 200, snapshot());
      return;
    }

    /* The compiled PDF, for the viewer in the Design tab. */
    if (req.method === "GET" && url.pathname.startsWith("/pdf/")) {
      const name = url.pathname.slice("/pdf/".length);
      if (!/^[a-z0-9-]+\.pdf$/.test(name)) {
        sendJSON(res, 400, { error: "not a PDF name" });
        return;
      }
      sendFile(res, join(LATEX_DIR, name), LATEX_DIR);
      return;
    }

    /* Write out/. */
    if (route === "POST /api/export") {
      const body = await readBody(req);
      const built = runPipeline();
      if (!built.data) {
        sendJSON(res, 409, { error: "the data does not validate", issues: built.issues });
        return;
      }
      const written = writeOutputs(built, body.includePrivate === true);
      sendJSON(res, 200, { written });
      return;
    }

    /* Reset every answer. */
    if (route === "DELETE /api/decisions") {
      try {
        unlinkSync(DECISIONS_FILE);
      } catch {
        /* already gone */
      }
      sendJSON(res, 200, snapshot());
      return;
    }

    if (req.method !== "GET") {
      sendJSON(res, 405, { error: "method not allowed" });
      return;
    }

    sendFile(res, join(UI_DIR, url.pathname === "/" ? "index.html" : url.pathname));
  } catch (error) {
    sendJSON(res, 500, { error: error instanceof Error ? error.message : String(error) });
  }
});

server.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EADDRINUSE") {
    console.error(
      `\x1b[31mPort ${PORT} is already in use.\x1b[0m Another copy of the UI is ` +
        `probably still running — stop it, or start this one on a different port ` +
        `with \`PORT=${PORT + 1} npm run ui\`.`,
    );
    process.exit(1);
  }
  throw error;
});

server.listen(PORT, () => {
  const open = snapshot();
  console.log(`\x1b[1mCV reconciliation UI\x1b[0m  http://localhost:${PORT}`);
  console.log(
    `\x1b[2m${open.questions.length} open question(s) · ` +
      `${open.warnings.filter((w) => w.severity === "error").length} error(s) · ` +
      `press Ctrl-C to stop\x1b[0m`,
  );
});
