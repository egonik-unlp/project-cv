/**
 * Typeset the CV.
 *
 *   npm run pdf                      every view: write the .tex, compile it
 *   npm run pdf -- --view academic   just one
 *   npm run pdf -- --lang es         override the language the view declares
 *   npm run pdf -- --no-compile      write the source and stop
 *
 * `npm run build` already writes `out/latex/<view>.tex`. This adds the one step
 * that needs software outside this repository: running a TeX engine over it.
 */

import { languageOf, styleFor, toLatex } from "./latex.ts";
import { runPipeline, stripPrivate } from "./pipeline.ts";
import { project, viewsOf } from "./project.ts";
import { availableEngines, typeset } from "./typeset.ts";

const args = process.argv.slice(2);
const flag = (name: string): string | null => {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? null : (args[at + 1] ?? null);
};

const only = flag("view");
const forced = flag("lang");
const compile = !args.includes("--no-compile");

const built = runPipeline();
if (!built.data) {
  console.error("\x1b[31mThe reconciled data does not satisfy src/schema.ts:\x1b[0m\n");
  for (const issue of built.issues) console.error(`  ${issue.path}: ${issue.message}`);
  console.error("\nFix them with `npm run reconcile` (or `npm run ui`), then try again.");
  process.exit(1);
}

const views = viewsOf(built.data).filter((v) => !only || v.key === only);
if (views.length === 0) {
  console.error(
    `No view named "${only}". Available: ${viewsOf(built.data).map((v) => v.key).join(", ")}`,
  );
  process.exit(1);
}

const engines = availableEngines();
if (compile && engines.length === 0) {
  console.log(
    "\x1b[33m!\x1b[0m No TeX engine found — writing the source only.\n" +
      "  Install tectonic, latexmk, pdflatex, xelatex or lualatex for a PDF.",
  );
} else if (compile) {
  console.log(`\x1b[2mtypesetting with ${engines[0]}\x1b[0m`);
}

const publicData = stripPrivate(built.data);
let failed = 0;

for (const view of views) {
  const projection = project(publicData as never, view.key);
  if (!projection) continue;

  const lang = forced === "es" || forced === "en" ? forced : languageOf(view);
  const source = toLatex(projection, styleFor(built.data.styles, view.key), lang);
  const result = typeset(view.key, source, compile);

  if (result.pdf) {
    console.log(`\x1b[32m✓\x1b[0m ${result.pdf}  \x1b[2m(${lang}, from ${result.tex})\x1b[0m`);
  } else if (!compile) {
    console.log(`\x1b[32m✓\x1b[0m ${result.tex}  \x1b[2m(${lang})\x1b[0m`);
  } else {
    failed += 1;
    console.error(`\x1b[31m✗\x1b[0m ${view.key}\n${result.log}\n`);
  }
}

process.exit(failed > 0 ? 1 : 0);
