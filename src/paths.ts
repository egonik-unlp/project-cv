import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
export const SOURCES_DIR = join(ROOT, "sources");
export const OUT_DIR = join(ROOT, "out");
export const DECISIONS_FILE = join(ROOT, "decisions.json");
