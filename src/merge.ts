/**
 * The merge engine: sources -> claims -> questions -> resolved CV object.
 *
 * Nothing here prompts or prints. `reconcile.ts` drives the question list and
 * `build.ts` drives the resolution; both share this module so that what you are
 * asked about and what gets exported can never disagree.
 */

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { COLLECTIONS, SINGLETONS } from "./schema.ts";
import type { CollectionName } from "./schema.ts";
import {
  CUSTOM,
  OMIT,
  canonical,
  sameValue,
} from "./model.ts";
import type {
  Claim,
  Decision,
  DecisionFile,
  Question,
  SourceFile,
  Warning,
} from "./model.ts";

/* -------------------------------------------------------------------------- */
/*  Loading                                                                    */
/* -------------------------------------------------------------------------- */

export function loadSources(dir: string): SourceFile[] {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  const sources = files.map((f) => {
    const parsed = JSON.parse(readFileSync(join(dir, f), "utf8")) as SourceFile;
    if (!parsed.id) throw new Error(`${f}: source is missing an "id"`);
    return parsed;
  });

  const seen = new Set<string>();
  for (const s of sources) {
    if (seen.has(s.id)) throw new Error(`duplicate source id "${s.id}"`);
    seen.add(s.id);
  }
  return sources;
}

export function loadDecisions(file: string): DecisionFile {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as DecisionFile;
  } catch {
    return { version: 1, decisions: {} };
  }
}

/* -------------------------------------------------------------------------- */
/*  Claims                                                                     */
/* -------------------------------------------------------------------------- */

const KNOWN = new Set<string>([...Object.keys(COLLECTIONS), ...Object.keys(SINGLETONS)]);

/** English first — the website serves it at `/` and declares `Text { en, es }`. */
export const LANGS = ["en", "es"] as const;

/** An object whose keys are only language codes mapping to strings. */
export function isBilingual(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entries = Object.entries(value as Record<string, unknown>);
  return (
    entries.length > 0 &&
    entries.every(
      ([k, v]) => (LANGS as readonly string[]).includes(k) && typeof v === "string",
    )
  );
}

/**
 * Flatten every source record into per-field claims, then append the synthetic
 * `derived` source that counts things the sworn grid also declares by hand.
 */
export function collectClaims(
  sources: SourceFile[],
  decisions: Record<string, Decision> = {},
): Map<string, Claim[]> {
  const claims = new Map<string, Claim[]>();

  const push = (c: Claim) => {
    const list = claims.get(c.path);
    if (list) list.push(c);
    else claims.set(c.path, [c]);
  };

  for (const source of sources) {
    for (const record of source.records) {
      if (!KNOWN.has(record.collection)) {
        throw new Error(
          `source "${source.id}": unknown collection "${record.collection}" ` +
            `(record "${record.key}")`,
        );
      }
      for (const [field, value] of Object.entries(record.fields)) {
        if (value === undefined) continue;
        // A bilingual value becomes one claim per language, so that a source
        // supplying only Spanish and one supplying only English complement each
        // other instead of colliding.
        const parts = isBilingual(value)
          ? Object.entries(value as Record<string, string>).map(
              ([lang, text]) => [`${field}.${lang}`, text] as const,
            )
          : ([[field, value]] as const);

        for (const [name, part] of parts) {
          push({
            path: `${record.collection}/${record.key}/${name}`,
            collection: record.collection,
            key: record.key,
            field: name,
            sourceId: source.id,
            value: part,
            flag: record.flags?.[field] ?? record.flags?.[name],
            note: record.note,
          });
        }
      }
    }
  }

  for (const claim of derivedClaims(claims, decisions)) push(claim);
  return claims;
}

/**
 * Counts computed from the record lists themselves. These deliberately collide
 * with the hand-declared numbers in the UNLP grid so that any drift surfaces as
 * a question instead of silently shipping a stale figure.
 */
