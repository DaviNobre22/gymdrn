import type { Kind } from '#lib/db/types.ts';

const TIME_FIXED_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800];
const HOUR = 3600;
const EPS = 1e-9;

function nextStep(kind: Kind, index: number): number {
	if (kind === 'time') {
		if (index < TIME_FIXED_STEPS.length) return TIME_FIXED_STEPS[index] ?? 1;
		const hourIndex = index - TIME_FIXED_STEPS.length;
		const bases = [1, 2, 5];
		const base = bases[hourIndex % bases.length] ?? 1;
		const power = Math.floor(hourIndex / bases.length);
		return base * 10 ** power * HOUR;
	}
	const bases = kind === 'weight' ? [1, 2, 2.5, 5] : [1, 2, 5];
	const base = bases[index % bases.length] ?? 1;
	const power = Math.floor(index / bases.length);
	return base * 10 ** power;
}

/** Round values from at or below the lowest to at or above the highest: the first and last are the ends of the axis. */
export function axis(values: readonly number[], kind: Kind): number[] {
	if (values.length === 0) return [];

	let low = Number.POSITIVE_INFINITY;
	let high = Number.NEGATIVE_INFINITY;
	for (const value of values) {
		if (value < low) low = value;
		if (value > high) high = value;
	}

	if (low === high) {
		low = Math.max(0, low - 1);
		high += 1;
	} else if (low < 0) {
		low = 0;
	}

	for (let i = 0; i < 100; i++) {
		const step = nextStep(kind, i);
		const start = Math.max(0, Math.floor(low / step + EPS) * step);
		const end = Math.ceil(high / step - EPS) * step;
		const count = Math.round((end - start) / step) + 1;
		if (count >= 2 && count <= 4) {
			const marks: number[] = [];
			for (let j = 0; j < count; j++) {
				const raw = start + j * step;
				marks.push(Math.round(raw * 1e6) / 1e6);
			}
			return marks;
		}
	}

	return [Math.max(0, low), high];
}
