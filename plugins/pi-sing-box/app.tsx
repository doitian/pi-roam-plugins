// The sing-box app: the Pi's one proxy on one screen, for its owner. People open it from Home's tile or Switch app.

import { Button, Container, Heading, Radio, Text } from "@earendil-works/elanor-react";
import {
	ConfirmPopover,
	ErrorLine,
	type Hold,
	homePath,
	useAction,
	useHeld,
	useMe,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { HomeTileProps, PixelGlyph } from "@earendil-works/pi-roam/v1/web/home";
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import c from "./app.module.css";
import { CONFIG_MAX, type Group, messages, Panel, type ProxyView, SingBoxApp } from "./contract.ts";

const READ = ["view"] as const;
type Held = Extract<Hold<typeof Panel, typeof READ>, { kind: "ready" }>["held"];
type PartProps = { readonly held: Held; readonly view: ProxyView };

function useOwner(): boolean | undefined {
	const me = useMe();
	return me === undefined ? undefined : me?.kind === "person" && me.owner;
}

export function SingBox() {
	const { t } = useMessages(messages);
	const owner = useOwner();
	const hold = useHeld(Panel, owner ? {} : undefined, READ);
	const view = hold.kind === "ready" ? hold.held.data.view : null;
	return (
		<div className={c.page}>
			<Container>
				<div className={c.column}>
					{owner === false ? (
						<Text>{t("ownerOnly")}</Text>
					) : hold.kind === "failed" ? (
						<ErrorLine text={hold.error} />
					) : hold.kind === "ready" && view !== null ? (
						<>
							<Head held={hold.held} view={view} />
							{view.version === null && <Program held={hold.held} view={view} />}
							<Servers held={hold.held} view={view} />
							<ConfigPart held={hold.held} view={view} />
							{view.version !== null && <Program held={hold.held} view={view} />}
						</>
					) : (
						<Text className={c.muted}>{t("loading")}</Text>
					)}
				</div>
			</Container>
		</div>
	);
}

function Head({ held, view }: PartProps) {
	const { t } = useMessages(messages);
	const { run, pending, error } = useAction(held);
	const { version, config, problem } = view;
	return (
		<header>
			<div className={c.head}>
				<div className={c.about}>
					<Heading level={1} size={2}>
						{t("title")}
					</Heading>
					<output className={c.status}>
						<span aria-hidden="true" className={c.dot} data-run={view.run} />
						{t(version === null ? "notInstalled" : view.run)}
					</output>
				</div>
				{version === null || config === null ? null : view.run === "stopped" ? (
					<Button hierarchy="primary" onClick={() => void run((ctx) => held.plain.start(ctx))} pending={pending}>
						{t("start")}
					</Button>
				) : (
					<Button hierarchy="secondary" onClick={() => void run((ctx) => held.plain.stop(ctx))} pending={pending}>
						{t("stop")}
					</Button>
				)}
			</div>
			{version === null ? (
				<Text className={c.muted}>{t("needsInstall")}</Text>
			) : config === null ? (
				<Text className={c.muted}>{t("needsConfig")}</Text>
			) : null}
			{error ? <ErrorLine text={error} /> : problem ? <ErrorLine text={problem} /> : null}
		</header>
	);
}

function Servers({ held, view }: PartProps) {
	const { t } = useMessages(messages);
	if (view.config === null) return null;
	const { groups } = view.config;
	if (groups.length === 0)
		return (
			<Section title={t("servers")}>
				<Text className={c.muted}>{t("noServers")}</Text>
			</Section>
		);
	// One group needs no name of its own: it is the servers.
	return groups.map((group) => (
		<Section key={group.tag} title={groups.length === 1 ? t("servers") : group.tag}>
			<ServerPicker group={group} held={held} />
		</Section>
	));
}

function ServerPicker({ held, group }: { readonly held: Held; readonly group: Group }) {
	const { run, pending, error } = useAction(held);
	return (
		<>
			<Radio.Group
				aria-label={group.tag}
				className={c.servers}
				disabled={pending}
				onValueChange={(server) =>
					void run((ctx) => held.plain.select({ group: group.tag, server: String(server) }, ctx))
				}
				value={group.selected}
			>
				{group.servers.map(({ tag, type, address }) => (
					// biome-ignore lint/a11y/noLabelWithoutControl: the radio in it is its control.
					<label className={c.server} key={tag}>
						<Radio.Root value={tag}>
							<Radio.Indicator />
						</Radio.Root>
						<span>
							{tag}
							<small>{address === null ? type : `${type} · ${address}`}</small>
						</span>
					</label>
				))}
			</Radio.Group>
			{error && <ErrorLine text={error} />}
		</>
	);
}

function ConfigPart({ held, view: { version, config } }: PartProps) {
	const { t } = useMessages(messages);
	const { run, pending, error } = useAction(held);
	const [refused, setRefused] = useState<string>();
	const input = useRef<HTMLInputElement>(null);
	async function take(file: File) {
		setRefused(undefined);
		if (file.size > CONFIG_MAX) return setRefused(t("tooLarge"));
		await run(async (ctx) => held.plain.importConfig({ name: file.name, toml: await file.text() }, ctx));
	}
	return (
		<Section title={t("config")}>
			<div className={c.row}>
				<div className={c.about}>
					<Text className={c.selectable}>{config?.name ?? t("noConfig")}</Text>
					<Text className={`${c.muted} ${c.selectable}`}>
						{config === null
							? t("configHint")
							: config.listens.length > 0
								? t("listens", config.listens.join(", "))
								: null}
					</Text>
				</div>
				<input
					accept=".toml,application/toml"
					aria-label={t("importConfig")}
					hidden
					onChange={(event) => {
						const [file] = event.currentTarget.files ?? [];
						// So the same file, mended, can be picked again.
						event.currentTarget.value = "";
						if (file) void take(file);
					}}
					ref={input}
					type="file"
				/>
				<Button
					hierarchy={version !== null && config === null ? "primary" : "secondary"}
					onClick={() => input.current?.click()}
					pending={pending}
				>
					{t(config === null ? "importConfig" : "replaceConfig")}
				</Button>
			</div>
			{(refused ?? error) && <ErrorLine text={(refused ?? error)!} />}
		</Section>
	);
}

function Program({ held, view: { version, installing } }: PartProps) {
	const { t } = useMessages(messages);
	const { run, pending, error } = useAction(held);
	return (
		<Section title={t("program")}>
			<div className={c.row}>
				<div className={c.about}>
					<Text>{version === null ? t("notInstalled") : t("version", version)}</Text>
					{version === null && <Text className={c.muted}>{t("programHint")}</Text>}
				</div>
				{version === null ? (
					<Button
						hierarchy="primary"
						onClick={() => void run((ctx) => held.plain.install(ctx))}
						pending={pending || installing}
					>
						{t(pending || installing ? "installing" : "install")}
					</Button>
				) : (
					<ConfirmPopover
						act={t("uninstall")}
						onConfirm={async (ctx) => void (await held.plain.uninstall(ctx))}
						text={t("uninstallText")}
						title={t("uninstallTitle")}
						trigger={
							<Button hierarchy="tertiary" semantic="negative">
								{t("uninstall")}
							</Button>
						}
					/>
				)}
			</div>
			{error && <ErrorLine text={error} />}
		</Section>
	);
}

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
	const id = useId();
	return (
		<section aria-labelledby={id} className={c.section}>
			<Heading id={id} level={2} size={6}>
				{title}
			</Heading>
			{children}
		</section>
	);
}

/** A box with a way through it, on Home's pixel grid. */
const BOX: PixelGlyph = {
	columns: 6,
	cells: [
		[0, 1, "blue"],
		[0, 2, "blue"],
		[0, 3, "blue"],
		[0, 4, "blue"],
		[1, 1, "blue"],
		[1, 4, "blue"],
		[2, 0, "coral"],
		[2, 2, "yellow"],
		[2, 3, "yellow"],
		[2, 5, "cyan"],
		[3, 1, "blue"],
		[3, 4, "blue"],
		[4, 1, "blue"],
		[4, 2, "blue"],
		[4, 3, "blue"],
		[4, 4, "blue"],
	],
};

/** Tells Home the app's tile, for the Pi's owner; draws nothing itself. */
export function SingBoxTile({ onTile }: HomeTileProps) {
	const { t } = useMessages(messages);
	const title = t("title");
	const shown = useOwner() === true;
	useLayoutEffect(() => {
		onTile(shown ? { title, glyph: BOX, path: homePath([], SingBoxApp) } : null);
	}, [onTile, shown, title]);
	return null;
}
