import type { Kind } from '../db/types';

export class HevyError extends Error {
	reason: 'not-hevy' | 'empty' | 'date' | 'broken';

	constructor(reason: HevyError['reason'], message?: string) {
		super(message ?? reason);
		this.name = 'HevyError';
		this.reason = reason;
	}
}

export interface HevySet {
	name: string;
	kind: Kind;
	weight: number | null;
	reps: number | null;
	seconds: number | null;
}

export interface HevyWorkout {
	id: string;
	name: string;
	startedAt: number;
	finishedAt: number;
	sets: HevySet[];
}

export interface HevyExercise {
	name: string;
	kind: Kind;
	sets: number;
}

export interface HevyLeft {
	warmups: number;
	notes: number;
	descriptions: number;
	supersets: number;
	efforts: number;
	distances: number;
	sets: number;
	weights: number;
	times: number;
}

export interface HevyFile {
	workouts: HevyWorkout[];
	exercises: HevyExercise[];
	left: HevyLeft;
}

const LB_TO_KG = 0.45359237;
const MIN_WORKOUT_MS = 60_000;
const MAX_TITLE = 1000;
const MAX_NUMBER = 1_000_000;
const NUMBER_RE = /^\d+(?:\.\d+)?$/;

const MONTHS: Readonly<Record<string, number>> = {
	jan: 0,
	january: 0,
	janeiro: 0,
	feb: 1,
	february: 1,
	fev: 1,
	fevereiro: 1,
	mar: 2,
	march: 2,
	marco: 2,
	março: 2,
	apr: 3,
	april: 3,
	abr: 3,
	abril: 3,
	may: 4,
	mai: 4,
	maio: 4,
	jun: 5,
	june: 5,
	junho: 5,
	jul: 6,
	july: 6,
	julho: 6,
	aug: 7,
	august: 7,
	ago: 7,
	agosto: 7,
	sep: 8,
	sept: 8,
	september: 8,
	set: 8,
	setembro: 8,
	oct: 9,
	october: 9,
	out: 9,
	outubro: 9,
	nov: 10,
	november: 10,
	novembro: 10,
	dec: 11,
	december: 11,
	dez: 11,
	dezembro: 11,
};

const DATE_RE =
	/^\s*(\d{1,2})\s+(?:de\s+)?([a-zç]+)\.?\s+(?:de\s+)?(\d{4}),\s+(\d{1,2}):(\d{2})\s*$/i;

function pad2(n: number): string {
	return n < 10 ? `0${n}` : String(n);
}

function parseDate(raw: string): { time: number; stamp: string } {
	const match = DATE_RE.exec(raw);
	if (!match) throw new HevyError('date', `Invalid date: ${raw}`);

	const day = Number(match[1]);
	const monthName = (match[2] ?? '').toLowerCase();
	const month = MONTHS[monthName];
	const year = Number(match[3]);
	const hour = Number(match[4]);
	const minute = Number(match[5]);

	if (
		month === undefined ||
		year < 2000 ||
		day < 1 ||
		day > 31 ||
		hour < 0 ||
		hour > 23 ||
		minute < 0 ||
		minute > 59
	) {
		throw new HevyError('date', `Invalid date: ${raw}`);
	}

	// Check the calendar day at noon so a time skipped by a clock change is still accepted.
	const calendar = new Date(year, month, day, 12, 0, 0, 0);
	if (
		calendar.getFullYear() !== year ||
		calendar.getMonth() !== month ||
		calendar.getDate() !== day
	) {
		throw new HevyError('date', `Invalid date: ${raw}`);
	}

	const date = new Date(year, month, day, hour, minute, 0, 0);
	return {
		time: date.getTime(),
		stamp: `${year}${pad2(month + 1)}${pad2(day)}-${pad2(hour)}${pad2(minute)}`,
	};
}

function parseNumber(raw: string): number | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	if (!NUMBER_RE.test(trimmed)) {
		throw new HevyError('broken', `Invalid number: ${raw}`);
	}
	const value = Number(trimmed);
	if (!Number.isFinite(value) || value < 0 || value > MAX_NUMBER) {
		throw new HevyError('broken', `Invalid number: ${raw}`);
	}
	return value;
}

