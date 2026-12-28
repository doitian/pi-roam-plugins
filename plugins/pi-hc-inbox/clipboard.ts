// Copies text for a button. A page opened over plain HTTP, as a phone may open Pi, has no `navigator.clipboard`: there
// the text is copied from a field, as the browser's own command does it.

export async function copyText(text: string): Promise<boolean> {
	// Asked at once, within the press: a browser refuses it later.
	if (navigator.clipboard === undefined) return copyFromField(text);
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		return copyFromField(text);
	}
}

function copyFromField(text: string): boolean {
	const focused = document.activeElement;
	const selection = getSelection();
	const range = selection !== null && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : undefined;
	const field = document.createElement("textarea");
	field.value = text;
	// No keyboard comes up for it, and it doesn't scroll into view.
	field.readOnly = true;
	field.style.cssText = "position: fixed; inset: 0 auto auto 0; opacity: 0; font-size: 16px";
	document.body.append(field);
	field.focus({ preventScroll: true });
	field.setSelectionRange(0, text.length);
	let copied = false;
	try {
		copied = document.execCommand("copy");
	} catch {
		copied = false;
	}
	field.remove();
	if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
	if (range !== undefined) {
		selection?.removeAllRanges();
		selection?.addRange(range);
	}
	return copied;
}
