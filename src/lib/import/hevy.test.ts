import { expect, test, vi } from 'vitest';
import { HevyError, parseHevy } from './hevy';
import { hevyFile, row } from './test/hevy-file';

const at = (y: number, m: number, d: number, h = 0, min = 0) =>
	new Date(y, m - 1, d, h, min).getTime();

function reason(text: string): string {
	try {
		parseHevy(text);
	} catch (error) {
		if (error instanceof HevyError) return error.reason;
		throw error;
	}
	return 'accepted';
}

test('reads a workout with its times, exercises and sets', () => {
	const file = parseHevy(
		hevyFile([
			row({ exercise_title: 'Bench Press (Barbell)', weight_kg: '82.5', reps: '8' }),
			row({ exercise_title: 'Bench Press (Barbell)', set_index: '1', weight_kg: '80', reps: '6' }),
			row({ exercise_title: 'Plank', weight_kg: '', reps: '', duration_seconds: '90' }),
			row({ exercise_title: 'Push Up', weight_kg: '', reps: '20' }),
		]),
	);

	expect(file.workouts).toEqual([
		{
			id: 'hevy-20260309-0805',
			name: 'Push day',
			startedAt: at(2026, 3, 9, 8, 5),
			finishedAt: at(2026, 3, 9, 9, 10),
			sets: [
				{
					name: 'Bench Press (Barbell)',
					kind: 'weight',
					weight: 82.5,
					reps: 8,
					seconds: null,
				},
				{
					name: 'Bench Press (Barbell)',
					kind: 'weight',
					weight: 80,
					reps: 6,
					seconds: null,
				},
				{ name: 'Plank', kind: 'time', weight: null, reps: null, seconds: 90 },
				{ name: 'Push Up', kind: 'reps', weight: null, reps: 20, seconds: null },
			],
		},
	]);
	expect(file.exercises).toEqual([
		{ name: 'Bench Press (Barbell)', kind: 'weight', sets: 2 },
		{ name: 'Plank', kind: 'time', sets: 1 },
		{ name: 'Push Up', kind: 'reps', sets: 1 },
	]);
});

test('lists workouts oldest first and exercises with the most sets first', () => {
	const file = parseHevy(
		hevyFile([
			row({ start_time: '2 Apr 2026, 07:00', end_time: '2 Apr 2026, 08:00', exercise_title: 'B' }),
			row({ start_time: '1 Apr 2026, 07:00', end_time: '1 Apr 2026, 08:00', exercise_title: 'A' }),
			row({ start_time: '1 Apr 2026, 07:00', end_time: '1 Apr 2026, 08:00', exercise_title: 'B' }),
		]),
	);
	expect(file.workouts.map((workout) => workout.id)).toEqual([
		'hevy-20260401-0700',
		'hevy-20260402-0700',
	]);
	expect(file.exercises.map(({ name, sets }) => [name, sets])).toEqual([
		['B', 2],
		['A', 1],
	]);
});

test('reads quotes, commas, line breaks, both line endings and a byte order mark', () => {
	const text = hevyFile([
		row({ title: 'Legs, "heavy"', exercise_notes: 'seat 6,\nfeet high' }),
		row({ title: 'Legs, "heavy"', set_index: '1' }),
	]);
	for (const version of [text, text.replaceAll('\n', '\r\n'), `\uFEFF${text}`, `${text}\n`]) {
		const file = parseHevy(version);
		expect(file.workouts.map(({ name, sets }) => [name, sets.length])).toEqual([
			['Legs, "heavy"', 2],
		]);
	}
});

test('finds the columns by name, in any order', () => {
	const file = parseHevy(
		[
			'"reps","weight_kg","set_type","set_index","exercise_title","end_time","start_time","title","duration_seconds"',
			'5,100,"normal",0,"Squat (Barbell)","9 Mar 2026, 09:10","9 Mar 2026, 08:05","Legs",',
		].join('\n'),
	);
	expect(file.workouts[0]?.sets[0]).toMatchObject({ weight: 100, reps: 5 });
});

