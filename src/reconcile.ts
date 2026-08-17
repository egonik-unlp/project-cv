/**
 * Assisted reconciliation.
 *
 *   npm run reconcile                    conflicts, flagged fields, missing translations
 *   npm run reconcile -- --drafts        also review text drafted for this repo
 *   npm run reconcile -- --no-translations  skip the translation gaps
 *   npm run reconcile -- --only positions   restrict to one collection or path
 *   npm run report                     list everything open, without prompting
 *
 * Answers are appended to decisions.json and fingerprinted, so re-running only
 * asks about things that are genuinely new or that changed underneath you.
 */

import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { stdin, stdout } from "node:process";

import { runPipeline } from "./pipeline.ts";
import { CUSTOM, OMIT, canonical } from "./model.ts";
import type { Decision, Question, SourceFile } from "./model.ts";
import { DECISIONS_FILE } from "./paths.ts";

const args = process.argv.slice(2);
const reportOnly = args.includes("--report");
const all = args.includes("--all");
// Missing translations are asked about by default — the site cannot render a
// field that has only one language, so a gap blocks the build.
const includeTranslations = !args.includes("--no-translations");
const includeDrafts = args.includes("--drafts") || all;
const onlyIndex = args.indexOf("--only");
const only = onlyIndex >= 0 ? args[onlyIndex + 1] : undefined;

const SKIP_KEY = "s";

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const bold = (s: string) => `\x1b[1m${s}\x1b[0m`;
const cyan = (s: string) => `\x1b[36m${s}\x1b[0m`;
const yellow = (s: string) => `\x1b[33m${s}\x1b[0m`;
const green = (s: string) => `\x1b[32m${s}\x1b[0m`;

const built = runPipeline({ includeTranslations, includeDrafts });
const { sources, claims } = built;
const byId = new Map<string, SourceFile>(sources.map((s) => [s.id, s]));
const file = built.decisionFile;

let questions = built.questions;
if (only) questions = questions.filter((q) => q.path.startsWith(only));

function sourceLabel(id: string): string {
  if (id === "derived") return "derived · counted from this repository";
  return byId.get(id)?.label ?? id;
}

function render(value: unknown, indent = "     "): string {
  if (typeof value === "string") return value;
  const text = JSON.stringify(value, null, 2);
  if (!text.includes("\n")) return text;
  return `\n${text
    .split("\n")
    .map((l) => indent + l)
    .join("\n")}`;
}

function describe(q: Question): string {
  const badges: Record<string, string> = {
    conflict: yellow("conflict"),
    flagged: cyan("needs review"),
    translation: dim("translation"),
    draft: dim("drafted"),
  };
  const badge = badges[q.kind] ?? q.kind;
  const lines = [`${bold(q.path)}  ${badge}`, `  ${q.reason}`, ""];
  q.candidates.forEach((c, i) => {
    // A translation question has nothing selectable — its single candidate is
    // the text in the other language, shown only so you can translate it.
    const marker = q.kind === "translation" ? dim("  ·") : `  ${bold(String(i + 1))})`;
    lines.push(`${marker} ${render(c.value)}`);
    lines.push(`     ${dim(sourceLabel(c.sourceId))}`);
  });
  const note = claims.get(q.path)?.find((c) => c.note)?.note;
  if (note) lines.push("", `  ${dim(`note: ${note}`)}`);
  return lines.join("\n");
}

/* -------------------------------------------------------------------------- */
/*  Report mode                                                                */
/* -------------------------------------------------------------------------- */

if (reportOnly) {
  if (questions.length === 0) {
    console.log(green("Nothing open — every field is either agreed on or already decided."));
  } else {
    const counts = questions.reduce<Record<string, number>>((acc, q) => {
      acc[q.kind] = (acc[q.kind] ?? 0) + 1;
      return acc;
    }, {});
    console.log(
      bold(
        `${questions.length} open question(s): ` +
          Object.entries(counts)
            .map(([k, v]) => `${v} ${k}`)
            .join(", "),
      ),
    );
    console.log();
    for (const q of questions) console.log(`${describe(q)}\n`);
  }
  process.exit(0);
}

/* -------------------------------------------------------------------------- */
/*  Interactive mode                                                           */
/* -------------------------------------------------------------------------- */