function derivedClaims(
  claims: Map<string, Claim[]>,
  decisions: Record<string, Decision>,
): Claim[] {
  /**
   * The value a field will actually end up with.
   *
   * Counting raw claims would ignore your decisions: marking a submitted paper
   * as published has to move the publication count with it, or the exported
   * figure contradicts the list right beside it.
   */
  const effective = (path: string): unknown => {
    const decision = decisions[path];
    const list = claims.get(path);
    if (decision?.source === CUSTOM) return decision.value;
    if (decision?.source === OMIT) return undefined;
    if (decision && list) {
      const picked = list.find((c) => c.sourceId === decision.source);
      if (picked) return picked.value;
    }
    return list?.[0]?.value;
  };

  const keysIn = (collection: string) => {
    const keys = new Set<string>();
    for (const list of claims.values()) {
      for (const c of list) if (c.collection === collection) keys.add(c.key);
    }
    return keys;
  };

  const publicationKeys = keysIn("publications");
  const submitted = new Set(
    [...publicationKeys].filter((k) => effective(`publications/${k}/status`) === "submitted"),
  );

  /** Whole years from the earliest `period.start` in a collection until today. */
  const yearsSince = (collection: string): number | undefined => {
    let earliest: string | undefined;
    for (const list of claims.values()) {
      for (const c of list) {
        if (c.collection !== collection || c.field !== "period") continue;
        const period = effective(c.path) as { start?: string } | null;
        const start = period?.start;
        if (start && (!earliest || start < earliest)) earliest = start;
      }
    }
    if (!earliest) return undefined;
    const from = new Date(`${earliest.length === 4 ? `${earliest}-01` : earliest}-01`.slice(0, 10));
    const years = (Date.now() - from.getTime()) / (365.2425 * 24 * 3600 * 1000);
    return Math.round(years * 10) / 10;
  };

  const counts: Record<string, number | undefined> = {
    journalPublications: [...publicationKeys].filter((k) => !submitted.has(k)).length,
    congressPresentations: keysIn("conferences").size,
    teachingYears: yearsSince("appointments"),
    researchYears: yearsSince("fellowships"),
  };

  return Object.entries(counts)
    .filter(([, value]) => value !== undefined)
    .map(([field, value]) => ({
    path: `metrics/main/${field}`,
    collection: "metrics",
    key: "main",
    field,
    sourceId: "derived",
      value,
      flag: undefined,
      note: "Computed from the records in this repository.",
    }));
}

/* -------------------------------------------------------------------------- */
/*  Questions                                                                  */
/* -------------------------------------------------------------------------- */

function fingerprint(candidates: Array<{ sourceId: string; value: unknown }>): string {
  const stable = [...candidates]
    .sort((a, b) => (a.sourceId < b.sourceId ? -1 : 1))
    .map((c) => `${c.sourceId}=${canonical(c.value)}`)
    .join("|");
  return createHash("sha256").update(stable).digest("hex").slice(0, 12);
}

export type QuestionOptions = {
  /** Also ask about bilingual fields that are missing a language. */
  includeTranslations?: boolean;
  /** Also ask about values that came from a source marked `draft`. */
  includeDrafts?: boolean;
  /** Ids of sources marked `draft` in their source file. */
  draftSources?: Set<string>;
  /**
   * Resolved values, so a translation question can quote the text that actually
   * won and be re-asked when that text changes.
   */
  resolvedValues?: Map<string, unknown>;
};

