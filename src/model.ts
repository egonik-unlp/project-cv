/**
 * Types shared by the loader, the merge engine and the CLI.
 *
 * The reconciliation model is deliberately small:
 *
 *   source record  ──▶  claims (one per field)  ──▶  question (if they disagree)
 *                                                └─▶  decision (what you chose)
 *
 * A *claim* is one source asserting one value for one field path. A *question*
 * is raised whenever the claims for a path disagree, or whenever a source
 * explicitly flags a field as needing a human look. A *decision* records your
 * answer, fingerprinted so that it is invalidated only if the underlying
 * candidates actually change.
 */

/** A raw extracted document, as stored in `sources/*.json`. */
export type SourceFile = {
  id: string;
  label: string;
  /** The file this data was transcribed from, for auditability. */
  document: string;
  lang: "es" | "en";
  /**
   * Tie-breaker used only when a conflict is left unresolved. Higher wins.
   * Sworn/official documents outrank informal ones.
   */
  priority: number;
  /**
   * Collections this document claims to list *completely*. Any record that
   * another source contributes but this one omits is then reported as a gap.
   */
  exhaustive?: string[];
  /**
   * True when the contents were written here rather than transcribed from a
   * document — currently only the drafted English translations. Build reports
   * these separately so nothing invented ships unnoticed.
   */
  draft?: boolean;
  notes?: string;
  records: SourceRecord[];
};

export type SourceRecord = {
  /** Collection name from schema.ts, e.g. "positions". Singletons use "profile". */
  collection: string;
  /** Stable slug identifying the same real-world entity across sources. */
  key: string;
  fields: Record<string, unknown>;
  /** field name -> why a human must confirm it even if nothing conflicts. */
  flags?: Record<string, string>;
  /** Free note attached to the record, shown while answering questions. */
  note?: string;
};

/** One source asserting one value at one path. */
export type Claim = {
  path: string;
  collection: string;
  key: string;
  field: string;
  sourceId: string;
  value: unknown;
  flag?: string;
  note?: string;
};

export type QuestionKind =
  /** Sources assert different values. */
  | "conflict"
  /** One value, but a source flagged it for a human look. */
  | "flagged"
  /** A bilingual field is missing one of its languages. */
  | "translation"
  /** The only value came from a source marked `draft`. */
  | "draft";

export type Question = {
  path: string;
  kind: QuestionKind;
  /** Why this is being asked. */
  reason: string;
  candidates: Array<{ sourceId: string; value: unknown }>;
  /** Changes only when the candidate set changes, invalidating stale answers. */
  fingerprint: string;
};

/** The value was typed by hand rather than taken from a source. */
export const CUSTOM = "__custom__";
/** Drop the field from the export entirely. */
export const OMIT = "__omit__";

export type Decision = {
  path: string;
  /** A source id, or CUSTOM / OMIT. */
  source: string;
  /** Present when `source` is CUSTOM. */
  value?: unknown;
  fingerprint: string;
  note?: string;
  decidedAt: string;
};

export type DecisionFile = {
  version: 1;
  decisions: Record<string, Decision>;
};

/** A consistency problem that is reported but does not block the build. */
export type Warning = {
  severity: "error" | "warn" | "info";
  code: string;
  path: string;
  message: string;
};

/** Stable stringify so that fingerprints and equality do not depend on key order. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
}

export function sameValue(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}
