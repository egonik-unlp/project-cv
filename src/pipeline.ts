/**
 * The whole sources -> export pipeline in one call.
 *
 * `build.ts` (CLI), `reconcile.ts` (CLI) and `serve.ts` (web UI) all go through
 * here, so what you are asked, what you see previewed and what gets written can
 * never come apart.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { assemble, buildQuestions, collectClaims, loadDecisions, loadSources, resolve } from "./merge.ts";
import { runChecks } from "./checks.ts";
import { COLLECTIONS, CV, SINGLETONS, ViewExport } from "./schema.ts";
import { defaultView, project, viewsOf } from "./project.ts";
import { languageOf, styleFor, toLatex } from "./latex.ts";
import type { Claim, DecisionFile, Question, SourceFile, Warning } from "./model.ts";
import { DECISIONS_FILE, OUT_DIR, SOURCES_DIR } from "./paths.ts";

export type Built = {
  generatedAt: string;
  sources: SourceFile[];
  claims: Map<string, Claim[]>;
  decisionFile: DecisionFile;
  questions: Question[];
  provenance: Map<string, string>;
  /** "collection/key" of records the editor struck out. */
  hiddenRecords: Set<string>;
  /** The assembled document before validation — always present. */
  raw: Record<string, unknown>;
  /** The validated document, or null when it does not satisfy the schema. */
  data: z.infer<typeof CV> | null;
  issues: Array<{ path: string; message: string }>;
  warnings: Warning[];
};

export type PipelineOptions = {
  /**
   * Missing translations are asked about by default: the website's `Text` needs
   * both languages, so a gap blocks the build rather than degrading quietly.
   */
  includeTranslations?: boolean;
  includeDrafts?: boolean;
};

export function runPipeline(options: PipelineOptions = {}): Built {
  const generatedAt = new Date().toISOString();
  const sources = loadSources(SOURCES_DIR);
  const decisionFile = loadDecisions(DECISIONS_FILE);
  const claims = collectClaims(sources, decisionFile.decisions);
  const resolution = resolve(claims, decisionFile.decisions, sources);
  const raw = assemble(claims, resolution, generatedAt);

  const parsed = CV.safeParse(raw);
  const issues = parsed.success
    ? []
    : parsed.error.issues.map((i) => ({
        path: i.path.join(".") || "(root)",
        message: i.message,
      }));

  const questions = buildQuestions(claims, decisionFile.decisions, {
    includeTranslations: options.includeTranslations !== false,
    includeDrafts: options.includeDrafts,
    draftSources: new Set(sources.filter((s) => s.draft).map((s) => s.id)),
    resolvedValues: resolution.values,
  });

  const warnings: Warning[] = [
    ...resolution.warnings,
    ...runChecks(raw, claims, sources, generatedAt.slice(0, 10)),
    ...draftWarnings(sources, resolution.provenance),
  ];

  return {
    generatedAt,
    sources,
    claims,
    decisionFile,
    questions,
    provenance: resolution.provenance,
    hiddenRecords: resolution.hidden,
    raw,
    data: parsed.success ? parsed.data : null,
    issues,
    warnings,
  };
}

/** Surface anything that came from a source marked `draft`. */
function draftWarnings(sources: SourceFile[], provenance: Map<string, string>): Warning[] {
  const drafts = new Set(sources.filter((s) => s.draft).map((s) => s.id));
  const paths = [...provenance].filter(([, id]) => drafts.has(id)).map(([path]) => path);
  if (paths.length === 0) return [];
  return [
    {
      // Both languages are mandatory, so drafted text is not a garnish any more
      // — it is content the site will render. Worth a warning, not a note.
      severity: "warn",
      code: "drafted-value",
      path: "(various)",
      message:
        `${paths.length} field(s) use drafted text rather than a source document, and ` +
        "will be published as-is: " +
        `${paths.slice(0, 8).join(", ")}${paths.length > 8 ? ", …" : ""}. ` +
        "Review them with `npm run reconcile -- --drafts`.",
    },
  ];
}

/**
 * Can this field be dropped from the export without breaking the schema?
 *
 * The UI asks so it can refuse to offer "omit" on a field the schema requires —
 * otherwise the answer is accepted and the build fails much later, with a
 * validation error that never mentions the choice that caused it.
 *
 * A language sub-path (`role.en`) always counts as required: `Bilingual` needs
 * both halves, so dropping one is invalid even when the parent field is not.
 */
