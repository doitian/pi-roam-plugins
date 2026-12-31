// The tests' saved frames go to a folder of their own, never the person's. Import it before a server runs.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const FRAMES = mkdtempSync(join(tmpdir(), "dotjam-frames-"));
process.env.DOTJAM_FRAMES_DIR = FRAMES;
process.once("exit", () => rmSync(FRAMES, { recursive: true, force: true }));
