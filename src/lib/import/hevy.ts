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
	key: string;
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
}

export interface HevyFile {
	workouts: HevyWorkout[];
	exercises: HevyExercise[];
	left: HevyLeft;
}

const LB_TO_KG = 0.45359237;
const MIN_WORKOUT_MS = 60_000;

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
		year < 100 ||
		day < 1 ||
		day > 31 ||
		hour < 0 ||
		hour > 23 ||
		minute < 0 ||
		minute > 59
	) {
		throw new HevyError('date', `Invalid date: ${raw}`);
	}

	const date = new Date(year, month, day, hour, minute, 0, 0);
	if (
		date.getFullYear() !== year ||
		date.getMonth() !== month ||
		date.getDate() !== day ||
		date.getHours() !== hour ||
		date.getMinutes() !== minute
	) {
		throw new HevyError('date', `Invalid date: ${raw}`);
	}

	return {
		time: date.getTime(),
		stamp: `${year}${pad2(month + 1)}${pad2(day)}-${pad2(hour)}${pad2(minute)}`,
	};
}

function parseNumber(raw: string): number | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	const value = Number(trimmed);
	if (!Number.isFinite(value) || value < 0) {
		throw new HevyError('broken', `Invalid number: ${raw}`);
	}
	return value;
}

function parseCsv(text: string): string[][] {
	const rows: string[][] = [];
	const len = text.length;
	let i = 0;

	while (i < len) {
		const row: string[] = [];
		for (;;) {
			let value = '';
			if (text[i] === '"') {
				i++;
				let start = i;
				let closed = false;
				while (i < len) {
					if (text[i] === '"') {
						value += text.slice(start, i);
						if (text[i + 1] === '"') {
							value += '"';
							i += 2;
							start = i;
						} else {
							i++;
							closed = true;
							break;
						}
					} else {
						i++;
					}
				}
				if (!closed) throw new HevyError('broken', 'Unclosed quote in CSV');
				const next = text[i];
				if (next !== undefined && next !== ',' && next !== '\n' && next !== '\r') {
					throw new HevyError('broken', 'Unexpected character after closing quote');
				}
			} else {
				const start = i;
				while (i < len) {
					const ch = text[i];
					if (ch === ',' || ch === '\n' || ch === '\r') break;
					if (ch === '"') throw new HevyError('broken', 'Unexpected quote in unquoted field');
					i++;
				}
				value = text.slice(start, i);
			}
			row.push(value);

			if (i < len && text[i] === ',') {
				i++;
				continue;
			}
			break;
		}
		rows.push(row);

		if (i < len) {
			if (text[i] === '\r' && text[i + 1] === '\n') i += 2;
			else if (text[i] === '\n' || text[i] === '\r') i++;
		}
	}

	return rows;
}

interface ParsedRow {
	title: string;
	startRaw: string;
	endRaw: string;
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
	name: string;
	index: number;
	rowCount: number;
	hasNote: boolean;
	hasSuperset: boolean;
	sets: HevySet[];
}

