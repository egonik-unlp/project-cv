/**
 * Field descriptors, derived from `src/schema.ts`.
 *
 * The editor renders controls from these rather than from hand-written forms:
 * add a field to the schema and an input for it appears, with the right type,
 * the right options and the right optionality. Nothing to keep in sync.
 *
 * Derivation goes through `z.toJSONSchema()` — a public, stable surface —
 * rather than Zod's internals.
 */

import { z } from "zod";

import { COLLECTIONS, SINGLETONS } from "./schema.ts";

export type FieldKind =
  | "text"
  | "longtext"
  | "number"
  | "boolean"
  | "enum"
  | "url"
  | "date"
  | "bilingual"
  | "period"
  | "chips"
  | "json";

export type FieldSpec = {
  name: string;
  kind: FieldKind;
  optional: boolean;
  nullable: boolean;
  /** For `enum`. */
  options?: string[];
  /** For `number`: whole numbers only. */
  integer?: boolean;
  min?: number;
  max?: number;
};

export type CollectionSpec = {
  name: string;
  /** True for `profile` / `metrics`, which are single records keyed "main". */
  singleton: boolean;
  fields: FieldSpec[];
  /** Field to show as the record's title in a list. */
  titleField?: string;
};

/** Fields the editor manages itself; not user-editable. */
const SYSTEM = new Set(["key", "confidence"]);

/** Long-form text: rendered as a textarea rather than a single line. */
const LONG = new Set(["description", "summary", "text", "notes", "topic", "title", "contribution"]);

/** The first of these present becomes the record's heading in a list. */
const TITLE_ORDER = [
  "organization",
  "title",
  "degree",
  "name",
  "event",
  "student",
  "label",
  "platform",
  "text",
  "value",
];

type JsonSchema = Record<string, any>;

/**
 * Follow a `$ref` back to the definition it points at.
 *
 * Every named type in `src/schema.ts` is registered so that generated code gets
 * `struct Bilingual` rather than an anonymous nested object — which also means
 * `z.toJSONSchema` hoists it into `$defs` and leaves a `$ref` behind. Unresolved,
 * a bilingual field looks like an untyped object and the editor falls back to a
 * JSON textarea for it. Resolving here is what keeps two languages side by side,
 * a from/to/ongoing period, and a select on an enum.
 */
function deref(node: JsonSchema, defs: JsonSchema, seen = new Set<string>()): JsonSchema {
  const ref: unknown = node.$ref;
  if (typeof ref !== "string" || !ref.startsWith("#/$defs/")) return node;

  const name = ref.slice("#/$defs/".length);
  if (seen.has(name) || !defs[name]) return node;
  seen.add(name);

  // Anything alongside the `$ref` — a description, a default — still wins.
  const { $ref, ...rest } = node;
  void $ref;
  return { ...deref(defs[name], defs, seen), ...rest };
}

function unwrapNullable(node: JsonSchema, defs: JsonSchema): { node: JsonSchema; nullable: boolean } {
  const resolved = deref(node, defs);
  const branches: JsonSchema[] | undefined = resolved.anyOf ?? resolved.oneOf;
  if (!branches) return { node: resolved, nullable: false };
  const real = branches.map((b) => deref(b, defs)).filter((b) => b.type !== "null");
  return { node: real[0] ?? resolved, nullable: real.length < branches.length };
}

function kindOf(node: JsonSchema, name: string): FieldKind {
  if (Array.isArray(node.enum)) return "enum";

  switch (node.type) {
    case "string":
      if (node.format === "uri") return "url";
      // PartialDate is the only patterned string in the schema.
      if (typeof node.pattern === "string" && node.pattern.includes("\\d{4}")) return "date";
      return LONG.has(name) ? "longtext" : "text";
    case "number":
    case "integer":
      return "number";
    case "boolean":
      return "boolean";
    case "array":
      return node.items?.type === "string" ? "chips" : "json";
    case "object": {
      const keys = Object.keys(node.properties ?? {});
      if (keys.length === 2 && keys.includes("en") && keys.includes("es")) return "bilingual";
      if (keys.includes("start") && keys.includes("ongoing")) return "period";
      return "json";
    }
    default:
      return "json";
  }
}

function describeShape(schema: z.ZodType, name: string, singleton: boolean): CollectionSpec {
  const json = z.toJSONSchema(schema, { target: "draft-2020-12", io: "output" }) as JsonSchema;
  const defs = (json.$defs ?? {}) as JsonSchema;
  const required = new Set<string>(json.required ?? []);
  const fields: FieldSpec[] = [];

  for (const [field, raw] of Object.entries(json.properties ?? {})) {
    if (SYSTEM.has(field)) continue;
    const { node, nullable } = unwrapNullable(raw as JsonSchema, defs);
    fields.push({
      name: field,
      kind: kindOf(node, field),
      optional: !required.has(field),
      nullable,
      options: node.enum,
      integer: node.type === "integer" || undefined,
      min: node.minimum,
      max: node.maximum,
    });
  }

  return {
    name,
    singleton,
    fields,
    titleField: TITLE_ORDER.find((f) => fields.some((x) => x.name === f)),
  };
}

let cached: Record<string, CollectionSpec> | null = null;

/** Every collection and singleton, described for the editor. */
export function describeAll(): Record<string, CollectionSpec> {
  if (cached) return cached;
  const out: Record<string, CollectionSpec> = {};
  for (const [name, schema] of Object.entries(COLLECTIONS)) {
    out[name] = describeShape(schema, name, false);
  }
  for (const [name, schema] of Object.entries(SINGLETONS)) {
    out[name] = describeShape(schema, name, true);
  }
  cached = out;
  return out;
}
