import type { Unstamped, WorkoutSet } from '#lib/db/types.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { formatWeight, parseReps, parseTime, parseWeight, splitTime } from './values';

export type SetError = 'fillFirst' | 'saveFailed' | null;
export type SetField = 'weight' | 'reps' | 'minutes' | 'seconds';
export type SetNumbers = Pick<WorkoutSet, 'weight' | 'reps' | 'seconds'>;

export class SetState {
	readonly id: string;
	readonly workoutId: string;
	readonly exerciseId: string;
	readonly kind: WorkoutSet['kind'];
	order = $state(0);
	weight = $state<number | null>(null);
	reps = $state<number | null>(null);
	seconds = $state<number | null>(null);
	desiredDoneAt: number | null;
	/** As the phone has it. */
	confirmedDoneAt = $state<number | null>(null);
	weightText = $state('');
	repsText = $state('');
	minutesText = $state('');
	secondsText = $state('');
	error = $state<SetError>(null);
	removed = false;
	/** The field being edited, and the numbers the set had when it took the focus. */
	private held: { field: SetField; numbers: SetNumbers } | null = null;
	/** Counts the changes, `editRev` is the person's last one and `savedRev` the last on the phone. */
	rev = 0;
	editRev = 0;
	savedRev = 0;

	constructor(data: Unstamped<WorkoutSet>) {
		this.id = data.id;
		this.workoutId = data.workoutId;
		this.exerciseId = data.exerciseId;
		this.kind = data.kind;
		this.order = data.order;
		this.weight = data.weight;
		this.reps = data.reps;
		this.seconds = data.seconds;
		this.desiredDoneAt = data.doneAt;
		this.confirmedDoneAt = data.doneAt;
		if (this.weight !== null) this.weightText = formatWeight(this.weight, i18n.language);
		if (this.reps !== null) this.repsText = String(this.reps);
		if (this.seconds !== null) this.showTime(this.seconds);
	}

	toPlain(order = this.order, doneAt = this.desiredDoneAt): Unstamped<WorkoutSet> {
		return {
			id: this.id,
			workoutId: this.workoutId,
			exerciseId: this.exerciseId,
			order,
			kind: this.kind,
			weight: this.weight,
			reps: this.reps,
			seconds: this.seconds,
			doneAt,
		};
	}

	/** A field took the focus. */
	hold(field: SetField): void {
		// The same one again is the window coming back in the middle of the typing.
		if (this.held?.field === field) return;
		const { weight, reps, seconds } = this;
		this.held = { field, numbers: { weight, reps, seconds } };
	}

	/** A done mark settles the numbers, also with a field still focused. */
	holdAgain(): void {
		const field = this.held?.field;
		if (!field) return;
		this.held = null;
		this.hold(field);
	}

	/** The field was left, or its row is new on screen. */
	release(): void {
		this.held = null;
		this.restoreDraft();
	}

	/** Takes what was typed. True when there is something to save. */
	type(field: SetField, text: string): boolean {
		this[`${field}Text`] = text;
		const typed = this.typed();
		const complete = Object.values(typed).every((value) => typeof value === 'number');
		const done = this.confirmedDoneAt !== null || this.desiredDoneAt !== null;
		// A done set is never left without its numbers. While a field can't be read it has
		// the ones from before the typing, so that nothing typed on the way stays.
		const numbers = done && !complete ? this.held?.numbers : typed;
		if (!numbers) return false;

		let changed = done && complete;
		for (const [key, value] of Object.entries(numbers) as [keyof SetNumbers, number | null][]) {
			if (value === undefined || value === this[key]) continue;
			this[key] = value;
			changed = true;
		}
		if (this.error === 'fillFirst' && complete) this.error = null;
		return changed;
	}

	/** Takes the numbers to mark it done, or names the field that has none to take. */
	fill(fallback: SetNumbers): SetField | undefined {
		const typed = this.typed();
		if (this.kind === 'time') {
			if (typed.seconds === undefined) {
				const minutes = this.minutesText.trim();
				return minutes !== '' && !/^\d+$/.test(minutes) ? 'minutes' : 'seconds';
			}
			const seconds = typed.seconds ?? fallback.seconds;
			if (seconds === null) return 'minutes';
			this.seconds = seconds;
			this.showTime(seconds);
			return;
		}

		const hasWeight = this.kind === 'weight';
		if (hasWeight && typed.weight === undefined) return 'weight';
		if (typed.reps === undefined) return 'reps';
		const weight = typed.weight ?? fallback.weight;
		const reps = typed.reps ?? fallback.reps;
		if (hasWeight && weight === null) return 'weight';
		if (reps === null) return 'reps';
		if (hasWeight && weight !== null) {
			this.weight = weight;
			if (typed.weight === null) this.weightText = formatWeight(weight, i18n.language);
		}
		this.reps = reps;
		if (typed.reps === null) this.repsText = String(reps);
	}

	/** Puts the saved numbers back over what can't be read. */
	restoreDraft(): void {
		if (this.confirmedDoneAt === null && this.desiredDoneAt === null) return;
		const typed = this.typed();
		if (this.kind === 'time') {
			if (typeof typed.seconds !== 'number' && this.seconds !== null) this.showTime(this.seconds);
			return;
		}
		if (this.kind === 'weight' && typeof typed.weight !== 'number') {
			this.weightText = this.weight === null ? '' : formatWeight(this.weight, i18n.language);
		}
		if (typeof typed.reps !== 'number') {
			this.repsText = this.reps === null ? '' : String(this.reps);
		}
	}

	/** The phone accepted the change `rev`, with the set done or not as `doneAt` says. */
	saved(rev: number, doneAt: number | null): void {
		this.confirmedDoneAt = doneAt;
		this.savedRev = rev;
		if (rev === this.rev && this.error === 'saveFailed') this.error = null;
	}

	/** A write failed with a change of this set still waiting. */
	notSaved(): void {
		if (this.editRev > this.savedRev || this.desiredDoneAt !== this.confirmedDoneAt) {
			this.error = 'saveFailed';
		}
		// A done mark that was never shown must not appear later by itself.
		this.desiredDoneAt = this.confirmedDoneAt;
	}

	/** The numbers this kind of set has: `null` when empty, `undefined` when not valid. */
	private typed(): { weight?: number | null; reps?: number | null; seconds?: number | null } {
		if (this.kind === 'time') return { seconds: parseTime(this.minutesText, this.secondsText) };
		const reps = parseReps(this.repsText);
		if (this.kind === 'reps') return { reps };
		return { weight: parseWeight(this.weightText), reps };
	}

	private showTime(seconds: number): void {
		const parts = splitTime(seconds);
		this.minutesText = parts.minutes || '0';
		this.secondsText = parts.seconds;
	}
}
