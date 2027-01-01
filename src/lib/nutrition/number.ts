/** A typed number, with a comma or a point. Null when it isn't one. */
export function readNumber(typed: string): number | null {
	const clean = typed.trim().replace(',', '.');
	return /^\d+(\.\d+)?$/.test(clean) ? Number(clean) : null;
}
