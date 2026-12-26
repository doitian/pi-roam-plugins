import { ErrorLine, type Held, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import c from "./board.module.css";
import { COLORS, HEIGHT, line, type Patch, paint, WIDTH } from "./board.ts";
import { type Board, messages } from "./contract.ts";

function cellAt(event: PointerEvent<HTMLButtonElement>, rotated: boolean) {
	const box = event.currentTarget.getBoundingClientRect();
	// The bounding box is in screen axes, even when the whole studio turns clockwise.
	const u = (event.clientX - box.left) / box.width;
	const v = (event.clientY - box.top) / box.height;
	const x = Math.floor((rotated ? v : u) * WIDTH);
	const y = rotated ? HEIGHT - 1 - Math.floor(u * HEIGHT) : Math.floor(v * HEIGHT);
	return x >= 0 && x < WIDTH && y >= 0 && y < HEIGHT ? y * WIDTH + x : undefined;
}

// Group the LEDs into one SVG path per ink, not 832 individual React elements.
function Matrix({ pixels, hover }: { pixels: string; hover?: number }) {
	const paths = COLORS.map(() => "");
	for (let i = 0; i < pixels.length; i++)
		paths[Number.parseInt(pixels[i]!, 36)] += `M${i % WIDTH} ${Math.floor(i / WIDTH)}h.88v.88h-.88Z`;
	return (
		<svg aria-hidden="true" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none">
			<g transform="translate(.06 .06)">
				{paths.map((d, i) => d && <path key={COLORS[i]} d={d} fill={i === 0 ? "#242336" : COLORS[i]} />)}
			</g>
			{hover !== undefined && (
				<rect
					x={hover % WIDTH}
					y={Math.floor(hover / WIDTH)}
					width={1}
					height={1}
					fill="none"
					stroke="white"
					strokeWidth={0.11}
				/>
			)}
		</svg>
	);
}
/** The board's whole screen: what the app draws once it holds the board. */
export function Studio({
	held,
	shareHref,
}: {
	readonly held: Held<typeof Board.contract, readonly ["pixels", "status"]>;
	/** Where the board is shared, for a reader who may; none for anyone else. */
	readonly shareHref: string | undefined;
}) {
	const { t } = useMessages(messages);
	const { pixels, status } = held.data;
	const { draw, reset } = held.can;
	const action = useAction(held);
	const [ink, setInk] = useState(9);
	const [hover, setHover] = useState<number>();
	const [rotated, setRotated] = useState(false);
	const [paletteOpen, setPaletteOpen] = useState(true);
	const [confirm, setConfirm] = useState(false);
	const stroke = useRef<{ id: number; cell: number | undefined; ink: number }>(undefined);
	// Don't connect a stroke across a physical orientation change.
	useEffect(() => {
		function stopStroke() {
			stroke.current = undefined;
			setHover(undefined);
		}
		window.addEventListener("resize", stopStroke);
		return () => window.removeEventListener("resize", stopStroke);
	}, []);
	const queue = useRef<Patch[]>([]);
	const [preview, setPreview] = useState<Patch[]>([]);
	// Show local strokes immediately, send at most one call at a time, and merge
	// unsent points of the same color. Remote changes under the preview stay live.
	async function mark(cells: number[], color: number) {
		if (!draw) return;
		const pending = queue.current;
		const tail = pending.at(-1);
		if (pending.length > 1 && tail?.color === color)
			pending[pending.length - 1] = { cells: [...new Set([...tail.cells, ...cells])], color };
		else pending.push({ cells, color });
		setPreview([...pending]);
		if (pending.length > 1) return;
		while (pending.length) {
			const patch = pending[0]!;
			await action.overlap((ctx) => draw.paint(patch, ctx));
			pending.shift();
			setPreview([...pending]);
		}
	}
	const shown = preview.reduce(paint, pixels);
	function down(e: PointerEvent<HTMLButtonElement>) {
		if (!draw || stroke.current || e.button !== 0) return;
		const cell = cellAt(e, rotated);
		if (cell === undefined) return;
		if (e.altKey) {
			setInk(Number.parseInt(shown[cell]!, 36));
			return;
		}
		e.currentTarget.setPointerCapture(e.pointerId);
		stroke.current = { id: e.pointerId, cell, ink };
		setHover(cell);
		void mark([cell], ink);
	}
	function move(e: PointerEvent<HTMLButtonElement>) {
		const cell = cellAt(e, rotated);
		setHover(cell);
		const active = stroke.current;
		if (!active || active.id !== e.pointerId || cell === active.cell) return;
		if (cell !== undefined)
			void mark(active.cell === undefined ? [cell] : line(active.cell, cell).slice(1), active.ink);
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
							onPointerLeave={() => setHover(undefined)}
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
										void mark([i], ink);
										break;
									default:
										return;
								}
								e.preventDefault();
							}}
						>
							<Matrix pixels={shown} hover={hover} />
						</button>
					</div>
					{draw ? (
						<>
							<div className={`${c.bar} ${c.brush}`}>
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
								{reset && !confirm && (
									<button className={c.control} type="button" onClick={() => setConfirm(true)}>
										Clear…
									</button>
								)}
								{reset && confirm && (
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
						</>
					) : (
						<div className={c.bar}>52 × 16 · View only</div>
					)}
				</div>
			</div>
		</div>
	);
}
