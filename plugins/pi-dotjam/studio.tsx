import { BACKGROUND_CONTEXT, type PersonId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type Held,
	type PlainAccess,
	useAction,
	useEvents,
	useHeld,
	useMe,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import {
	type CSSProperties,
	memo,
	type PointerEvent,
	startTransition,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import c from "./board.module.css";
import { COLORS, FRAME_MS, HEIGHT, line, type Patch, paint, WIDTH } from "./board.ts";
import { type Board, type BoardId, BoardPresence, messages, type PresentPerson } from "./contract.ts";
import { Export } from "./export.tsx";
import { pointerSender, whenIdle } from "./pointer.ts";

function cellAt(event: PointerEvent<HTMLButtonElement>, rotated: boolean) {
	const box = event.currentTarget.getBoundingClientRect();
	// The bounding box is in screen axes, even when the whole studio turns clockwise.
	const u = (event.clientX - box.left) / box.width;
	const v = (event.clientY - box.top) / box.height;
	const x = Math.floor((rotated ? v : u) * WIDTH);
	const y = rotated ? HEIGHT - 1 - Math.floor(u * HEIGHT) : Math.floor(v * HEIGHT);
	return x >= 0 && x < WIDTH && y >= 0 && y < HEIGHT ? y * WIDTH + x : undefined;
}

/** The colours others' pointers get on the board: bright inks, apart from each other on the dark panel. */
const CURSOR_COLORS = ["#ff4855", "#ffd33e", "#54ecff", "#c2f458", "#ff65b4", "#c695ff", "#ff823e", "#63ffb4"];

/** The pointer colour of a person: their id picks one, the same on everyone's page. */
function cursorColor(person: PersonId) {
	let hash = 0;
	for (const char of person) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
	return CURSOR_COLORS[hash % CURSOR_COLORS.length]!;
}

/** Moves a one-cell overlay onto `cell`: percentages of its own size, so a move is a transform, with no layout. */
const onCell = (cell: number) => `translate(${(cell % WIDTH) * 100}%, ${Math.floor(cell / WIDTH) * 100}%)`;

// Group the LEDs into one SVG path per ink, not 832 individual React elements. A memo of the pixels alone: a pointer
// moving, anyone's, never rebuilds it.
const Matrix = memo(function Matrix({ pixels }: { readonly pixels: string }) {
	const paths = COLORS.map(() => "");
	for (let i = 0; i < pixels.length; i++)
		paths[Number.parseInt(pixels[i]!, 36)] += `M${i % WIDTH} ${Math.floor(i / WIDTH)}h.88v.88h-.88Z`;
	return (
		<svg aria-hidden="true" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none">
			<g transform="translate(.06 .06)">
				{paths.map((d, i) => d && <path key={COLORS[i]} d={d} fill={i === 0 ? "#242336" : COLORS[i]} />)}
			</g>
		</svg>
	);
});

/** The loops offered, in frames. */
const LOOPS = [2, 4, 8, 12, 16, 24];

/** The frame of `reel` to show now while `playing`; none otherwise, or for someone who asked for less motion. */
function useReel(reel: readonly string[], playing: boolean): string | undefined {
	const [at, setAt] = useState(0);
	const count = reel.length;
	const on = playing && count > 1;
	useEffect(() => {
		if (!on || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		setAt(1);
		const timer = setInterval(() => setAt((n) => (n % count) + 1), FRAME_MS);
		return () => {
			clearInterval(timer);
			setAt(0);
		};
	}, [on, count]);
	return on && at > 0 ? reel[at - 1] : undefined;
}

/** A stroke not on the server yet, and where it goes: a saved frame's id, or none for the board. */
type Mark = Patch & { readonly frame: string | undefined };

const NOBODY: readonly PresentPerson[] = [];

/**
 * The others' pointers on the board, in a component of their own: their moves render these few markers, never the
 * board. Best effort: moves are gathered, however many people move, and drawn when the browser is idle, in a render
 * the person's own input interrupts; while the page is busy they wait, and only the last cells are drawn.
 */
const Cursors = memo(function Cursors({
	viewer,
	here,
	me,
}: {
	readonly viewer: PlainAccess<typeof BoardPresence> | undefined;
	readonly here: readonly PresentPerson[];
	readonly me: PersonId | undefined;
}) {
	const latest = useRef(new Map<PersonId, number>());
	const cancel = useRef<() => void>(undefined);
	const [cells, setCells] = useState<ReadonlyMap<PersonId, number>>(new Map());
	useEvents(viewer?.cursor, ({ value: { who, cell } }) => {
		if (who === me || (latest.current.get(who) ?? null) === cell) return;
		if (cell === null) latest.current.delete(who);
		else latest.current.set(who, cell);
		cancel.current ??= whenIdle(() => {
			cancel.current = undefined;
			startTransition(() => setCells(new Map(latest.current)));
		});
	});
	// Someone who left takes their pointer with them, so it isn't there when they come back.
	useEffect(() => {
		const present = new Set(here.map((one) => one.person));
		for (const person of latest.current.keys()) if (!present.has(person)) latest.current.delete(person);
		setCells(new Map(latest.current));
	}, [here]);
	useEffect(
		() => () => {
			cancel.current?.();
			cancel.current = undefined;
		},
		[],
	);
	return here.map(({ person, name }) => {
		const cell = cells.get(person);
		if (cell === undefined || person === me) return null;
		return (
			<span
				key={person}
				aria-hidden="true"
				className={c.cursor}
				data-dotjam-cursor={person}
				style={{ "--cursor-color": cursorColor(person), transform: onCell(cell) } as CSSProperties}
			>
				<span className={c.cursorName}>{name}</span>
			</span>
		);
	});
});

/** The board's whole screen: what the app draws once it holds board `thing`. */
export function Studio({
	workspace,
	thing,
	held,
	shareHref,
}: {
	readonly workspace: WorkspaceId;
	readonly thing: BoardId;
	readonly held: Held<typeof Board.contract, readonly ["pixels", "status", "saved", "loop", "reel"]>;
	/** Where the board is shared, for a reader who may; none for anyone else. */
	readonly shareHref: string | undefined;
}) {
	const { t } = useMessages(messages);
	const me = useMe();
	const { pixels, status, saved, loop, reel } = held.data;
	const { draw, reset } = held.can;
	const action = useAction(held);
	// Holding the presence is being here: the people with the board open, this view among them, and their pointers.
	const presence = useHeld(BoardPresence, { workspace, board: thing }, ["here"]);
	const here = presence.kind === "ready" ? presence.held.data.here : NOBODY;
	const viewer = presence.kind === "ready" ? presence.held.plain : undefined;
	const myPerson = me?.kind === "person" ? me.person : undefined;
	const pointer = useMemo(
		() => viewer && pointerSender((cell) => viewer.point({ cell }, BACKGROUND_CONTEXT)),
		[viewer],
	);
	useEffect(() => () => pointer?.stop(), [pointer]);
	const [ink, setInk] = useState(9);
	const [hover, setHover] = useState<number>();
	const [rotated, setRotated] = useState(false);
	const [paletteOpen, setPaletteOpen] = useState(true);
	const [confirm, setConfirm] = useState(false);
	// The saved frames, for those who may draw, and the one being edited: the board once it is gone.
	const film = useWatch(draw?.film) ?? [];
	const [picked, setPicked] = useState<string>();
	const at = picked === undefined ? -1 : film.findIndex(({ frame }) => frame === picked);
	const editing = film[at];
	/** The number of the frame at `index` of `film`, among all saved. */
	const numberOf = (index: number) => saved - film.length + index + 1;
	function pick(frame: string | undefined) {
		stroke.current = undefined;
		setHover(undefined);
		setConfirm(false);
		// The others' pages show the board: a pointer on a frame is not on it.
		pointer?.point(null);
		setPicked(frame);
	}
	const stroke = useRef<{ id: number; cell: number | undefined; ink: number; frame: string | undefined }>(undefined);
	// Don't connect a stroke across a physical orientation change.
	useEffect(() => {
		function stopStroke() {
			stroke.current = undefined;
			setHover(undefined);
		}
		window.addEventListener("resize", stopStroke);
		return () => window.removeEventListener("resize", stopStroke);
	}, []);
	const queue = useRef<Mark[]>([]);
	const [preview, setPreview] = useState<Mark[]>([]);
	// Show local strokes immediately, send at most one call at a time, and merge
	// unsent points of the same color on the same picture. Remote changes under the preview stay live.
	async function mark(cells: number[], color: number, frame: string | undefined) {
		if (!draw) return;
		const pending = queue.current;
		const tail = pending.at(-1);
		if (pending.length > 1 && tail?.color === color && tail.frame === frame)
			pending[pending.length - 1] = { cells: [...new Set([...tail.cells, ...cells])], color, frame };
		else pending.push({ cells, color, frame });
		setPreview([...pending]);
		if (pending.length > 1) return;
		while (pending.length) {
			const { frame: on, ...patch } = pending[0]!;
			await action.overlap((ctx) =>
				on === undefined ? draw.paint(patch, ctx) : draw.editFrame({ frame: on, ...patch }, ctx),
			);
			pending.shift();
			setPreview([...pending]);
		}
	}
	const target = editing?.frame;
	const picture = editing?.pixels ?? pixels;
	const shown = useMemo(
		() => preview.filter(({ frame }) => frame === target).reduce(paint, picture),
		[preview, picture, target],
	);
	// A loop rests on the picture itself while someone draws here, so they paint what they see.
	const playing = useReel(reel, target === undefined && hover === undefined && preview.length === 0);
	/** Shows the others where this pointer is on the board (not on a frame). */
	const pointAt = (cell: number | undefined) => {
		if (target === undefined) pointer?.point(cell ?? null);
	};
	function down(e: PointerEvent<HTMLButtonElement>) {
		if (!draw || stroke.current || e.button !== 0) return;
		const cell = cellAt(e, rotated);
		if (cell === undefined) return;
		pointAt(cell);
		if (e.altKey) {
			setInk(Number.parseInt(shown[cell]!, 36));
			return;
		}
		e.currentTarget.setPointerCapture(e.pointerId);
		stroke.current = { id: e.pointerId, cell, ink, frame: target };
		setHover(cell);
		void mark([cell], ink, target);
	}
	function move(e: PointerEvent<HTMLButtonElement>) {
		const cell = cellAt(e, rotated);
		setHover(cell);
		pointAt(cell);
		const active = stroke.current;
		if (!active || active.id !== e.pointerId || cell === active.cell) return;
		if (cell !== undefined)
			void mark(active.cell === undefined ? [cell] : line(active.cell, cell).slice(1), active.ink, active.frame);
		active.cell = cell;
	}
	function stop(e: PointerEvent<HTMLButtonElement>) {
		if (e.pointerId === stroke.current?.id) stroke.current = undefined;
	}
	return (
		<div className={c.page}>
			<div className={c.viewport} data-rotated={rotated}>
				<div className={c.studio}>
					<div className={`${c.bar} ${c.header}`}>
						<strong className={c.logo}>
							Dot<span>Jam</span>
						</strong>
						<span className={c.status} data-good={status === "Synced" && !preview.length}>
							TC002 · {preview.length ? "Drawing" : status}
						</span>
						{shareHref !== undefined && (
							<a className={c.control} href={shareHref}>
								{t("share")}
							</a>
						)}
						<button
							type="button"
							className={c.control}
							aria-pressed={rotated}
							onClick={() => {
								stroke.current = undefined;
								setHover(undefined);
								setRotated((value) => !value);
							}}
						>
							<span aria-hidden="true">{rotated ? "↶" : "↷"}</span> Rotate
						</button>
					</div>
					<div className={c.frame}>
						<button
							className={c.surface}
							type="button"
							disabled={!draw}
							aria-label="52 by 16 shared pixel board. Arrow keys move, Space paints."
							onPointerDown={down}
							onPointerMove={move}
							onPointerLeave={() => {
								setHover(undefined);
								pointAt(undefined);
							}}
							onPointerUp={(e) => {
								move(e);
								stop(e);
							}}
							onPointerCancel={stop}
							onLostPointerCapture={stop}
							onKeyDown={(e) => {
								const i = hover ?? 0;
								const x = i % WIDTH,
									y = Math.floor(i / WIDTH);
								switch (e.key) {
									case "ArrowUp":
										setHover(y > 0 ? i - WIDTH : i);
										break;
									case "ArrowDown":
										setHover(y < HEIGHT - 1 ? i + WIDTH : i);
										break;
									case "ArrowLeft":
										setHover(x > 0 ? i - 1 : i);
										break;
									case "ArrowRight":
										setHover(x < WIDTH - 1 ? i + 1 : i);
										break;
									case " ":
									case "Enter":
										setHover(i);
										void mark([i], ink, target);
										break;
									default:
										return;
								}
								e.preventDefault();
							}}
						>
							<Matrix pixels={playing ?? shown} />
							{hover !== undefined && (
								<span aria-hidden="true" className={c.hover} style={{ transform: onCell(hover) }} />
							)}
							{target === undefined && <Cursors viewer={viewer} here={here} me={myPerson} />}
						</button>
					</div>
					{draw ? (
						<>
							<div className={`${c.bar} ${c.brush}`}>
								{editing && <b aria-live="polite">{t("editing", numberOf(at))}</b>}
								<b>{ink === 0 ? "Eraser" : `Brush · ${COLORS[ink]?.toUpperCase()}`}</b>
								<span>
									{hover === undefined
										? "52 × 16"
										: `X ${(hover % WIDTH) + 1}  Y ${Math.floor(hover / WIDTH) + 1}`}
								</span>
								<button
									type="button"
									className={`${c.control} ${c.paletteToggle}`}
									aria-controls="dotjam-palette"
									aria-expanded={paletteOpen}
									onClick={() => setPaletteOpen((open) => !open)}
								>
									{paletteOpen ? "Hide colors" : "Colors"}
								</button>
							</div>
							{paletteOpen && (
								<div className={c.palette} id="dotjam-palette">
									{COLORS.map((hex, i) => (
										<button
											key={hex}
											type="button"
											title={i === 0 ? "Eraser" : hex}
											aria-label={i === 0 ? "Eraser" : hex}
											aria-pressed={ink === i}
											onClick={() => setInk(i)}
											style={{ backgroundColor: hex }}
										>
											{i === 0 ? "╱" : ""}
										</button>
									))}
								</div>
							)}
							<div className={`${c.bar} ${c.tools}`}>
								<span className={c.hint}>Drag to draw · Alt-click to sample · Black erases</span>
								{editing && (
									<button className={c.control} type="button" onClick={() => pick(undefined)}>
										{t("done")}
									</button>
								)}
								<button
									className={c.control}
									type="button"
									hidden={editing !== undefined}
									// What is saved is the board on the server: a stroke still being sent isn't on it yet.
									disabled={action.pending || preview.length > 0}
									onClick={() => void action.run((ctx) => draw.saveFrame(ctx))}
								>
									{t("save")}
								</button>
								<span>{t("saved", saved)}</span>
								<label className={c.loop}>
									{t("loop")}
									<select
										className={c.control}
										value={loop}
										onChange={(e) => {
											const frames = Number(e.target.value);
											void action.run((ctx) => draw.setLoop({ frames }, ctx));
										}}
									>
										<option value={0}>{t("loopOff")}</option>
										{[...new Set([...LOOPS, ...(loop > 0 ? [loop] : [])])]
											.sort((a, b) => a - b)
											.map((n) => (
												<option key={n} value={n}>
													{t("loopLast", n)}
												</option>
											))}
									</select>
								</label>
								{reset && !editing && !confirm && (
									<button className={c.control} type="button" onClick={() => setConfirm(true)}>
										Clear…
									</button>
								)}
								{reset && !editing && confirm && (
									<div className={c.bar}>
										<button className={c.control} type="button" onClick={() => setConfirm(false)}>
											Cancel
										</button>
										<button
											className={c.control}
											disabled={action.pending}
											type="button"
											onClick={() => {
												setConfirm(false);
												void action.run((ctx) => reset.clear(ctx));
											}}
										>
											Clear for everyone
										</button>
									</div>
								)}
							</div>
							<ErrorLine text={action.error} />
							{film.length > 0 && (
								<fieldset className={c.film}>
									<legend>{t("frames")}</legend>
									<button type="button" aria-pressed={!editing} onClick={() => pick(undefined)}>
										<Matrix pixels={pixels} />
										{t("board")}
									</button>
									{film.map((one, i) => (
										<button
											key={one.frame}
											type="button"
											aria-pressed={one.frame === target}
											onClick={() => pick(one.frame)}
										>
											<Matrix pixels={one.pixels} />
											{t("frame", numberOf(i))}
										</button>
									))}
								</fieldset>
							)}
						</>
					) : (
						<div className={c.bar}>52 × 16 · View only</div>
					)}
					<Export of={held} picture={shown} reel={reel} />
				</div>
			</div>
		</div>
	);
}
