import type { Language } from '#lib/i18n/language.ts';

const WEIGHT_PATTERN = /^(?:\d+(?:[.,]\d{0,2})?|[.,]\d{1,2})$/;
const WHOLE_PATTERN = /^\d+$/;
const MAX_VALUE = 10000;

/**
 * Parses a weight in kg. Accepts comma or point and up to 2 decimals.
 * Returns `null` when empty and `undefined` when not a valid weight.
 */
export function parseWeight(text: string): number | null | undefined {
	const trimmed = text.trim();
	if (trimmed === '') return null;
	if (!WEIGHT_PATTERN.test(trimmed)) return undefined;
	const value = Number(trimmed.replace(',', '.'));
	if (!Number.isFinite(value) || value < 0 || value >= MAX_VALUE) return undefined;
	return value;
}

/**
 * Parses reps as a whole number from 1.
 * Returns `null` when empty and `undefined` when not valid.
 */
export function parseReps(text: string): number | null | undefined {
	const trimmed = text.trim();
	if (trimmed === '') return null;
	if (!WHOLE_PATTERN.test(trimmed)) return undefined;
	const value = Number(trimmed);
	if (!Number.isFinite(value) || value < 1 || value >= MAX_VALUE) return undefined;
	return value;
}

/**
 * Parses minutes and seconds into total seconds. Either field may be left empty.
 * Returns `null` when both are empty and `undefined` when not valid.
 */
export function parseTime(minutes: string, seconds: string): number | null | undefined {
	const minText = minutes.trim();
	const secText = seconds.trim();
	if (minText === '' && secText === '') return null;
	if (minText !== '' && !WHOLE_PATTERN.test(minText)) return undefined;
	if (secText !== '' && !WHOLE_PATTERN.test(secText)) return undefined;
	const min = minText === '' ? 0 : Number(minText);
	const sec = secText === '' ? 0 : Number(secText);
	if (!Number.isFinite(min) || !Number.isFinite(sec) || min >= MAX_VALUE || sec >= MAX_VALUE) {
		return undefined;
	}
	const total = min * 60 + sec;
	if (!Number.isFinite(total) || total <= 0) return undefined;
	return total;
}

/** Formats a weight for the given language without thousands separators. */
export function formatWeight(weight: number, language: Language): string {
	const text = String(weight);
	return language === 'pt' ? text.replace('.', ',') : text;
}

/** Formats a duration in seconds as `m:ss`. */
export function formatTime(seconds: number): string {
	const whole = Math.max(0, Math.floor(seconds));
	const mins = Math.floor(whole / 60);
	const secs = whole % 60;
	return `${mins}:${String(secs).padStart(2, '0')}`;
}

/** Splits total seconds into input field strings for minutes and seconds. */
export function splitTime(seconds: number): { minutes: string; seconds: string } {
	const whole = Math.max(0, Math.floor(seconds));
	const mins = Math.floor(whole / 60);
	const secs = whole % 60;
	return {
		minutes: mins > 0 ? String(mins) : '',
		seconds: mins > 0 ? String(secs).padStart(2, '0') : String(secs),
	};
}
