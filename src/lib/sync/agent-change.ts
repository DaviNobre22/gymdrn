import { AGENT_STEP_MS, type RoutineExercise } from '../db/types';
import { versionOf } from './merge';
import type { SharedRoutine } from './protocol';

export interface AgentEdit {
	agent: string;
	name: string;
	exercises: RoutineExercise[];
}

/** What an undo of a routine the agent made goes back to: nothing. */
const NEVER = { name: '', exercises: [], updatedAt: 0, deleted: true };

/**
 * The routine after an agent's change, with the person's own last version kept in it. The time is
 * later than what it replaces even when the phone's clock was ahead.
 */
export function changeByAgent(before: SharedRoutine, edit: AgentEdit, now: number): SharedRoutine {
	const updatedAt = Math.max(now, before.updatedAt + AGENT_STEP_MS);
	return {
		...before,
		name: edit.name,
		exercises: edit.exercises,
		updatedAt,
		deleted: false,
		agent: {
			name: edit.agent,
			times: [...(before.agent?.times ?? []), updatedAt],
			mine: before.agent?.mine ?? versionOf(before),
		},
	};
}

/** As the phone sends it once the person takes the change back, with their version in it twice. */
export function afterUndo(routine: SharedRoutine): SharedRoutine {
	const { agent } = routine;
	if (!agent) return routine;
	const updatedAt = routine.updatedAt + AGENT_STEP_MS;
	const times = [...agent.times, updatedAt];
	return { ...routine, ...agent.mine, updatedAt, agent: { ...agent, times, undone: true } };
}

/** A routine an agent made. Undoing it removes it. */
export function routineByAgent(
	place: Pick<SharedRoutine, 'id' | 'order'>,
	edit: AgentEdit,
	now: number,
): SharedRoutine {
	return {
		...place,
		orderedAt: now,
		name: edit.name,
		exercises: edit.exercises,
		updatedAt: now,
		deleted: false,
		agent: { name: edit.agent, times: [now], mine: NEVER },
	};
}
