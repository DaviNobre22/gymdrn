import type { Routine, Workout } from '#lib/db/types.ts';
import { formatDate } from '#lib/history/format.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { lastDone, setCount } from './routines.ts';

/** The line under the name of a routine, in the language in use. */
export function factsLine(routine: Routine, finished: Workout[]): string {
	const { history, routines: r } = i18n.messages;
	const parts = [history.exercises(routine.exercises.length), r.sets(setCount(routine.exercises))];
	const doneAt = lastDone(routine, finished);
	if (doneAt !== null) parts.push(r.lastDone(formatDate(doneAt, i18n.language)));
	if (routine.agent && !routine.agent.undone) parts.unshift(r.byAgent(routine.agent));
	return parts.join(' · ');
}