/** Reads the cell that opens with the quote at `open`. */
function readQuoted(text: string, open: number): { value: string; next: number } {
	let value = '';
	let start = open + 1;
	for (;;) {
		const quote = text.indexOf('"', start);
		if (quote === -1) throw new HevyError('broken', 'Unclosed quote in CSV');
		value += text.slice(start, quote);
		const after = text[quote + 1];
		if (endsCell(after)) return { value, next: quote + 1 };
		if (after !== '"') {
			throw new HevyError('broken', 'Unexpected character after closing quote');
		}
		value += '"';
		start = quote + 2;
	}
}

const endsCell = (char: string | undefined) =>
	char === undefined || char === ',' || char === '\n' || char === '\r';

function readBare(text: string, start: number): { value: string; next: number } {
	let next = start;
	while (!endsCell(text[next])) {
		if (text[next] === '"') throw new HevyError('broken', 'Unexpected quote in unquoted field');
		next++;
	}
	return { value: text.slice(start, next), next };
}

function skipLineEnd(text: string, i: number): number {
	if (i >= text.length) return i;
	return text[i] === '\r' && text[i + 1] === '\n' ? i + 2 : i + 1;
}

function readCsvRow(text: string, startIndex: number): { row: string[]; next: number } {
	const row: string[] = [];
	let i = startIndex;
	for (;;) {
		const { value, next } = text[i] === '"' ? readQuoted(text, i) : readBare(text, i);
		row.push(value);
		if (text[next] !== ',') return { row, next: skipLineEnd(text, next) };
		i = next + 1;
	}
}

interface ParsedRow {
	title: string;
	start: { time: number; stamp: string };
	endTime: number;
	description: string;
	exerciseTitle: string;
	supersetId: string;
	exerciseNotes: string;
	setType: string;
	weightKg: number | null;
	reps: number | null;
	seconds: number | null;
	distance: number | null;
	rpe: number | null;
}

interface ExerciseBucket {
	hasNote: boolean;
	hasSuperset: boolean;
	sets: HevySet[];
}

interface WorkoutBucket {
	titles: Set<string>;
	stamp: string;
	startedAt: number;
	finishedAt: number;
	hasDescription: boolean;
	exercises: Map<string, ExerciseBucket>;
}

const KNOWN_COLUMNS = new Set([
	'title',
	'start_time',
	'end_time',
	'exercise_title',
	'set_type',
	'weight_kg',
	'weight_lbs',
	'reps',
	'duration_seconds',
	'description',
	'superset_id',
	'exercise_notes',
	'distance_km',
	'distance_miles',
	'rpe',
]);

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Without the empty lines at the end. */
function trimLines(text: string): string {
	let end = text.length;
	for (;;) {
		let lineStart = end;
		while (lineStart > 0 && text[lineStart - 1] === ' ') lineStart--;
		const char = text[lineStart - 1];
		if (char !== '\n' && char !== '\r') return text.slice(0, end);
		end = char === '\n' && text[lineStart - 2] === '\r' ? lineStart - 2 : lineStart - 1;
	}
}

/** Where each column is. Only the optional ones can be -1, which reads as an empty cell. */
interface Columns {
	count: number;
	title: number;
	start: number;
	end: number;
	exercise: number;
	setType: number;
	weight: number;
	inPounds: boolean;
	reps: number;
	seconds: number;
	description: number;
	superset: number;
	notes: number;
	distance: number;
	rpe: number;
}

function findColumns(header: readonly string[]): Columns {
	const indexOf = (name: string) => header.indexOf(name);
	const either = (a: string, b: string) => (indexOf(a) === -1 ? indexOf(b) : indexOf(a));
	const required = {
		title: indexOf('title'),
		start: indexOf('start_time'),
		end: indexOf('end_time'),
		exercise: indexOf('exercise_title'),
		setType: indexOf('set_type'),
		weight: either('weight_kg', 'weight_lbs'),
		reps: indexOf('reps'),
		seconds: indexOf('duration_seconds'),
	};
	if (Object.values(required).includes(-1)) {
		throw new HevyError('not-hevy', 'Missing required Hevy columns');
	}
	const duplicate = header.find((name, i) => KNOWN_COLUMNS.has(name) && indexOf(name) !== i);
	if (duplicate) throw new HevyError('broken', `Duplicate column: ${duplicate}`);
	for (const [a, b] of [
		['weight_kg', 'weight_lbs'],
		['distance_km', 'distance_miles'],
	] as const) {
		if (indexOf(a) !== -1 && indexOf(b) !== -1) {
			throw new HevyError('broken', `Both ${a} and ${b} columns present`);
		}
	}
	return {
		...required,
		count: header.length,
		inPounds: indexOf('weight_kg') === -1,
		description: indexOf('description'),
		superset: indexOf('superset_id'),
		notes: indexOf('exercise_notes'),
		distance: either('distance_km', 'distance_miles'),
		rpe: indexOf('rpe'),
	};
}

