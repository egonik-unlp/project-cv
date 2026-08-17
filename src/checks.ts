/**
 * Consistency checks that run over the assembled CV.
 *
 * These never block the build. They exist because the source documents contain
 * the kind of error no schema can catch: a start date in the future, a teaching
 * post that overlaps another, a sworn publication count that no longer matches
 * the publication list.
 */

import type { Claim, SourceFile, Warning } from "./model.ts";

/** Compare partial ISO dates ("2024", "2024-05", "2024-05-01") safely. */
function pad(date: string): string {
  const parts = date.split("-");
  return `${parts[0]}-${parts[1] ?? "01"}-${parts[2] ?? "01"}`;
}

type PeriodLike = { start?: string; end?: string | null; ongoing?: boolean };

export function runChecks(
  cv: Record<string, unknown>,
  claims: Map<string, Claim[]>,
  sources: SourceFile[],
  today: string,
): Warning[] {
  const warnings: Warning[] = [];

  /* ---- dates ---------------------------------------------------------- */

  for (const [collection, items] of Object.entries(cv)) {
    if (!Array.isArray(items)) continue;
    for (const item of items as Array<Record<string, unknown>>) {
      const at = `${collection}/${item.key ?? "?"}`;
      const period = item.period as PeriodLike | undefined;

      for (const [field, value] of [
        ["period.start", period?.start],
        ["period.end", period?.end],
        ["date", item.date],
      ] as Array<[string, unknown]>) {
        if (typeof value === "string" && pad(value) > pad(today)) {
          warnings.push({
            severity: "error",
            code: "future-date",
            path: `${at}/${field}`,
            message: `${field} is ${value}, which is in the future (today is ${today}).`,
          });
        }
      }

      if (period?.ongoing && period.end) {
        warnings.push({
          severity: "warn",
          code: "ongoing-with-end",
          path: at,
          message: `Marked ongoing but also has an end date (${period.end}).`,
        });
      }
      if (period?.start && period.end && pad(period.end) < pad(period.start)) {
        warnings.push({
          severity: "error",
          code: "inverted-period",
          path: at,
          message: `Ends (${period.end}) before it starts (${period.start}).`,
        });
      }
    }
  }

  /* ---- overlapping academic appointments ------------------------------ */

  const appointments = (cv.appointments ?? []) as Array<Record<string, unknown>>;
  for (let i = 0; i < appointments.length; i++) {
    for (let j = i + 1; j < appointments.length; j++) {
      const a = appointments[i]!;
      const b = appointments[j]!;
      // An `ordinario` post is held by competitive appointment and stays yours
      // through leave, so interim posts running alongside it are normal, as are
      // unpaid collaborations. Only interim-on-interim is worth questioning.
      const routine = new Set(["ordinario", "ad-honorem"]);
      if (routine.has(a.character as string) || routine.has(b.character as string)) continue;
      const pa = a.period as PeriodLike;
      const pb = b.period as PeriodLike;
      if (!pa?.start || !pb?.start) continue;
      const aEnd = pa.ongoing || !pa.end ? "9999-12-31" : pad(pa.end);
      const bEnd = pb.ongoing || !pb.end ? "9999-12-31" : pad(pb.end);
      const overlaps = pad(pa.start) < bEnd && pad(pb.start) < aEnd;
      if (!overlaps) continue;
      warnings.push({
        severity: "info",
        code: "overlapping-appointments",
        path: `appointments/${a.key} + appointments/${b.key}`,
        message:
          `Concurrent appointments: ${a.key} (${pa.start}→${pa.end ?? "present"}) ` +
          `and ${b.key} (${pb.start}→${pb.end ?? "present"}). ` +
          `Legitimate if the posts were genuinely held at once; otherwise one period is wrong.`,
      });
    }
  }

  /* ---- coverage gaps between sources that claim to be exhaustive ------- */

  const keysBySource = new Map<string, Set<string>>();
  for (const list of claims.values()) {
    for (const c of list) {
      const set = keysBySource.get(c.sourceId) ?? new Set<string>();
      set.add(`${c.collection}/${c.key}`);
      keysBySource.set(c.sourceId, set);
    }
  }
  const allKeys = new Set<string>();
  for (const set of keysBySource.values()) for (const k of set) allKeys.add(k);

  for (const source of sources) {
    for (const collection of source.exhaustive ?? []) {
      const mine = keysBySource.get(source.id) ?? new Set();
      const missing = [...allKeys].filter(
        (k) => k.startsWith(`${collection}/`) && !mine.has(k),
      );
      for (const key of missing) {
        warnings.push({
          severity: "warn",
          code: "coverage-gap",
          path: key,
          message: `"${source.id}" claims to list all of "${collection}" but does not contain this record.`,
        });
      }
    }
  }

  /* ---- declared counts vs the actual lists ----------------------------- */

  const metrics = (cv.metrics ?? {}) as Record<string, unknown>;
  const actual: Record<string, number> = {
    journalPublications: ((cv.publications ?? []) as unknown[]).filter(
      (p) => (p as Record<string, unknown>).status !== "submitted",
    ).length,
    congressPresentations: ((cv.conferences ?? []) as unknown[]).length,
  };
  for (const [field, count] of Object.entries(actual)) {
    if (typeof metrics[field] === "number" && metrics[field] !== count) {
      warnings.push({
        severity: "warn",
        code: "metric-mismatch",
        path: `metrics/${field}`,
        message: `Exported value is ${metrics[field]} but this repository lists ${count} record(s).`,
      });
    }
  }

  /* ---- view structure -------------------------------------------------- */

  const views = (cv.views ?? []) as Array<Record<string, unknown>>;
  const sections = (cv.sections ?? []) as Array<Record<string, unknown>>;
  const groups = (cv.groups ?? []) as Array<Record<string, unknown>>;
  const viewKeys = new Set(views.map((v) => v.key as string));

  const defaults = views.filter((v) => v.isDefault === true);
  if (views.length && defaults.length !== 1) {
    warnings.push({
      severity: "error",
      code: "default-view",
      path: "views",
      message:
        defaults.length === 0
          ? "No view is marked `isDefault`, so `out/cv.json` has nothing to build from."
          : `${defaults.length} views are marked \`isDefault\`; exactly one should be.`,
    });
  }

  for (const group of groups) {
    if (!viewKeys.has(group.view as string)) {
      warnings.push({
        severity: "error",
        code: "unknown-view",
        path: `groups/${group.key}`,
        message: `Belongs to view "${group.view}", which no view defines.`,
      });
    }
  }

  /* ---- styling --------------------------------------------------------- */

  // A view reads exactly one style record, so a second one would silently do
  // nothing, and one attached to no view would never be read at all.
  const styles = (cv.styles ?? []) as Array<Record<string, unknown>>;
  const styledViews = new Map<string, string[]>();
  for (const style of styles) {
    const view = style.view as string;
    if (!viewKeys.has(view)) {
      warnings.push({
        severity: "error",
        code: "unknown-view",
        path: `styles/${style.key}`,
        message: `Styles view "${view}", which no view defines.`,
      });
      continue;
    }
    styledViews.set(view, [...(styledViews.get(view) ?? []), style.key as string]);
  }
  for (const [view, keys] of styledViews) {
    if (keys.length > 1) {
      warnings.push({
        severity: "warn",
        code: "duplicate-style",
        path: `views/${view}`,
        message:
          `${keys.length} style records target this view (${keys.join(", ")}); ` +
          `only "${keys[0]}" is used. Delete the others.`,
      });
    }
  }
  for (const view of views) {
    if (styledViews.has(view.key as string)) continue;
    warnings.push({
      severity: "info",
      code: "unstyled-view",
      path: `views/${view.key}`,
      message:
        "No style record, so the LaTeX export uses the default styling. " +
        "The Design tab creates one.",
    });
  }

  // Collections a section may legitimately point at: the keyed collections plus
  // `metrics`, which is a singleton but still renders as a block.
  const renderable = new Set([
    ...Object.keys(cv).filter((k) => Array.isArray(cv[k])),
    "metrics",
  ]);
  // The structural records describe views; they are not content on one.
  for (const structural of ["sections", "groups", "views", "styles"]) renderable.delete(structural);

  /** collection -> the views that show it at all. */
  const shownBy = new Map<string, Set<string>>();

  for (const view of views) {
    const key = view.key as string;
    const mine = sections.filter((s) => s.view === key);
    if (mine.length === 0) {
      warnings.push({
        severity: "warn",
        code: "empty-view",
        path: `views/${key}`,
        message: "This view has no sections, so it projects to an empty CV.",
      });
    }

    const groupKeys = new Set(groups.filter((g) => g.view === key).map((g) => g.key as string));
    // Claiming a collection twice is only a problem inside one view; two views
    // drawing on the same records is the entire point.
    const claimed = new Map<string, string[]>();

    for (const section of mine) {
      const at = `sections/${section.key}`;

      if (section.group && !groupKeys.has(section.group as string)) {
        warnings.push({
          severity: "error",
          code: "unknown-group",
          path: at,
          message: `Sits in group "${section.group}", which view "${key}" does not define.`,
        });
      }

      for (const name of (section.contains ?? []) as string[]) {
        if (!renderable.has(name)) {
          warnings.push({
            severity: "error",
            code: "unknown-collection",
            path: at,
            message: `Contains "${name}", which is not a collection in this export.`,
          });
          continue;
        }
        claimed.set(name, [...(claimed.get(name) ?? []), section.key as string]);
        shownBy.set(name, (shownBy.get(name) ?? new Set()).add(key));

        // include / exclude naming records that are not there is a silent no-op.
        const records = Array.isArray(cv[name]) ? (cv[name] as Array<Record<string, unknown>>) : [];
        const present = new Set(records.map((r) => r.key as string));
        for (const list of ["include", "exclude"] as const) {
          for (const wanted of ((section[list] ?? []) as string[])) {
            if (!present.has(wanted)) {
              warnings.push({
                severity: "warn",
                code: "unknown-record",
                path: at,
                message: `\`${list}\` names "${wanted}", which is not a record in "${name}".`,
              });
            }
          }
        }
      }
    }

    for (const [name, owners] of claimed) {
      if (owners.length > 1) {
        warnings.push({
          severity: "warn",
          code: "collection-claimed-twice",
          path: `views/${key}`,
          message: `"${name}" is claimed by ${owners.length} sections of this view (${owners.join(", ")}), so it renders more than once.`,
        });
      }
    }
  }

  // A collection no view shows exports but is never read by anyone.
  const masthead = new Set(["profile", "contact", "links"]);
  for (const name of renderable) {
    if (masthead.has(name) || shownBy.has(name)) continue;
    const count = Array.isArray(cv[name]) ? (cv[name] as unknown[]).length : 1;
    if (count === 0) continue;
    warnings.push({
      severity: "warn",
      code: "unsectioned-collection",
      path: name,
      message: `${count} record(s) in "${name}" appear in no view, so nothing renders them.`,
    });
  }

  /* ---- untranslated text ---------------------------------------------- */

  // The website's `Text` is { en, es } with no fallback, so a field carrying
  // only one language is something it cannot render — an error, not a note.
  const walk = (node: unknown, path: string) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) {
        const key = (item as Record<string, unknown>)?.key;
        walk(item, `${path}/${typeof key === "string" ? key : node.indexOf(item)}`);
      }
      return;
    }
    const obj = node as Record<string, unknown>;
    const entries = Object.entries(obj);
    const bilingual =
      entries.length > 0 &&
      entries.every(([k, v]) => (k === "es" || k === "en") && typeof v === "string");

    if (bilingual) {
      if (entries.length === 1) {
        const have = entries[0]![0];
        warnings.push({
          severity: "error",
          code: "untranslated",
          path: path.replace(/^\//, ""),
          message:
            `Only "${have}" is present. The site needs both — fill in "${have === "es" ? "en" : "es"}" ` +
            "with `npm run reconcile`.",
        });
      }
      return;
    }
    for (const [k, v] of entries) walk(v, `${path}/${k}`);
  };
  walk(cv, "");

  return warnings;
}
