/** Made-up files in the shape of Hevy's workouts export. Never paste anyone's real one here. */

const COLUMNS = [
	'title',
	'start_time',
	'end_time',
	'description',
	'exercise_title',
	'superset_id',
	'exercise_notes',
	'set_index',
	'set_type',
	'weight_kg',
	'reps',
	'distance_km',
	'duration_seconds',
	'rpe',
] as const;

export type Row = Record<(typeof COLUMNS)[number], string>;

/** Hevy leaves these without quotes. */
const BARE = new Set<string>([
	'superset_id',
	'set_index',
	'weight_kg',
	'reps',
	'distance_km',
	'duration_seconds',
	'rpe',
]);

export const row = (more: Partial<Row> = {}): Row => ({
	title: 'Push day',
	start_time: '9 Mar 2026, 08:05',
	end_time: '9 Mar 2026, 09:10',
	description: '',
	exercise_title: 'Bench Press (Barbell)',
	superset_id: '',
	exercise_notes: '',
	set_index: '0',
	set_type: 'normal',
	weight_kg: '80',
	reps: '8',
	distance_km: '',
	duration_seconds: '',
	rpe: '',
	...more,
});

export function hevyFile(rows: readonly Row[]): string {
	const quote = (text: string) => `"${text.replaceAll('"', '""')}"`;
	return [
		COLUMNS.map(quote).join(','),
		...rows.map((cells) =>
			COLUMNS.map((name) => (BARE.has(name) ? cells[name] : quote(cells[name]))).join(','),
		),
	].join('\n');
}