function readHeader(text: string): { columns: Columns; next: number } {
	let first: { row: string[]; next: number };
	try {
		first = readCsvRow(text, 0);
	} catch {
		throw new HevyError('not-hevy', 'Missing header row');
	}
	return { columns: findColumns(first.row), next: first.next };
}

function parseWeight(raw: string, inPounds: boolean): number | null {
	const weight = parseNumber(raw);
	if (weight === null) return null;
	return Math.round((inPounds ? weight * LB_TO_KG : weight) * 100) / 100;
}

function parseRow(
	row: readonly string[],
	columns: Columns,
	rowNumber: number,
	getDate: typeof parseDate,
): ParsedRow {
	if (row.length !== columns.count) {
		throw new HevyError(
			'broken',
			`Row ${rowNumber} has ${row.length} cells, expected ${columns.count}`,
		);
	}
	const cell = (column: number) => row[column] ?? '';

	const title = cell(columns.title);
	if (title.length > MAX_TITLE) {
		throw new HevyError('broken', `Row ${rowNumber} has a title over ${MAX_TITLE} characters`);
	}
	const exerciseTitle = cell(columns.exercise);
	if (!exerciseTitle.trim() || exerciseTitle.length > MAX_TITLE) {
		throw new HevyError('broken', `Row ${rowNumber} has an invalid exercise title`);
	}
	const start = getDate(cell(columns.start));
	const end = getDate(cell(columns.end));
	const weightKg = parseWeight(cell(columns.weight), columns.inPounds);
	const reps = parseNumber(cell(columns.reps));
	if (reps !== null && !Number.isInteger(reps)) {
		throw new HevyError('broken', `Row ${rowNumber} has non-integer reps`);
	}
	return {
		title,
		start,
		endTime: end.time,
		description: cell(columns.description),
		exerciseTitle,
		supersetId: cell(columns.superset),
		exerciseNotes: cell(columns.notes),
		setType: cell(columns.setType).trim().toLowerCase(),
		weightKg,
		reps,
		seconds: parseNumber(cell(columns.seconds)),
		distance: parseNumber(cell(columns.distance)),
		rpe: parseNumber(cell(columns.rpe)),
	};
}

function readRows(text: string): ParsedRow[] {
	const { columns, next: firstRow } = readHeader(text);
	const dates = new Map<string, ReturnType<typeof parseDate>>();
	const getDate = (raw: string) => {
		let date = dates.get(raw);
		if (!date) {
			date = parseDate(raw);
			dates.set(raw, date);
		}
		return date;
	};
	const rows: ParsedRow[] = [];
	let cursor = firstRow;
	while (cursor < text.length) {
		const { row, next } = readCsvRow(text, cursor);
		cursor = next;
		rows.push(parseRow(row, columns, rows.length + 2, getDate));
	}
	return rows;
}

/** The workout of a row: the one that started in the same minute, or a new one. */
function workoutOf(workouts: Map<string, WorkoutBucket>, row: ParsedRow): WorkoutBucket {
	const finishedAt = Math.max(row.endTime, row.start.time + MIN_WORKOUT_MS);
	let workout = workouts.get(row.start.stamp);
	if (!workout) {
		workout = {
			titles: new Set(),
			stamp: row.start.stamp,
			startedAt: row.start.time,
			finishedAt,
			hasDescription: false,
			exercises: new Map(),
		};
		workouts.set(row.start.stamp, workout);
	}
	if (row.title.trim()) workout.titles.add(row.title);
	if (row.description.trim()) workout.hasDescription = true;
	workout.finishedAt = Math.max(workout.finishedAt, finishedAt);
	return workout;
}

function exerciseOf({ exercises }: WorkoutBucket, row: ParsedRow): ExerciseBucket {
	let exercise = exercises.get(row.exerciseTitle);
	if (!exercise) {
		exercise = { hasNote: false, hasSuperset: false, sets: [] };
		exercises.set(row.exerciseTitle, exercise);
	}
	if (row.exerciseNotes.trim()) exercise.hasNote = true;
	if (row.supersetId.trim()) exercise.hasSuperset = true;
	return exercise;
}