export function buildQuestions(
  claims: Map<string, Claim[]>,
  decisions: Record<string, Decision>,
  options: QuestionOptions = {},
): Question[] {
  const questions: Question[] = [];
  const drafts = options.draftSources ?? new Set<string>();

  for (const [path, list] of claims) {
    const candidates = list.map((c) => ({ sourceId: c.sourceId, value: c.value }));
    const fp = fingerprint(candidates);
    const answered = decisions[path];
    if (answered && answered.fingerprint === fp) continue;

    const disagree = list.some((c) => !sameValue(c.value, list[0]!.value));
    const flagged = list.find((c) => c.flag);

    if (disagree) {
      questions.push({
        path,
        kind: "conflict",
        reason:
          flagged?.flag ??
          `${list.length} sources disagree about this field.`,
        candidates,
        fingerprint: fp,
      });
      continue;
    }

    if (flagged) {
      questions.push({
        path,
        kind: "flagged",
        reason: flagged.flag!,
        candidates,
        fingerprint: fp,
      });
      continue;
    }

    if (options.includeDrafts && list.every((c) => drafts.has(c.sourceId))) {
      questions.push({
        path,
        kind: "draft",
        reason: "This value was drafted here, not taken from any source document.",
        candidates,
        fingerprint: fp,
      });
    }
  }

  if (options.includeTranslations) {
    for (const [path, list] of claims) {
      const dot = path.lastIndexOf(".");
      const lang = path.slice(dot + 1);
      if (!(LANGS as readonly string[]).includes(lang)) continue;

      const other = lang === "es" ? "en" : "es";
      const twin = `${path.slice(0, dot)}.${other}`;
      if (claims.has(twin)) continue;

      // Quote the text that actually won, and fingerprint against it: change
      // which original you picked and the translation comes back for review
      // instead of silently describing the old one.
      const original = options.resolvedValues?.get(path) ?? list[0]!.value;
      const from = list.find((c) => sameValue(c.value, original)) ?? list[0]!;
      const fp = `translated-from:${fingerprint([{ sourceId: lang, value: original }])}`;
      if (decisions[twin]?.fingerprint === fp) continue;

      questions.push({
        path: twin,
        kind: "translation",
        reason:
          `The site needs both languages — its \`Text\` has no fallback. ` +
          `The ${lang === "es" ? "Spanish" : "English"} text is shown below.`,
        candidates: [{ sourceId: from.sourceId, value: original }],
        fingerprint: fp,
      });
    }
  }

  const order: Record<string, number> = { conflict: 0, flagged: 1, translation: 2, draft: 3 };
  return questions.sort(
    (a, b) => order[a.kind]! - order[b.kind]! || (a.path < b.path ? -1 : 1),
  );
}

/* -------------------------------------------------------------------------- */
/*  Resolution                                                                 */
/* -------------------------------------------------------------------------- */

export type Resolution = {
  /** path -> chosen value (paths resolved to OMIT are absent). */
  values: Map<string, unknown>;
  /** path -> source id that supplied the winning value. */
  provenance: Map<string, string>;
  /** "collection/key" of records struck out wholesale by the editor. */
  hidden: Set<string>;
  warnings: Warning[];
};

/**
 * The fingerprint a decision at this path must carry to still count.
 *
 * The editor writes values for fields that were never in the question queue, so
 * it asks for the fingerprint rather than inventing one.
 */
export function fingerprintFor(claims: Map<string, Claim[]>, path: string): string {
  const list = claims.get(path);
  if (!list) return "manual";
  return fingerprint(list.map((c) => ({ sourceId: c.sourceId, value: c.value })));
}

