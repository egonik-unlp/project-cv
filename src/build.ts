/**
 * Produce the export.
 *
 *   npm run build                      write the public export
 *   npm run build -- --include-private also write out/cv.private.json
 *
 * Outputs
 * -------
 *   out/view.schema.json      JSON Schema for one CV (cv.json, views/*.json)
 *   out/databank.schema.json  JSON Schema for the databank
 *   out/databank.json         every record, in no particular arrangement
 *   out/views/<key>.json      one CV per view
 *   out/cv.json               the default view, for consumers that expect it
 *   out/cv.ts                 the default view as a typed TypeScript module
 *   out/provenance.json       which source every exported field came from
 *   out/report.md             unresolved conflicts and consistency warnings
 *   out/cv.private.json       everything, including DNI / address / phone (opt-in)
 */

import { runPipeline, stripPrivate, writeOutputs } from "./pipeline.ts";

const includePrivate = process.argv.includes("--include-private");
const built = runPipeline();

if (!built.data) {
  console.error("\x1b[31mThe reconciled data does not satisfy src/schema.ts:\x1b[0m\n");
  for (const issue of built.issues) console.error(`  ${issue.path}: ${issue.message}`);

  // A missing `.en`/`.es` is the common case and has its own fix, so say so
  // rather than sending you off to edit a source file.
  const gaps = built.issues.filter((i) => /\.(en|es)$/.test(i.path));
  if (gaps.length > 0) {
    console.error(
      `\n${gaps.length} of these are missing translations. The website serves ` +
        "English at / and Spanish at /es, and its `Text` has no fallback, so both " +
        "are required.\nFill them in with `npm run reconcile` (or `npm run ui`).",
    );
  }
  if (gaps.length < built.issues.length) {
    console.error("\nFor the rest: fix the source record, or re-run `npm run reconcile`.");
  }
  process.exit(1);
}

const written = writeOutputs(built, includePrivate);

const records = Object.values(stripPrivate(built.data)).reduce<number>(
  (n, v) => n + (Array.isArray(v) ? v.length : 0),
  0,
);
const errors = built.warnings.filter((w) => w.severity === "error");
const warns = built.warnings.filter((w) => w.severity === "warn");

console.log(`\x1b[32m✓\x1b[0m wrote ${written.length} file(s) to out/`);
console.log(
  `  ${records} records · ${errors.length} error(s), ${warns.length} warning(s) — see out/report.md`,
);
if (errors.length > 0) {
  console.log("\n\x1b[33mOpen problems:\x1b[0m");
  for (const e of errors) console.log(`  ${e.path}: ${e.message}`);
}