test('reads month names in Portuguese too', () => {
	const months = [
		'jan',
		'fev',
		'mar',
		'abr',
		'mai',
		'jun',
		'jul',
		'ago',
		'set',
		'out',
		'nov',
		'dez',
	];
	for (const [i, month] of months.entries()) {
		for (const text of [`4 ${month} 2026, 18:05`, `4 de ${month}. de 2026, 18:05`]) {
			const file = parseHevy(hevyFile([row({ start_time: text, end_time: text })]));
			expect(file.workouts[0]?.startedAt, text).toBe(at(2026, i + 1, 4, 18, 5));
		}
	}
});

test('reads September however it is shortened', () => {
	for (const month of ['Sep', 'Sept']) {
		const file = parseHevy(hevyFile([row({ start_time: `4 ${month} 2026, 00:30` })]));
		expect(file.workouts[0]?.id).toBe('hevy-20260904-0030');
	}
});

test('turns pounds into kilos with at most 2 decimals', () => {
	const file = parseHevy(hevyFile([row({ weight_kg: '225' })]).replace('weight_kg', 'weight_lbs'));
	expect(file.workouts[0]?.sets[0]?.weight).toBe(102.06);
});

test('a set without weight counts as 0 kg when the exercise is done with weight', () => {
	const file = parseHevy(
		hevyFile([
			row({ exercise_title: 'Pull Up (Weighted)', weight_kg: '10', reps: '5' }),
			row({ exercise_title: 'Pull Up (Weighted)', set_index: '1', weight_kg: '', reps: '8' }),
		]),
	);
	expect(file.workouts[0]?.sets.map(({ kind, weight }) => [kind, weight])).toEqual([
		['weight', 10],
		['weight', 0],
	]);
	expect(file.exercises).toEqual([{ name: 'Pull Up (Weighted)', kind: 'weight', sets: 2 }]);
});

test('leaves warm-ups out, keeps the other types, and says so', () => {
	const file = parseHevy(
		hevyFile([
			row({ set_type: 'warmup', reps: '15' }),
			row({ set_index: '1', set_type: 'normal', reps: '8' }),
			row({ set_index: '2', set_type: 'failure', reps: '7' }),
			row({ set_index: '3', set_type: 'dropset', reps: '6' }),
		]),
	);
	expect(file.workouts[0]?.sets.map(({ reps }) => reps)).toEqual([8, 7, 6]);
	expect(file.left.warmups).toBe(1);
});

test('counts everything that stays in Hevy', () => {
	const run = { start_time: '10 Mar 2026, 08:00', end_time: '10 Mar 2026, 09:00' };
	const file = parseHevy(
		hevyFile([
			// One note on two sets of the same exercise is one note.
			row({ exercise_notes: 'seat 6', description: 'Slept badly', superset_id: '0', rpe: '9' }),
			row({
				exercise_notes: 'seat 6',
				description: 'Slept badly',
				superset_id: '0',
				set_index: '1',
			}),
			row({
				...run,
				exercise_title: 'Running',
				weight_kg: '',
				reps: '',
				distance_km: '3',
				duration_seconds: '1800',
			}),
			row({ ...run, exercise_title: 'Sled', weight_kg: '', reps: '', distance_km: '1' }),
			row({ ...run, exercise_title: 'Squat', reps: '0' }),
		]),
	);
	expect(file.left).toEqual({
		warmups: 0,
		notes: 1,
		descriptions: 1,
		supersets: 1,
		efforts: 1,
		distances: 1,
		// The sled has only a distance and the squat has no reps.
		sets: 2,
		weights: 0,
		times: 0,
	});
	expect(file.workouts[1]?.sets).toEqual([
		{ name: 'Running', kind: 'time', weight: null, reps: null, seconds: 1800 },
	]);
	expect(file.exercises.map((exercise) => exercise.name)).not.toContain('Sled');
});

test('leaves out a workout with nothing to keep', () => {
	const file = parseHevy(
		hevyFile([
			row({ set_type: 'warmup' }),
			row({ start_time: '10 Mar 2026, 08:00', end_time: '10 Mar 2026, 09:00' }),
		]),
	);
	expect(file.workouts.map((workout) => workout.id)).toEqual(['hevy-20260310-0800']);
});

