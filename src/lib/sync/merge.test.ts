import { expect, test } from 'vitest';
import { changeByAgent, routineByAgent } from './agent-change';
import { merge } from './merge';
import type { SharedRoutine, SyncDocument } from './protocol';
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

const doc = (data: SharedRoutine): SyncDocument => ({ kind: 'routines', data });
const person = (name: string, updatedAt: number) =>
	routineDocument('r', { name, updatedAt, orderedAt: 1 }).data;
const byAgent = (before: SharedRoutine, name: string, now: number) =>
	changeByAgent(before, { agent: 'Claude', name, exercises: [] }, now);
/** What a phone with the app from before undo sends back. */
const dropped = ({ agent: _, ...rest }: SharedRoutine): SharedRoutine => rest;

/** Merged in every order, which must not matter. */
function mergeAll(first: SyncDocument, ...rest: SyncDocument[]): SyncDocument {
	const orders = (left: SyncDocument[]): SyncDocument[][] =>
		left.length < 2
			? [left]
			: left.flatMap((one) =>
					orders(left.filter((other) => other !== one)).map((more) => [one, ...more]),
				);
	const all = orders(rest).flatMap((order) => [
		order.reduce(merge, first),
		merge(order.reduce(merge), first),
	]);
	for (const one of all) expect(one).toEqual(all[0]);
	return all[0] ?? first;
}

test('the person’s edit from before the agent’s change is what an undo gives back', () => {
	const first = byAgent(person('Push A', 1000), 'Agent 1', 2000);
	const last = byAgent(byAgent(first, 'Agent 2', 3000), 'Agent 3', 4000);
	expect(last.agent?.mine).toMatchObject({ name: 'Push A', updatedAt: 1000 });
	const merged = mergeAll(doc(last), doc(person('With no signal', 2500)), doc(first));
	expect(merged.data).toMatchObject({
		name: 'Agent 3',
		updatedAt: 4000,
		agent: { name: 'Claude', times: [3000, 4000], mine: { name: 'With no signal' } },
	});
});

test('the person’s edit from after the agent’s change is their version, with nothing to undo', () => {
	const agents = byAgent(person('Push A', 1000), 'Agent', 2000);
	const merged = mergeAll(doc(agents), doc(person('Mine', 2001)), doc(person('Push A', 1000)));
	expect(merged).toEqual(doc(person('Mine', 2001)));
});

test('a copy from an older app is not taken for an edit of the person', () => {
	const first = byAgent(person('Push A', 1000), 'Agent 1', 2000);
	const last = byAgent(first, 'Agent 2', 3000);
	const moved = { ...dropped(first), order: 4, orderedAt: 5000 };
	const merged = mergeAll(doc(last), doc(moved), doc(dropped(last)));
	expect(merged.data).toEqual({ ...last, order: 4, orderedAt: 5000 });
	// An edit made there is the person's all the same.
	const edited = { ...dropped(first), name: 'Mine', updatedAt: 2500 };
	expect(mergeAll(doc(last), doc(edited)).data).toMatchObject({
		name: 'Agent 2',
		agent: { mine: { name: 'Mine' } },
	});
});

test('an older app that gets its own copy back keeps it, so nothing changes on its screen', () => {
	// How that app compared two routines of the same time: the larger JSON text with sorted keys.
	const sorted = ({ order: _, orderedAt: __, ...rest }: SharedRoutine) =>
		JSON.stringify(Object.fromEntries(Object.entries(rest).sort(([a], [b]) => (a < b ? -1 : 1))));
	const agents = byAgent(person('Push A', 1000), 'Agent', 2000);
	expect(sorted(dropped(agents)) > sorted(agents)).toBe(true);
});

test('a routine the agent made has nothing of the person to go back to', () => {
	const edit = { agent: 'Claude', name: 'New', exercises: [] };
	const made = routineByAgent({ id: 'r', order: 2 }, edit, 2000);
	const changed = byAgent(made, 'Newer', 1500);
	expect(changed).toMatchObject({ updatedAt: 3000, agent: { mine: { deleted: true } } });
	expect(mergeAll(doc(changed), doc(made)).data).toEqual(changed);
});

test('an edit from a phone whose clock is behind is not taken for a copy of the agent’s change', () => {
	// Saved with a clock 5 minutes ahead. Both changes come after it, and neither saw the other.
	const before = person('Push A', 300_000);
	const agents = byAgent(before, 'Agent', 1000);
	const merged = mergeAll(doc(agents), doc(person('With no signal', 300_001)), doc(before));
	expect(merged.data).toMatchObject({ name: 'Agent', agent: { mine: { name: 'With no signal' } } });
});

const undo = (data: SharedRoutine, updatedAt: number): SharedRoutine => {
	if (!data.agent) throw new Error('Nothing to undo');
	const { mine, times } = data.agent;
	const agent = { ...data.agent, times: [...times, updatedAt], undone: true as const };
	return { ...data, ...mine, updatedAt, agent };
};

test('an edit that arrives after an undo wins over the version the undo gave back', () => {
	const first = byAgent(person('Push A', 1000), 'Agent 1', 3000);
	const undone = undo(first, 5000);
	expect(mergeAll(doc(undone), doc(first), doc(person('Push A', 1000))).data).toEqual(undone);
	const late = person('With no signal', 2000);
	const merged = mergeAll(doc(undone), doc(late), doc(first));
	expect(merged.data).toMatchObject({ name: 'With no signal', updatedAt: 5000 });
	// An older app has a copy only of what the server sent, so the server always has the real one.
	expect(merge(merged, doc(dropped(undone)))).toEqual(merged);
	// The agent can change it again, and that can be undone too.
	const again = byAgent(undone, 'Agent 2', 7000);
	expect(merge(mergeAll(doc(again), doc(late)), doc(dropped(first))).data).toMatchObject({
		name: 'Agent 2',
		agent: { mine: { name: 'With no signal' } },
	});
	expect(again.agent?.undone).toBeUndefined();
	expect(mergeAll(doc(undone), doc(first), doc(person('Mine', 5001))).data).toEqual(
		person('Mine', 5001),
	);
});
