import { expect, test } from 'vitest';
import { merge } from './merge';
import type { SyncDocument } from './protocol';
import { routineDocument, sharedSet, workoutDocument } from './test/documents';

const sets = (document: SyncDocument) => {
	if (document.kind !== 'workouts') throw new Error('Not a workout');
	return document.data.sets;
};

test('two phones that add sets to the same workout keep all of them', () => {
	const a = workoutDocument('w', { sets: [sharedSet('1'), sharedSet('2')] });
	const b = workoutDocument('w', { sets: [sharedSet('1'), sharedSet('3')] });
	expect(sets(merge(a, b)).map(({ id }) => id)).toEqual(['1', '2', '3']);
});

test('the later change wins for each set and for the workout by itself', () => {
	const a = workoutDocument('w', {
		name: 'Renamed',
		updatedAt: 3000,
		sets: [sharedSet('1', { weight: 90, updatedAt: 5000 }), sharedSet('2', { updatedAt: 10 })],
	});
	const b = workoutDocument('w', {
		sets: [sharedSet('1', { updatedAt: 10 }), sharedSet('2', { reps: 5, updatedAt: 6000 })],
	});
	const merged = merge(a, b);
	expect(merged.data).toMatchObject({ name: 'Renamed', updatedAt: 3000 });
	expect(sets(merged)).toMatchObject([{ weight: 90 }, { weight: 80, reps: 5 }]);
});

test('a later correction brings back the whole deleted workout, not only the corrected set', () => {
	const deleted = workoutDocument('w', {
		deleted: true,
		updatedAt: 5000,
		sets: [sharedSet('1'), sharedSet('2')],
	});
	const corrected = workoutDocument('w', {
		updatedAt: 6000,
		sets: [sharedSet('1', { weight: 90, updatedAt: 6000 }), sharedSet('2')],
	});
	const merged = merge(deleted, corrected);
	expect(merged.data.deleted).toBe(false);
	expect(sets(merged)).toMatchObject([
		{ weight: 90, deleted: false },
		{ weight: 80, deleted: false },
	]);
});

test('a deletion made after seeing a change stays, also when the change arrives again late', () => {
	const live = workoutDocument('w');
	const deleted = workoutDocument('w', { deleted: true, updatedAt: 2001 });
	expect(merge(merge(live, deleted), live).data.deleted).toBe(true);
	const removedSet = workoutDocument('w', {
		updatedAt: 2001,
		sets: [sharedSet('w-1', { deleted: true, updatedAt: 1501 })],
	});
	expect(sets(merge(removedSet, live))).toMatchObject([{ deleted: true }]);
});

test('moving a routine later does not undo an earlier edit on another phone, nor the other way', () => {
	const edited = routineDocument('r', { name: 'Pull', updatedAt: 2000 });
	const moved = routineDocument('r', { order: 3, orderedAt: 3000 });
	const both = { name: 'Pull', updatedAt: 2000, order: 3, orderedAt: 3000 };
	expect(merge(edited, moved).data).toMatchObject(both);
	expect(merge(moved, edited).data).toMatchObject(both);
});

test('the later routine wins whole', () => {
	const [a, b] = [routineDocument('r'), routineDocument('r', { name: 'Pull', updatedAt: 1001 })];
	expect(merge(a, b)).toEqual(b);
	expect(merge(b, a)).toEqual(b);
});

test('leaves what it was given as it was', () => {
	const [a, b] = [workoutDocument('w', { sets: [sharedSet('2')] }), workoutDocument('w')];
	const before = structuredClone([a, b]);
	merge(a, b);
	expect([a, b]).toEqual(before);
});

// What makes repeated, late and reordered uploads harmless. The seed keeps a failure repeatable.
test('gives the same result in any order, any grouping and any number of times', () => {
	let state = 7;
	const random = (below: number) => {
		state = (state * 48271) % 2147483647;
		return state % below;
	};
	const workout = (): SyncDocument =>
		workoutDocument('w', {
			name: `name ${random(3)}`,
			updatedAt: random(4),
			namedAt: random(4),
			deleted: random(3) === 0,
			sets: ['1', '2', '3']
				.filter(() => random(3) > 0)
				.map((id) =>
					sharedSet(id, {
						weight: random(3),
						doneAt: random(3) || null,
						updatedAt: random(4),
						deleted: random(4) === 0,
					}),
				),
		});
	const routine = () =>
		routineDocument('r', {
			name: `name ${random(3)}`,
			updatedAt: random(3),
			deleted: random(3) === 0,
			order: random(3),
			orderedAt: random(3),
		});
	for (let run = 0; run < 3000; run++) {
		const make = run % 4 === 0 ? routine : workout;
		const [a, b, c] = [make(), make(), make()];
		const ab = merge(a, b);
		expect(merge(b, a)).toEqual(ab);
		expect(merge(ab, c)).toEqual(merge(a, merge(b, c)));
		expect(merge(ab, a)).toEqual(ab);
		expect(merge(ab, ab)).toEqual(ab);
	}
});