export function isRequiredPath(path: string): boolean {
  const firstSlash = path.indexOf("/");
  const collection = path.slice(0, firstSlash);
  const field = path.slice(path.indexOf("/", firstSlash + 1) + 1);
  if (field.includes(".")) return true;

  const shapes = COLLECTIONS as Record<string, { shape: Record<string, z.ZodType> }>;
  const singles = SINGLETONS as Record<string, { shape: Record<string, z.ZodType> }>;
  const member = (shapes[collection]?.shape ?? singles[collection]?.shape)?.[field];
  if (!member) return false;

  // Optional members accept `undefined`; required ones do not.
  return !member.safeParse(undefined).success;
}

/**
 * Remove anything marked `visibility: "private"` from the website export.
 *
 * A private section takes its contents with it: any collection that no public
 * section still claims is emptied, so hiding a block cannot leave its records
 * sitting in the JSON for anyone who looks.
 */
export function stripPrivate(data: z.infer<typeof CV>): Record<string, unknown> {
  const publicSections = data.sections.filter((s) => s.visibility === "public");
  const stillShown = new Set(publicSections.flatMap((s) => s.contains));

  const out: Record<string, unknown> = {
    ...data,
    contact: data.contact.filter((c) => c.visibility === "public"),
    sections: publicSections,
  };

  for (const section of data.sections) {
    if (section.visibility === "public") continue;
    for (const name of section.contains) {
      if (!stillShown.has(name) && Array.isArray(out[name])) out[name] = [];
    }
  }
  return out;
}

/** Write out/. Requires a document that validated; returns the file names. */
export function writeOutputs(built: Built, includePrivate = false): string[] {
  if (!built.data) throw new Error("refusing to write an export that does not validate");

  mkdirSync(OUT_DIR, { recursive: true });
  mkdirSync(join(OUT_DIR, "views"), { recursive: true });
  mkdirSync(join(OUT_DIR, "latex"), { recursive: true });
  const written: string[] = [];
  const write = (name: string, contents: string) => {
    writeFileSync(join(OUT_DIR, name), contents);
    written.push(name);
  };

  const publicData = stripPrivate(built.data);

  // Two shapes, two schemas. `databank.json` is every record; a view export is
  // one arrangement of some of them, and they are not interchangeable.
  const asJsonSchema = (schema: z.ZodType, title: string, description: string) =>
    `${JSON.stringify(
      {
        $id: `https://gonik.ar/cv/${title}.schema.json`,
        title,
        description,
        ...inlineAnonymous(
          z.toJSONSchema(schema, { target: "draft-2020-12", io: "output", reused: "ref" }),
        ),
      },
      null,
      2,
    )}\n`;

  write(
    "databank.schema.json",
    asJsonSchema(CV, "Databank", "Every CV record, in no particular arrangement."),
  );
  write(
    "view.schema.json",
    asJsonSchema(
      ViewExport,
      "CvView",
      "One CV: a view's structure plus only the records that view shows. " +
        "Describes out/cv.json and every file in out/views/.",
    ),
  );

  // The databank: every record, in no particular arrangement.
  write("databank.json", `${JSON.stringify(publicData, null, 2)}\n`);

  // One file per view — each a complete CV, holding only what that view shows.
  const projections = viewsOf(built.data).map((view) => ({
    view,
    data: project(publicData as z.infer<typeof CV>, view.key),
  }));
  const projected = new Map<string, unknown>();
  for (const { view, data } of projections) {
    // The export the schema advertises must be the export we write.
    const checked = ViewExport.safeParse(data);
    if (!checked.success) {
      const detail = checked.error.issues
        .map((i) => `    ${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("\n");
      throw new Error(`view "${view.key}" does not satisfy ViewExport:\n${detail}`);
    }
    // Write the *parsed* value, not the input: the published schema says
    // `additionalProperties: false`, and parsing is what drops anything extra.
    // Writing the original would let a stray key into a file its own schema
    // rejects.
    write(`views/${view.key}.json`, `${JSON.stringify(checked.data, null, 2)}\n`);
    projected.set(view.key, checked.data);

    // The same CV as a LaTeX document. Only the source is written here —
    // compiling it needs a TeX engine, which the UI and `npm run pdf` offer but
    // the build does not require.
    write(
      `latex/${view.key}.tex`,
      toLatex(
        checked.data as never,
        styleFor(built.data!.styles, view.key),
        languageOf(view),
      ),
    );
  }

  // `cv.json` stays the default view, so anything already reading it keeps working.
  const fallback = defaultView(built.data);
  const main = projected.get(fallback?.key ?? "") ?? publicData;
  write("cv.json", `${JSON.stringify(main, null, 2)}\n`);

  // Self-contained on purpose: a website can copy this one file in without
  // needing this repo's tsconfig. It was validated against src/schema.ts above.
  write(
    "cv.ts",
    [
      "// Generated by `npm run build` from sources/ + decisions.json. Do not edit.",
      "// Validated against src/schema.ts at build time; see out/view.schema.json.",
      `// This is the "${fallback?.key ?? "default"}" view; out/views/ holds the rest,`,
      "// and out/databank.json holds every record regardless of view.",
      "",
      `export const cv = ${JSON.stringify(main, null, 2)} as const;`,
      "",
      "export type CVData = typeof cv;",
      "",
      "export default cv;",
      "",
    ].join("\n"),
  );

  if (includePrivate) {
    write("cv.private.json", `${JSON.stringify(built.data, null, 2)}\n`);
  }

  write(
    "provenance.json",
    `${JSON.stringify(
      Object.fromEntries([...built.provenance].sort(([a], [b]) => (a < b ? -1 : 1))),
      null,
      2,
    )}\n`,
  );
  write("report.md", buildReport(built));

  return written;
}