interface WorkoutBucket {
	name: string;
	stamp: string;
	startedAt: number;
	finishedAt: number;
	hasDescription: boolean;
	exercises: Map<string, ExerciseBucket>;
	keptCount: number;
}

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Reads a Hevy workouts CSV export. Refuses the whole file on any bad row. */
export function parseHevy(text: string): HevyFile {
	const input = text.startsWith('\uFEFF') ? text.slice(1) : text;
	if (!input.trim()) throw new HevyError('not-hevy', 'Empty file');

	const rows = parseCsv(input);
	const header = rows[0];
	if (!header) throw new HevyError('not-hevy', 'Missing header row');

	const indexOf = (name: string) => header.indexOf(name);
	const titleCol = indexOf('title');
	const startCol = indexOf('start_time');
	const endCol = indexOf('end_time');
	const exerciseCol = indexOf('exercise_title');
	const setTypeCol = indexOf('set_type');
	const weightKgCol = indexOf('weight_kg');
	const weightLbsCol = indexOf('weight_lbs');
	const repsCol = indexOf('reps');
	const secondsCol = indexOf('duration_seconds');

	const weightCol = weightKgCol !== -1 ? weightKgCol : weightLbsCol;
	const weightInLbs = weightKgCol === -1;

	if (
		titleCol === -1 ||
		startCol === -1 ||
		endCol === -1 ||
		exerciseCol === -1 ||
		setTypeCol === -1 ||
		weightCol === -1 ||
		repsCol === -1 ||
		secondsCol === -1
	) {
		throw new HevyError('not-hevy', 'Missing required Hevy columns');
	}

	const descriptionCol = indexOf('description');
	const supersetCol = indexOf('superset_id');
	const notesCol = indexOf('exercise_notes');
	const distanceKmCol = indexOf('distance_km');
	const distanceMilesCol = indexOf('distance_miles');
	const distanceCol = distanceKmCol !== -1 ? distanceKmCol : distanceMilesCol;
	const rpeCol = indexOf('rpe');

	const colCount = header.length;
	const dateCache = new Map<string, { time: number; stamp: string }>();
	const getDate = (raw: string) => {
		let parsed = dateCache.get(raw);
		if (!parsed) {
			parsed = parseDate(raw);
			dateCache.set(raw, parsed);
		}
		return parsed;
	};

	const parsedRows: ParsedRow[] = [];
	const exercisesWithWeight = new Set<string>();

	for (let r = 1; r < rows.length; r++) {
		const row = rows[r];
		if (!row || row.length !== colCount) {
			throw new HevyError(
				'broken',
				`Row ${r + 1} has ${row?.length ?? 0} cells, expected ${colCount}`,
			);
		}

		const exerciseTitle = row[exerciseCol] ?? '';
		if (!exerciseTitle.trim()) {
			throw new HevyError('broken', `Row ${r + 1} has an empty exercise title`);
		}

		const startRaw = row[startCol] ?? '';
		const endRaw = row[endCol] ?? '';
		const start = getDate(startRaw);
		const end = getDate(endRaw);

		const rawWeight = parseNumber(row[weightCol] ?? '');
		const weightKg =
			rawWeight === null
				? null
				: Math.round((weightInLbs ? rawWeight * LB_TO_KG : rawWeight) * 100) / 100;

		const reps = parseNumber(row[repsCol] ?? '');
		if (reps !== null && !Number.isInteger(reps)) {
			throw new HevyError('broken', `Row ${r + 1} has non-integer reps`);
		}

		const seconds = parseNumber(row[secondsCol] ?? '');
		const distance = distanceCol === -1 ? null : parseNumber(row[distanceCol] ?? '');
		const rpe = rpeCol === -1 ? null : parseNumber(row[rpeCol] ?? '');

		if (weightKg !== null) exercisesWithWeight.add(exerciseTitle);

		parsedRows.push({
			title: row[titleCol] ?? '',
			startRaw,
			endRaw,
			start,
			endTime: end.time,
			description: descriptionCol === -1 ? '' : (row[descriptionCol] ?? ''),
			exerciseTitle,
			supersetId: supersetCol === -1 ? '' : (row[supersetCol] ?? ''),
			exerciseNotes: notesCol === -1 ? '' : (row[notesCol] ?? ''),
			setType: (row[setTypeCol] ?? '').trim().toLowerCase(),
			weightKg,
			reps,
			seconds,
			distance,
			rpe,
		});
	}

	const left: HevyLeft = {
		warmups: 0,
		notes: 0,
		descriptions: 0,
		supersets: 0,
		efforts: 0,
		distances: 0,
		sets: 0,
	};

	const workoutBuckets = new Map<string, WorkoutBucket>();

	for (const item of parsedRows) {
		const workoutKey = `${item.title}\0${item.startRaw}\0${item.endRaw}`;
		let workout = workoutBuckets.get(workoutKey);
		if (!workout) {
			workout = {
				name: item.title,
				stamp: item.start.stamp,
				startedAt: item.start.time,
				finishedAt: Math.max(item.endTime, item.start.time + MIN_WORKOUT_MS),
				hasDescription: false,
				exercises: new Map(),
				keptCount: 0,
			};
			workoutBuckets.set(workoutKey, workout);
		}
		if (item.description.trim()) workout.hasDescription = true;

		let exercise = workout.exercises.get(item.exerciseTitle);
		if (!exercise) {
			exercise = {
				name: item.exerciseTitle,
				index: workout.exercises.size,
				rowCount: 0,
				hasNote: false,
				hasSuperset: false,
				sets: [],
			};
			workout.exercises.set(item.exerciseTitle, exercise);
		}
		if (item.exerciseNotes.trim()) exercise.hasNote = true;
		if (item.supersetId.trim()) exercise.hasSuperset = true;

		const key = `${exercise.index}-${exercise.rowCount++}`;

		if (item.setType === 'warmup') {
			left.warmups++;
			continue;
		}

		let set: HevySet | undefined;
		if (item.reps !== null && item.reps >= 1) {
			if (item.weightKg !== null || exercisesWithWeight.has(item.exerciseTitle)) {
				set = {
					key,
					name: item.exerciseTitle,
					kind: 'weight',
					weight: item.weightKg ?? 0,
					reps: item.reps,
					seconds: null,
				};
			} else {
				set = {
					key,
					name: item.exerciseTitle,
					kind: 'reps',
					weight: null,
					reps: item.reps,
					seconds: null,
				};
			}
		} else if (item.seconds !== null && item.seconds > 0) {
			set = {
				key,
				name: item.exerciseTitle,
				kind: 'time',
				weight: null,
				reps: null,
				seconds: item.seconds,
			};
		} else {
			left.sets++;
			continue;
		}

		if (item.rpe !== null && item.rpe > 0) left.efforts++;
		if (item.distance !== null && item.distance > 0) left.distances++;
		exercise.sets.push(set);
		workout.keptCount++;
	}

	const stampCounts = new Map<string, number>();
	const workouts: HevyWorkout[] = [];
	const exerciseStats = new Map<
		string,
		{ name: string; sets: number; hasWeight: boolean; hasReps: boolean }
	>();

	for (const bucket of workoutBuckets.values()) {
		if (bucket.hasDescription) left.descriptions++;
		for (const exercise of bucket.exercises.values()) {
			if (exercise.hasNote) left.notes++;
			if (exercise.hasSuperset) left.supersets++;
		}
		if (bucket.keptCount === 0) continue;

		const seen = (stampCounts.get(bucket.stamp) ?? 0) + 1;
		stampCounts.set(bucket.stamp, seen);
		const id = seen === 1 ? `hevy-${bucket.stamp}` : `hevy-${bucket.stamp}-${seen}`;

		const sets: HevySet[] = [];
		for (const exercise of bucket.exercises.values()) {
			for (const set of exercise.sets) {
				sets.push(set);
				let stats = exerciseStats.get(set.name);
				if (!stats) {
					stats = { name: set.name, sets: 0, hasWeight: false, hasReps: false };
					exerciseStats.set(set.name, stats);
				}
				stats.sets++;
				if (set.kind === 'weight') stats.hasWeight = true;
				else if (set.kind === 'reps') stats.hasReps = true;
			}
		}

		workouts.push({
			id,
			name: bucket.name,
			startedAt: bucket.startedAt,
			finishedAt: bucket.finishedAt,
			sets,
		});
	}

	if (workouts.length === 0) throw new HevyError('empty', 'No workouts to import');

	workouts.sort((a, b) => a.startedAt - b.startedAt || byCodeUnit(a.id, b.id));

	const exercises: HevyExercise[] = [...exerciseStats.values()]
		.map((stats) => ({
			name: stats.name,
			kind: (stats.hasWeight ? 'weight' : stats.hasReps ? 'reps' : 'time') as Kind,
			sets: stats.sets,
		}))
		.sort((a, b) => b.sets - a.sets || byCodeUnit(a.name, b.name));

	return { workouts, exercises, left };
}
