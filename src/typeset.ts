/**
 * Running a TeX engine over the generated source.
 *
 * The `.tex` file is the export; a PDF is a convenience, and it needs a TeX
 * installation this repository has no business insisting on. So compiling is
 * always optional and always reports what happened: which engine ran, whether a
 * PDF came out, and the tail of the log if one did not.
 *
 * Whatever engine is installed is used, in order of preference. The document
 * `src/latex.ts` writes compiles unchanged under all of them.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { OUT_DIR } from "./paths.ts";

export const LATEX_DIR = join(OUT_DIR, "latex");

type Engine = {
  bin: string;
  /** Arguments for one run over `file`, writing into `dir`. */
  args: (file: string, dir: string) => string[];
  /**
   * How many times to run it. Nothing in the document cross-references anything,
   * so one pass is enough — except for `latexmk`, which decides for itself.
   */
  runs: number;
};

const ENGINES: Engine[] = [
  {
    bin: "tectonic",
    args: (file, dir) => ["-X", "compile", "--outdir", dir, "--keep-logs", file],
    runs: 1,
  },
  {
    bin: "latexmk",
    args: (file, dir) => [
      "-pdf",
      "-interaction=nonstopmode",
      "-halt-on-error",
      `-outdir=${dir}`,
      file,
    ],
    runs: 1,
  },
  {
    bin: "pdflatex",
    args: (file, dir) => [
      "-interaction=nonstopmode",
      "-halt-on-error",
      `-output-directory=${dir}`,
      file,
    ],
    runs: 1,
  },
  {
    bin: "xelatex",
    args: (file, dir) => [
      "-interaction=nonstopmode",
      "-halt-on-error",
      `-output-directory=${dir}`,
      file,
    ],
    runs: 1,
  },
  {
    bin: "lualatex",
    args: (file, dir) => [
      "-interaction=nonstopmode",
      "-halt-on-error",
      `-output-directory=${dir}`,
      file,
    ],
    runs: 1,
  },
];

let cached: Engine[] | null = null;

/** The engines actually installed, in preference order. */
export function availableEngines(): string[] {
  if (!cached) {
    cached = ENGINES.filter((engine) => {
      const probe = spawnSync(engine.bin, ["--version"], { encoding: "utf8", timeout: 10_000 });
      return !probe.error && probe.status === 0;
    });
  }
  return cached.map((e) => e.bin);
}

export type TypesetResult = {
  /** Path of the written source, relative to the repository root. */
  tex: string;
  /** Path of the PDF, or null when nothing compiled it. */
  pdf: string | null;
  engine: string | null;
  ok: boolean;
  /** Human-readable: what ran, or why nothing did. */
  log: string;
};

/** Keep the interesting end of a TeX log rather than all of it. */
function tail(text: string, lines = 40): string {
  const kept = text.trimEnd().split("\n");
  return kept.slice(-lines).join("\n");
}

/**
 * Write `out/latex/<name>.tex`, and compile it when asked and possible.
 *
 * Writing always happens: the source is the deliverable, and a missing engine
 * must not cost you the file.
 *
 * Compiling is synchronous, which for a local single-user app is the honest
 * shape — the caller has nothing to do until there is a PDF or a reason there
 * isn't one. The timeout is the guard: an engine waiting on something it will
 * never get gives up rather than holding the server open.
 */
export function typeset(name: string, source: string, compile: boolean): TypesetResult {
  mkdirSync(LATEX_DIR, { recursive: true });
  const file = join(LATEX_DIR, `${name}.tex`);
  writeFileSync(file, source);

  const result: TypesetResult = {
    tex: `out/latex/${basename(file)}`,
    pdf: null,
    engine: null,
    ok: true,
    log: "",
  };
  if (!compile) return result;

  availableEngines();
  const engines = cached ?? [];
  if (!engines.length) {
    result.ok = false;
    result.log =
      "No TeX engine found. The .tex file is written either way; install one of " +
      "tectonic, latexmk, pdflatex, xelatex or lualatex to get a PDF " +
      "(tectonic needs no TeX distribution: https://tectonic-typesetting.github.io).";
    return result;
  }

  const engine = engines[0]!;
  result.engine = engine.bin;
  let output = "";

  for (let run = 0; run < engine.runs; run++) {
    const proc = spawnSync(engine.bin, engine.args(file, LATEX_DIR), {
      cwd: LATEX_DIR,
      encoding: "utf8",
      timeout: 120_000,
      // TeX asks questions on error; nonstopmode covers most engines, and an
      // empty stdin stops the rest from waiting for an answer that never comes.
      input: "",
    });
    output += `${proc.stdout ?? ""}\n${proc.stderr ?? ""}`;
    if (proc.error) {
      result.ok = false;
      result.log = `${engine.bin} could not be run: ${proc.error.message}`;
      return result;
    }
    if (proc.status !== 0) break;
  }

  const pdf = join(LATEX_DIR, `${name}.pdf`);
  if (existsSync(pdf)) {
    result.pdf = `out/latex/${name}.pdf`;
  } else {
    result.ok = false;
  }

  // The engine's own log is more precise than its console chatter, which under
  // tectonic is mostly warnings about system font paths.
  const logFile = join(LATEX_DIR, `${name}.log`);
  const detail = result.ok
    ? ""
    : existsSync(logFile)
      ? errorsFrom(readFileSync(logFile, "utf8"))
      : tail(output);

  result.log = result.ok
    ? `${engine.bin}: ok`
    : `${engine.bin} did not produce a PDF.\n\n${detail}`;
  return result;
}

/** The lines of a TeX log that say what went wrong, and their context. */
function errorsFrom(log: string): string {
  const lines = log.split("\n");
  const picked: string[] = [];
  lines.forEach((line, i) => {
    if (!/^(!|.*?:\d+:|! LaTeX Error)/.test(line)) return;
    picked.push(...lines.slice(i, i + 4));
    picked.push("");
  });
  return picked.length ? picked.slice(0, 60).join("\n") : tail(log);
}