/**
 * Fold Zod's auto-named `__schemaN` definitions back inline.
 *
 * `reused: "ref"` extracts anything it sees twice, named or not. The named ones
 * are the point — they become `struct Publication` on the far side — but an
 * anonymous `{ type: "string" }` under `$defs` only yields a pointless
 * `type Schema0 = String`, so it is better inlined.
 */
function inlineAnonymous(schema: Record<string, unknown>): Record<string, unknown> {
  const defs = (schema.$defs ?? {}) as Record<string, Record<string, unknown>>;
  const anonymous = Object.keys(defs).filter((k) => /^__schema\d+$/.test(k));
  if (anonymous.length === 0) return schema;

  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== "object") return node;

    const obj = node as Record<string, unknown>;
    const ref = typeof obj.$ref === "string" ? obj.$ref : null;
    const name = ref?.startsWith("#/$defs/") ? ref.slice("#/$defs/".length) : null;
    if (name && anonymous.includes(name)) {
      // Keep any siblings of `$ref` (description, default) alongside the body.
      const { $ref, ...rest } = obj;
      void $ref;
      return { ...walk(defs[name]) as object, ...rest };
    }
    return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, walk(v)]));
  };

  const out = walk({ ...schema, $defs: undefined }) as Record<string, unknown>;
  const kept = Object.fromEntries(
    Object.entries(defs).filter(([k]) => !anonymous.includes(k)).map(([k, v]) => [k, walk(v)]),
  );
  delete out.$defs;
  return { ...out, $defs: kept };
}

export function buildReport(built: Built): string {
  const order = { error: 0, warn: 1, info: 2 } as const;
  const sorted = [...built.warnings].sort(
    (a, b) => order[a.severity] - order[b.severity] || (a.path < b.path ? -1 : 1),
  );

  const lines = [
    "# CV reconciliation report",
    "",
    `Generated ${built.generatedAt}.`,
    "",
    "Sources merged:",
    "",
    ...built.sources.map((s) => `- \`${s.id}\` — ${s.label} (from \`${s.document}\`)`),
    "",
  ];

  if (sorted.length === 0) {
    lines.push("No outstanding problems.", "");
    return lines.join("\n");
  }

  for (const severity of ["error", "warn", "info"] as const) {
    const group = sorted.filter((w) => w.severity === severity);
    if (group.length === 0) continue;
    lines.push(
      severity === "error"
        ? "## Errors — these need a decision"
        : severity === "warn"
          ? "## Warnings — probably worth a look"
          : "## Notes",
      "",
    );
    for (const w of group) lines.push(`- **\`${w.path}\`** _(${w.code})_  \n  ${w.message}`);
    lines.push("");
  }

  lines.push("---", "", "Resolve conflicts with `npm run reconcile`, then re-run `npm run build`.", "");
  return lines.join("\n");
}