test('puts an exercise done twice in a workout together', () => {
	const file = parseHevy(
		hevyFile([
			row({ exercise_title: 'Curl', reps: '10' }),
			row({ exercise_title: 'Row', reps: '9' }),
			row({ exercise_title: 'Curl', reps: '8' }),
		]),
	);
	const sets = file.workouts[0]?.sets ?? [];
	expect(sets.filter((set) => set.name === 'Curl').map((set) => set.reps)).toEqual([10, 8]);
	expect(sets).toHaveLength(3);
});

test('counts a weight or a time that a set has no room for', () => {
	const file = parseHevy(
		hevyFile([
			row({ exercise_title: 'Plank', weight_kg: '20', reps: '', duration_seconds: '60' }),
			row({ exercise_title: 'Plank', weight_kg: '0', reps: '', duration_seconds: '60' }),
			row({ exercise_title: 'Squat', weight_kg: '100', reps: '5', duration_seconds: '30' }),
		]),
	);
	expect(file.left).toMatchObject({ weights: 1, times: 1, sets: 0 });
});

// Nobody starts two workouts at once, and the id must not depend on their order in the file.
test('puts workouts that started in the same minute together', () => {
	const a = row({ title: 'A', exercise_title: 'Squat' });
	const b = row({ title: 'B', exercise_title: 'Curl', end_time: '9 Mar 2026, 10:00' });
	for (const rows of [
		[a, b],
		[b, a],
	]) {
		const file = parseHevy(hevyFile(rows));
		expect(file.workouts).toHaveLength(1);
		expect(file.workouts[0]).toMatchObject({
			id: 'hevy-20260309-0805',
			finishedAt: at(2026, 3, 9, 10, 0),
		});
		expect(file.workouts[0]?.name.split(' + ').sort()).toEqual(['A', 'B']);
		expect(file.workouts[0]?.sets).toHaveLength(2);
	}
});

test('accepts a time that a clock change skipped', () => {
	vi.stubEnv('TZ', 'America/New_York');
	try {
		// Only proves something if the time really doesn't exist here.
		expect(new Date(2026, 2, 8, 2, 30).getHours()).toBe(3);
		const file = parseHevy(
			hevyFile([row({ start_time: '8 Mar 2026, 02:30', end_time: '8 Mar 2026, 04:00' })]),
		);
		expect(file.workouts[0]?.id).toBe('hevy-20260308-0230');
	} finally {
		vi.unstubAllEnvs();
	}
});

test('joins only titles that say something', () => {
	const file = parseHevy(hevyFile([row({ title: '' }), row({ title: 'A' }), row({ title: 'A' })]));
	expect(file.workouts[0]?.name).toBe('A');
	expect(parseHevy(hevyFile([row({ title: '' })])).workouts[0]?.name).toBe('');
});

test('does not mind empty lines at the end, only in the middle', () => {
	const text = hevyFile([row(), row()]);
	for (const end of ['\n\n', '\r\n\r\n', '\n \n']) {
		expect(parseHevy(text + end).workouts[0]?.sets).toHaveLength(2);
	}
	expect(reason(text.replace(/\n(?=[^\n]*$)/, '\n\n'))).toBe('broken');
});

test('refuses two columns for the same thing, because one would be lost', () => {
	const both = (other: string) => {
		const [header, ...rows] = hevyFile([row()]).split('\n');
		return reason([`${header},"${other}"`, ...rows.map((line) => `${line},5`)].join('\n'));
	};
	expect(both('weight_lbs')).toBe('broken');
	expect(both('distance_miles')).toBe('broken');
	expect(both('reps')).toBe('broken');
	expect(both('something_new')).toBe('accepted');
});

test('a workout always ends after it starts', () => {
	const file = parseHevy(
		hevyFile([row({ start_time: '9 Mar 2026, 08:05', end_time: '9 Mar 2026, 08:05' })]),
	);
	const workout = file.workouts[0];
	expect(workout?.finishedAt).toBeGreaterThan(workout?.startedAt ?? Number.NaN);
});