const isPositive = (value: number | null): value is number => value !== null && value > 0;

/** The set as the app keeps it, or nothing when the row has no reps and no time. */
function toSet(row: ParsedRow, withWeight: ReadonlySet<string>): HevySet | undefined {
	const { exerciseTitle: name, weightKg, reps, seconds } = row;
	if (isPositive(reps)) {
		return weightKg !== null || withWeight.has(name)
			? { name, kind: 'weight', weight: weightKg ?? 0, reps, seconds: null }
			: { name, kind: 'reps', weight: null, reps, seconds: null };
	}
	if (isPositive(seconds)) return { name, kind: 'time', weight: null, reps: null, seconds };
	return undefined;
}

/** Counts what a kept set has in Hevy and has no room for here. */
function countValues(left: HevyLeft, row: ParsedRow, { kind }: HevySet): void {
	if (kind === 'time' && isPositive(row.weightKg)) left.weights++;
	if (kind !== 'time' && isPositive(row.seconds)) left.times++;
	if (isPositive(row.rpe)) left.efforts++;
	if (isPositive(row.distance)) left.distances++;
}

/** Counts what workouts and exercises have in Hevy and have no room for here. */
function countTexts(left: HevyLeft, workouts: Iterable<WorkoutBucket>): void {
	for (const { hasDescription, exercises } of workouts) {
		if (hasDescription) left.descriptions++;
		for (const { hasNote, hasSuperset } of exercises.values()) {
			if (hasNote) left.notes++;
			if (hasSuperset) left.supersets++;
		}
	}
}

function groupRows(rows: readonly ParsedRow[], left: HevyLeft): WorkoutBucket[] {
	const withWeight = new Set(
		rows.filter(({ weightKg }) => weightKg !== null).map(({ exerciseTitle }) => exerciseTitle),
	);
	const workouts = new Map<string, WorkoutBucket>();
	for (const row of rows) {
		const exercise = exerciseOf(workoutOf(workouts, row), row);
		if (row.setType === 'warmup') {
			left.warmups++;
			continue;
		}
		const set = toSet(row, withWeight);
		if (!set) {
			left.sets++;
			continue;
		}
		countValues(left, row, set);
		exercise.sets.push(set);
	}
	countTexts(left, workouts.values());
	return [...workouts.values()];
}

/** Every exercise, the one with the most sets first. With weight anywhere, it is done with weight. */
function listExercises(workouts: readonly HevyWorkout[]): HevyExercise[] {
	const exercises = new Map<string, HevyExercise>();
	const rank: readonly Kind[] = ['time', 'reps', 'weight'];
	for (const { name, kind } of workouts.flatMap(({ sets }) => sets)) {
		const exercise = exercises.get(name) ?? { name, kind, sets: 0 };
		exercise.sets++;
		if (rank.indexOf(kind) > rank.indexOf(exercise.kind)) exercise.kind = kind;
		exercises.set(name, exercise);
	}
	return [...exercises.values()].sort((a, b) => b.sets - a.sets || byCodeUnit(a.name, b.name));
}

/** Reads a Hevy workouts CSV export. Refuses the whole file on any bad row. */
export function parseHevy(text: string): HevyFile {
	const raw = text.startsWith('\uFEFF') ? text.slice(1) : text;
	if (!raw.trim()) throw new HevyError('not-hevy', 'Empty file');

	const left: HevyLeft = {
		warmups: 0,
		notes: 0,
		descriptions: 0,
		supersets: 0,
		efforts: 0,
		distances: 0,
		sets: 0,
		weights: 0,
		times: 0,
	};
	const workouts = groupRows(readRows(trimLines(raw)), left)
		.map(({ stamp, titles, startedAt, finishedAt, exercises }) => ({
			id: `hevy-${stamp}`,
			name: [...titles].join(' + '),
			startedAt,
			finishedAt,
			sets: [...exercises.values()].flatMap(({ sets }) => sets),
		}))
		.filter(({ sets }) => sets.length > 0)
		.sort((a, b) => a.startedAt - b.startedAt || byCodeUnit(a.id, b.id));
	if (workouts.length === 0) throw new HevyError('empty', 'No workouts to import');

	return { workouts, exercises: listExercises(workouts), left };
}