export function resolve(
  claims: Map<string, Claim[]>,
  decisions: Record<string, Decision>,
  sources: SourceFile[],
): Resolution {
  const priority = new Map(sources.map((s) => [s.id, s.priority]));
  priority.set("derived", 0);

  const values = new Map<string, unknown>();
  const provenance = new Map<string, string>();
  const warnings: Warning[] = [];

  // A decision addressed at a whole record ("positions/goodbives") rather than
  // one of its fields deletes it, sources and all.
  const hidden = new Set<string>();
  for (const [path, decision] of Object.entries(decisions)) {
    if (decision.source === OMIT && path.split("/").length === 2) hidden.add(path);
  }

  for (const [path, list] of claims) {
    if (hidden.has(`${list[0]!.collection}/${list[0]!.key}`)) continue;
    const candidates = list.map((c) => ({ sourceId: c.sourceId, value: c.value }));
    const fp = fingerprint(candidates);
    const decision = decisions[path];

    if (decision && decision.fingerprint === fp) {
      if (decision.source === OMIT) continue;
      if (decision.source === CUSTOM) {
        values.set(path, decision.value);
        provenance.set(path, "manual");
        continue;
      }
      const picked = list.find((c) => c.sourceId === decision.source);
      if (picked) {
        values.set(path, picked.value);
        provenance.set(path, picked.sourceId);
        continue;
      }
      warnings.push({
        severity: "warn",
        code: "decision-source-gone",
        path,
        message: `Recorded answer points at source "${decision.source}", which no longer claims this field.`,
      });
    } else if (decision) {
      warnings.push({
        severity: "warn",
        code: "decision-stale",
        path,
        message: "The sources changed since this was answered; re-run `npm run reconcile`.",
      });
    }

    const disagree = list.some((c) => !sameValue(c.value, list[0]!.value));
    const best = [...list].sort(
      (a, b) => (priority.get(b.sourceId) ?? 0) - (priority.get(a.sourceId) ?? 0),
    )[0]!;

    if (disagree) {
      warnings.push({
        severity: "error",
        code: "unresolved-conflict",
        path,
        message:
          `Unresolved: ${list
            .map((c) => `${c.sourceId}=${short(c.value)}`)
            .join(" vs ")}. Falling back to "${best.sourceId}".`,
      });
    }

    values.set(path, best.value);
    provenance.set(path, best.sourceId);
  }

  // Hand-written answers for fields no source supplies at all — in practice the
  // translations filled in via `npm run reconcile -- --translations`.
  for (const [path, decision] of Object.entries(decisions)) {
    if (claims.has(path)) continue;
    if (decision.source !== CUSTOM || decision.value === undefined) continue;
    if (hidden.has(path.split("/").slice(0, 2).join("/"))) continue;
    values.set(path, decision.value);
    provenance.set(path, "manual");
  }

  return { values, provenance, hidden, warnings };
}

function short(value: unknown): string {
  const s = canonical(value);
  return s.length > 60 ? `${s.slice(0, 57)}…` : s;
}

/* -------------------------------------------------------------------------- */
/*  Assembly                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * How confident we are in a record, judged by how the sources behaved:
 * `disputed` if any of its fields is still contested, `confirmed` if at least
 * two independent sources agreed on everything, `single-source` otherwise.
 */
function recordConfidence(fields: Claim[][]): "confirmed" | "single-source" | "disputed" {
  let maxSources = 0;
  for (const list of fields) {
    const real = list.filter((c) => c.sourceId !== "derived");
    if (real.some((c) => !sameValue(c.value, real[0]?.value))) return "disputed";
    maxSources = Math.max(maxSources, new Set(real.map((c) => c.sourceId)).size);
  }
  return maxSources >= 2 ? "confirmed" : "single-source";
}