test('refuses a file that is not a Hevy workouts export', () => {
	expect(reason('')).toBe('not-hevy');
	expect(reason('hello')).toBe('not-hevy');
	expect(reason('{"a":1}')).toBe('not-hevy');
	expect(reason('just "some" text\n"')).toBe('not-hevy');
	expect(reason('"date","weight_kg","fat_percent"\n"9 Mar 2026",80,15')).toBe('not-hevy');
});

test('refuses an export with no workouts', () => {
	expect(reason(hevyFile([]))).toBe('empty');
	expect(reason(hevyFile([row({ set_type: 'warmup' })]))).toBe('empty');
});

test('refuses the whole file when a row cannot be trusted', () => {
	const good = row();
	const cut = hevyFile([good, good]).slice(0, -20);
	expect(reason(cut)).toBe('broken');
	expect(reason(hevyFile([good, row({ weight_kg: 'heavy' })]))).toBe('broken');
	expect(reason(hevyFile([good, row({ weight_kg: '-5' })]))).toBe('broken');
	expect(reason(hevyFile([good, row({ reps: '1e400' })]))).toBe('broken');
	expect(reason(hevyFile([good, row({ weight_kg: '1e307' })]))).toBe('broken');
	expect(reason(hevyFile([good, row({ weight_kg: '0x10' })]))).toBe('broken');
	expect(reason(hevyFile([good, row({ reps: '7.5' })]))).toBe('broken');
	expect(reason(hevyFile([good, row({ exercise_title: 'x'.repeat(1001) })]))).toBe('broken');
	expect(reason(hevyFile([good, row({ reps: '10000000' })]))).toBe('broken');
	expect(reason(hevyFile([good, row({ title: 'x'.repeat(1001) })]))).toBe('broken');
	expect(reason(hevyFile([good, row({ exercise_title: '' })]))).toBe('broken');
	expect(reason(`${hevyFile([good])}\n"never closed`)).toBe('broken');
});

test('refuses dates it does not understand instead of guessing', () => {
	for (const start of [
		'03/09/2026 08:05',
		'31 Feb 2026, 08:05',
		'9 Foo 2026, 08:05',
		'9 Mar 2026, 25:05',
		'1 Jan 1970, 00:00',
		'',
	]) {
		expect(reason(hevyFile([row({ start_time: start })])), start).toBe('date');
	}
});

test('refuses quotes and cells in the wrong place', () => {
	const good = hevyFile([row()]);
	expect(reason(`${good}\n"Push day"x${',"a"'.repeat(13)}`)).toBe('broken');
	expect(reason(`${good}\nPush "day"${',"a"'.repeat(13)}`)).toBe('broken');
	expect(reason(`${good}\n"one cell"`)).toBe('broken');
	expect(reason(`${good},"one more"`)).toBe('broken');
	// Cut inside the last cell, so no cell is missing.
	const [header = '', line = ''] = good.split('\n');
	expect(reason(`${header},"more"\n${line},"whole"`)).toBe('accepted');
	expect(reason(`${header},"more"\n${line},"cut`)).toBe('broken');
});

test('refuses a number it does not understand in any column', () => {
	for (const column of ['weight_kg', 'reps', 'duration_seconds', 'distance_km', 'rpe'] as const) {
		expect(reason(hevyFile([row(), row({ [column]: '1,5x' })])), column).toBe('broken');
		expect(reason(hevyFile([row(), row({ [column]: '-1' })])), column).toBe('broken');
	}
});

test('refuses a file without one of the columns it needs, and accepts one without the others', () => {
	const without = (column: string) => reason(hevyFile([row()]).replace(`"${column}"`, '"other"'));
	for (const column of [
		'title',
		'start_time',
		'end_time',
		'exercise_title',
		'set_type',
		'weight_kg',
		'reps',
		'duration_seconds',
	]) {
		expect(without(column), column).toBe('not-hevy');
	}
	for (const column of [
		'description',
		'superset_id',
		'exercise_notes',
		'set_index',
		'distance_km',
		'rpe',
	]) {
		expect(without(column), column).toBe('accepted');
	}
});

test('refuses an end it does not understand too', () => {
	for (const end of ['9 Mar 2026, 09:60', '32 Mar 2026, 09:10', '']) {
		expect(reason(hevyFile([row({ end_time: end })])), end).toBe('date');
	}
});