if (questions.length === 0) {
  console.log(green("Nothing to reconcile — every field is agreed on or already decided."));
  console.log(dim("Run `npm run build` to produce the export."));
  process.exit(0);
}

/**
 * A line reader that buffers.
 *
 * `readline.question()` only captures lines that arrive *after* it is called,
 * so piping answers in (`printf '2\n1\nq\n' | npm run reconcile`) would drop all
 * but the first. Buffering makes the tool scriptable as well as interactive.
 */
const rl = createInterface({ input: stdin, output: stdout, terminal: stdin.isTTY });
const buffered: string[] = [];
let waiting: ((line: string) => void) | null = null;
let closed = false;

rl.on("line", (line) => {
  if (waiting) {
    const resolve = waiting;
    waiting = null;
    resolve(line);
  } else {
    buffered.push(line);
  }
});
rl.on("close", () => {
  closed = true;
  if (waiting) {
    const resolve = waiting;
    waiting = null;
    resolve("");
  }
});

/** Resolves with "" once input is exhausted, so the walk ends instead of hanging. */
function ask(prompt: string): Promise<string> {
  if (!stdin.isTTY) stdout.write(prompt);
  if (buffered.length > 0) return Promise.resolve(buffered.shift()!);
  if (closed) return Promise.resolve("");
  if (stdin.isTTY) rl.setPrompt(prompt), rl.prompt();
  return new Promise((resolve) => {
    waiting = resolve;
  });
}

function save() {
  writeFileSync(DECISIONS_FILE, `${JSON.stringify(file, null, 2)}\n`);
}

function record(q: Question, source: string, value?: unknown, note?: string) {
  const decision: Decision = {
    path: q.path,
    source,
    fingerprint: q.fingerprint,
    decidedAt: new Date().toISOString(),
  };
  if (value !== undefined) decision.value = value;
  if (note) decision.note = note;
  file.decisions[q.path] = decision;
}

/** Ask for a hand-written value. */
async function askCustom(q: Question): Promise<unknown | undefined> {
  if (q.kind === "translation") {
    const lang = q.path.slice(q.path.lastIndexOf(".") + 1);
    const answer = (await ask(`     ${lang}: `)).trim();
    return answer || undefined;
  }

  const raw = (await ask(`     new value ${dim("(JSON, or plain text)")}: `)).trim();
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

console.log(bold(`\nCV reconciliation — ${questions.length} open question(s)\n`));
console.log(
  dim(
    "  1-9 choose a source · e edit by hand · o omit the field · s skip for now · q save and quit\n",
  ),
);

let answered = 0;
for (const [index, q] of questions.entries()) {
  console.log(`${dim(`[${index + 1}/${questions.length}]`)} ${describe(q)}`);

  let done = false;
  while (!done) {
    const input = (await ask("  > ")).trim().toLowerCase();

    if (input === "q") {
      save();
      console.log(
        `\n${green(`Saved ${answered} decision(s)`)} to decisions.json. ` +
          `${questions.length - index} question(s) still open.`,
      );
      rl.close();
      process.exit(0);
    }

    // Skipping is deliberately not persisted — the question comes back next run.
    if (input === SKIP_KEY || input === "") {
      done = true;
      break;
    }

    if (input === "o") {
      record(q, OMIT);
      answered++;
      console.log(`  ${dim("omitted from the export")}\n`);
      done = true;
      break;
    }

    if (input === "e") {
      const value = await askCustom(q);
      if (value === undefined) continue;
      record(q, CUSTOM, value);
      answered++;
      console.log(`  ${green("✓")} ${dim(canonical(value))}\n`);
      done = true;
      break;
    }

    const choice = Number(input);
    if (
      q.kind !== "translation" &&
      Number.isInteger(choice) &&
      choice >= 1 &&
      choice <= q.candidates.length
    ) {
      const picked = q.candidates[choice - 1]!;
      record(q, picked.sourceId);
      answered++;
      console.log(`  ${green("✓")} ${dim(`from ${picked.sourceId}`)}\n`);
      done = true;
      break;
    }

    console.log(yellow("  Enter a number, or e / o / s / q."));
  }
}

save();
rl.close();
console.log(
  `\n${green(`Saved ${answered} decision(s)`)} to decisions.json. ` +
    `Run ${bold("npm run build")} to regenerate the export.`,
);