/** Group resolved values back into the nested CV object. */
export function assemble(
  claims: Map<string, Claim[]>,
  resolution: Resolution,
  generatedAt: string,
): Record<string, unknown> {
  /** record id ("positions/snappler") -> field name -> the claims behind it. */
  const byRecord = new Map<string, Map<string, Claim[]>>();
  const record = (id: string) => {
    let rec = byRecord.get(id);
    if (!rec) byRecord.set(id, (rec = new Map()));
    return rec;
  };

  for (const list of claims.values()) {
    const { collection, key, field } = list[0]!;
    if (resolution.hidden.has(`${collection}/${key}`)) continue;
    record(`${collection}/${key}`).set(field, list);
  }
  // Fields that exist only because they were typed in by hand.
  for (const path of resolution.values.keys()) {
    if (claims.has(path)) continue;
    const [collection, key, field] = splitPath(path);
    if (!collection || !key || !field) continue;
    const rec = record(`${collection}/${key}`);
    if (!rec.has(field)) rec.set(field, []);
  }

  const out: Record<string, unknown> = {
    schemaVersion: "1.0.0",
    generatedAt,
  };

  for (const name of Object.keys(SINGLETONS)) {
    const rec = byRecord.get(`${name}/main`);
    out[name] = rec ? buildRecord(name, "main", rec, resolution, false) : {};
  }

  for (const name of Object.keys(COLLECTIONS) as CollectionName[]) {
    const wantsKey = "key" in COLLECTIONS[name].shape;
    const wantsConfidence = "confidence" in COLLECTIONS[name].shape;
    const items: Array<Record<string, unknown>> = [];
    for (const [id, rec] of byRecord) {
      const slash = id.indexOf("/");
      if (id.slice(0, slash) !== name) continue;
      const key = id.slice(slash + 1);
      const built = buildRecord(name, key, rec, resolution, wantsConfidence);
      if (wantsKey) built.key = key;
      items.push(built);
    }
    out[name] = sortCollection(name, items);
  }

  return out;
}

/** "positions/snappler/role.en" -> ["positions", "snappler", "role.en"] */
function splitPath(path: string): [string, string, string] {
  const first = path.indexOf("/");
  const second = path.indexOf("/", first + 1);
  return [path.slice(0, first), path.slice(first + 1, second), path.slice(second + 1)];
}

function buildRecord(
  collection: string,
  key: string,
  fields: Map<string, Claim[]>,
  resolution: Resolution,
  withConfidence: boolean,
): Record<string, unknown> {
  const built: Record<string, unknown> = {};
  for (const field of fields.keys()) {
    const path = `${collection}/${key}/${field}`;
    if (!resolution.values.has(path)) continue;
    const dot = field.indexOf(".");
    if (dot < 0) {
      built[field] = resolution.values.get(path);
    } else {
      // "title.es" rebuilds into { title: { es: … } }
      const outer = field.slice(0, dot);
      const lang = field.slice(dot + 1);
      const group = (built[outer] ??= {}) as Record<string, unknown>;
      group[lang] = resolution.values.get(path);
    }
  }

  // Emit language keys in LANGS order rather than whichever source landed
  // first, so the export diffs cleanly and matches the site's `Text { en, es }`.
  for (const [field, value] of Object.entries(built)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const group = value as Record<string, unknown>;
    const keys = Object.keys(group);
    if (keys.length === 0 || !keys.every((k) => (LANGS as readonly string[]).includes(k))) continue;
    built[field] = Object.fromEntries(
      LANGS.filter((lang) => lang in group).map((lang) => [lang, group[lang]]),
    );
  }

  if (withConfidence) built.confidence = recordConfidence([...fields.values()]);
  return built;
}

/** Newest first, which is what a CV wants everywhere it applies. */
function sortCollection(
  name: string,
  items: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  const stamp = (item: Record<string, unknown>): string => {
    const period = item.period as { start?: string; ongoing?: boolean } | undefined;
    if (period?.start) return (period.ongoing ? "9999" : "") + period.start;
    if (typeof item.date === "string") return item.date;
    if (typeof item.year === "number") return String(item.year);
    return "";
  };
  // Anything carrying an explicit `order` is ordered by hand — sections,
  // groups, summary paragraphs.
  if (items.every((item) => typeof item.order === "number")) {
    return items.sort((a, b) => (a.order as number) - (b.order as number));
  }

  const chronological = new Set([
    "positions",
    "appointments",
    "education",
    "fellowships",
    "courses",
    "publications",
    "conferences",
    "awards",
    "supervision",
  ]);
  if (!chronological.has(name)) return items;
  return items.sort((a, b) => (stamp(a) < stamp(b) ? 1 : stamp(a) > stamp(b) ? -1 : 0));
}
