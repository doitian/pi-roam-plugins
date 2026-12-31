declare module "gifenc" {
	type MakeEncoder = () => {
		writeFrame(
			pixels: Uint8Array,
			width: number,
			height: number,
			options: { palette?: number[][]; delay: number; repeat: number },
		): void;
		finish(): void;
		bytes(): Uint8Array;
	};
	/** Absent where Node reads the CommonJS file (see `gif.ts`). */
	export const GIFEncoder: MakeEncoder | undefined;
	const gifenc: { GIFEncoder: MakeEncoder };
	export default gifenc;
}
