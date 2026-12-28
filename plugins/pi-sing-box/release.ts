// sing-box's latest release from GitHub, for this machine, checked against the digest GitHub gives for it.

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { chmod, rename } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { run } from "./run.ts";

const LATEST = "https://api.github.com/repos/SagerNet/sing-box/releases/latest";
const ARCHITECTURES: Partial<Record<string, string>> = { arm64: "arm64", x64: "amd64" };

type Release = {
	readonly tag_name: string;
	readonly assets: readonly {
		readonly name: string;
		readonly digest?: string;
		readonly browser_download_url: string;
	}[];
};

/** Puts the latest sing-box at `program`, working in the empty folder `scratch` beside it. */
export async function downloadLatest(program: string, scratch: string, signal: AbortSignal): Promise<void> {
	const architecture = ARCHITECTURES[process.arch];
	if (architecture === undefined || !["darwin", "linux"].includes(process.platform))
		throw new Error(`there is no download for ${process.platform} on ${process.arch}`);
	const response = await fetch(LATEST, { headers: { accept: "application/vnd.github+json" }, signal });
	if (!response.ok) throw new Error(`GitHub answered ${response.status} for the latest release`);
	const release = (await response.json()) as Release;
	const name = `sing-box-${release.tag_name.replace(/^v/, "")}-${process.platform}-${architecture}.tar.gz`;
	const asset = release.assets.find((one) => one.name === name);
	if (asset?.digest === undefined) throw new Error(`the release ${release.tag_name} has no ${name} with a digest`);

	const archive = join(scratch, "sing-box.tar.gz");
	const download = await fetch(asset.browser_download_url, { signal });
	if (!download.ok || download.body === null) throw new Error(`GitHub answered ${download.status} for ${name}`);
	await pipeline(download.body, createWriteStream(archive), { signal });
	const hash = createHash("sha256");
	await pipeline(createReadStream(archive), hash);
	if (`sha256:${hash.digest("hex")}` !== asset.digest) throw new Error(`${name} doesn't match its digest`);

	const { code } = await run("tar", ["-xzf", archive, "-C", scratch, "--strip-components", "1"], signal);
	if (code !== 0) throw new Error(`${name} couldn't be unpacked`);
	await chmod(join(scratch, "sing-box"), 0o755);
	await rename(join(scratch, "sing-box"), program);
}
