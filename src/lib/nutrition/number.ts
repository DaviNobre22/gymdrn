/** 1.200, 1,200 or 1.234,5: the app shows thousands this way, so people type them too. */
const THOUSANDS = /^[1-9]\d{0,2}([.,])\d{3}(\1\d{3})*((?!\1)[.,]\d{1,2})?$/;

/** A typed number, with a comma or a point. Null when it isn't one. */
export function readNumber(typed: string): number | null {
	let clean = typed.trim();
	const separator = clean.match(THOUSANDS)?.[1];
	if (separator) clean = clean.replaceAll(separator, '');
	clean = clean.replace(',', '.');
	return /^\d+(\.\d+)?$/.test(clean) ? Number(clean) : null;
}
