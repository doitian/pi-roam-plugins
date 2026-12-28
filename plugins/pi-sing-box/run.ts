import { execFile } from "node:child_process";

/** Runs `file` to its end; its exit code (`null`: killed or never started) and what it printed. */
export function run(
	file: string,
	args: readonly string[],
	signal?: AbortSignal,
): Promise<{ readonly code: number | null; readonly stdout: string; readonly stderr: string }> {
	return new Promise((resolve) => {
		execFile(file, args, { timeout: 60_000, signal }, (error, stdout, stderr) => {
			const code = error === null ? 0 : typeof error.code === "number" ? error.code : null;
			resolve({ code, stdout, stderr });
		});
	});
}
