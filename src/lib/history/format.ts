import type { Kind, WorkoutSet } from '#lib/db/types.ts';
import type { Language } from '#lib/i18n/language.ts';
import { formatTime } from '#lib/workout/values.ts';

const NBSP = '\u00a0';
const MINUTE_MS = 60_000;

const dateFormatters: Record<Language, Intl.DateTimeFormat> = {
	en: new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
	pt: new Intl.DateTimeFormat('pt-BR', { month: 'short', day: 'numeric', year: 'numeric' }),
};

const weightFormatters: Record<Language, Intl.NumberFormat> = {
	en: new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 2 }),
	pt: new Intl.NumberFormat('pt-BR', { useGrouping: false, maximumFractionDigits: 2 }),
};

export function formatDate(at: number, language: Language): string {
	// "12 de dez. de 2026" doesn't fit in one line with the rest of a row.
	return dateFormatters[language].format(at).replaceAll(' de ', ' ');
}

export function formatDuration(ms: number): string {
	const totalMinutes = Math.max(1, Math.floor(ms / MINUTE_MS));
	const hours = Math.floor(totalMinutes / 60);
	const minutes = totalMinutes % 60;
	if (hours > 0 && minutes > 0) return `${hours}${NBSP}h ${minutes}${NBSP}min`;
	if (hours > 0) return `${hours}${NBSP}h`;
	return `${minutes}${NBSP}min`;
}

export function formatValue(value: number, kind: Kind, language: Language): string {
	if (kind === 'time') return formatTime(value);
	if (kind === 'reps') {
		const count = Math.round(value);
		return `${count}${NBSP}${count === 1 ? 'rep' : 'reps'}`;
	}
	const rounded = Math.round(value * 100) / 100;
	return `${weightFormatters[language].format(rounded)}${NBSP}kg`;
}

export function formatSet(
	set: Pick<WorkoutSet, 'kind' | 'weight' | 'reps' | 'seconds'>,
	language: Language,
): string {
	if (set.kind === 'time') return formatValue(set.seconds ?? 0, 'time', language);
	if (set.kind === 'reps') return formatValue(set.reps ?? 0, 'reps', language);
	return `${formatValue(set.weight ?? 0, 'weight', language)}${NBSP}×${NBSP}${set.reps ?? 0}`;
}
