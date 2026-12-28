// GitHub's releases as the case's server sees them, which runs in this process: one release, holding the stand-in program.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Serves the release from now on; `tampered`: its archive isn't the one GitHub's digest is of. */
export async function serveRelease({ tampered }: { readonly tampered: boolean }): Promise<void> {
	const folder = mkdtempSync(join(tmpdir(), "sing-box-release-"));
	mkdirSync(join(folder, "sing-box-9.8.7"));
	cpSync(fileURLToPath(new URL("fake-sing-box.mjs", import.meta.url)), join(folder, "sing-box-9.8.7", "sing-box"));
	execFileSync("tar", ["-czf", "release.tar.gz", "sing-box-9.8.7"], { cwd: folder });
	const archive = readFileSync(join(folder, "release.tar.gz"));
	rmSync(folder, { recursive: true });
	const digest = createHash("sha256")
		.update(tampered ? "another" : archive)
		.digest("hex");
	const architecture = process.arch === "x64" ? "amd64" : process.arch;
	const release = {
		tag_name: "v9.8.7",
		assets: [
			{
				name: `sing-box-9.8.7-${process.platform}-${architecture}.tar.gz`,
				digest: `sha256:${digest}`,
				browser_download_url: "https://github.com/release.tar.gz",
			},
		],
	};
	const real = globalThis.fetch;
	globalThis.fetch = async (input, init) => {
		const url = String(input);
		if (url.startsWith("https://api.github.com/")) return Response.json(release);
		if (url.startsWith("https://github.com/")) return new Response(archive);
		return real(input, init);
	};
}
