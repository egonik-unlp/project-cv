/**
 * Projecting the databank through a view.
 *
 * The databank is every record the sources and your decisions produced. It has
 * no running order and no opinion about what belongs on a CV. A *view* supplies
 * both: its sections name the collections to draw from and, optionally, exactly
 * which records to take.
 *
 * A projection is therefore a CV: the view's own structure plus only the
 * records that view actually shows. Records nothing references are simply
 * absent — they stay in the databank for another view to pick up.
 */

import type { z } from "zod";

import type { CV } from "./schema.ts";

type Data = z.infer<typeof CV>;
type Section = Data["sections"][number];

export type Projection = {
  schemaVersion: string;
  generatedAt: string;
  view: Data["views"][number];
  /** How this view is typeset, when it has a style record of its own. */
  style?: Data["styles"][number];
  profile: Data["profile"];
  contact: Data["contact"];
  links: Data["links"];
  groups: Data["groups"];
  sections: Section[];
  /** Only the collections this view draws from, filtered to what it shows. */
  [collection: string]: unknown;
};

/** Records the masthead always carries, whatever the view says. */
const MASTHEAD = ["profile", "contact", "links"];

/**
 * Collections that always appear in a projection, empty if the view shows none.
 *
 * A stable shape matters more than a few empty arrays: consumers — and anything
 * generating types from `view.schema.json` — get `Vec<T>` rather than an
 * optional that is only sometimes there.
 */
const ALWAYS = [
  "summary",
  "positions",
  "appointments",
  "education",
  "theses",
  "fellowships",
  "courses",
  "certifications",
  "publications",
  "conferences",
  "awards",
  "supervision",
  "skills",
];

/** Apply a section's include / exclude / limit to one collection. */
export function selectRecords(
  records: Array<Record<string, unknown>>,
  section: Section,
): Array<Record<string, unknown>> {
  let out = records;

  if (section.include?.length) {
    // Naming records explicitly also fixes their order.
    out = section.include
      .map((key) => out.find((r) => r.key === key))
      .filter((r): r is Record<string, unknown> => Boolean(r));
  }
  if (section.exclude?.length) {
    const unwanted = new Set(section.exclude);
    out = out.filter((r) => !unwanted.has(r.key as string));
  }
  if (section.limit !== undefined) out = out.slice(0, section.limit);

  return out;
}

export function viewsOf(data: Data) {
  return [...data.views].sort((a, b) => a.order - b.order);
}

export function defaultView(data: Data) {
  return data.views.find((v) => v.isDefault) ?? viewsOf(data)[0];
}

/**
 * Build the CV one view describes.
 *
 * `keepEmpty` keeps sections whose collections came back empty; the editor
 * wants to see them so they can be filled, the export does not.
 */
export function project(data: Data, viewKey: string, keepEmpty = false): Projection | null {
  const view = data.views.find((v) => v.key === viewKey);
  if (!view) return null;

  const sections = data.sections
    .filter((s) => s.view === viewKey && s.visibility === "public")
    .sort((a, b) => a.order - b.order);

  const style = data.styles?.find((s) => s.view === viewKey);

  const out: Record<string, unknown> = {
    schemaVersion: data.schemaVersion,
    generatedAt: data.generatedAt,
    view,
    ...(style ? { style } : {}),
    profile: data.profile,
    contact: data.contact,
    links: data.links,
    groups: data.groups.filter((g) => g.view === viewKey).sort((a, b) => a.order - b.order),
  };
  for (const name of ALWAYS) out[name] = [];

  const kept: Section[] = [];
  const collected = new Map<string, Array<Record<string, unknown>>>();

  for (const section of sections) {
    let total = 0;
    for (const name of section.contains) {
      if (MASTHEAD.includes(name)) continue;

      const source = data[name as keyof Data];
      if (!Array.isArray(source)) {
        // A singleton such as `metrics` is carried whole.
        if (source !== undefined) {
          out[name] = source;
          total += 1;
        }
        continue;
      }

      const picked = selectRecords(source as Array<Record<string, unknown>>, section);
      total += picked.length;

      // Two sections drawing on one collection contribute to the same array.
      const existing = collected.get(name) ?? [];
      const seen = new Set(existing.map((r) => r.key));
      collected.set(name, [...existing, ...picked.filter((r) => !seen.has(r.key))]);
    }
    if (total > 0 || keepEmpty) kept.push(section);
  }

  for (const [name, records] of collected) out[name] = records;
  out.sections = kept;

  return out as Projection;
}
