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
	desiredDoneAt = $state<number | null>(null);
	/** As the phone has it. */
	confirmedDoneAt = $state<number | null>(null);
	weightText = $state('');
	repsText = $state('');
	minutesText = $state('');
	secondsText = $state('');
	error = $state<SetError>(null);
	/** What could not be saved is the done mark, not only the numbers. */
	markFailed = $state(false);
	/** Marked done by the person, and the phone does not have it yet. Undo is not a mark. */
	justMarked = false;
	removed = false;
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
		this.showWeight();
		this.showReps();
		this.showTime();
	}

	/** Done, or being marked: it is never left without its numbers. */
	get keepsNumbers(): boolean {
		return this.confirmedDoneAt !== null || this.desiredDoneAt !== null;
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

	/** Takes what was typed. True when there is something to save, which on a done set is never. */
	type(field: SetField, text: string): boolean {
		this[`${field}Text`] = text;
		// A done set waits until its numbers are left.
		if (this.keepsNumbers) return false;
		const typed = this.typed();
		const complete = Object.values(typed).every((value) => typeof value === 'number');
		if (this.error === 'fillFirst' && complete) this.error = null;
		return this.take(typed);
	}

	/**
	 * The fields of a done set were left: takes what can be read and shows the set's own numbers
	 * over the rest. True when a number changed.
	 */
	leave(): boolean {
		if (!this.keepsNumbers) return false;
		const typed = this.typed();
		// Half a time can't be read here, as an empty weight can't.
		const half = !this.minutesText.trim() || !this.secondsText.trim();
		if (this.kind === 'time' && half) typed.seconds = undefined;
		const changed = this.take({
			weight: typed.weight ?? this.weight,
			reps: typed.reps ?? this.reps,
			seconds: typed.seconds ?? this.seconds,
		});
		if (typeof typed.weight !== 'number') this.showWeight();
		if (typeof typed.reps !== 'number') this.showReps();
		if (typeof typed.seconds !== 'number') this.showTime();
		return changed;
	}

	/** Takes the numbers to mark it done, or names the field that has none to take. */
	// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: older than the rule, see #61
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
			this.showTime();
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

	/**
	 * The phone accepted the change `rev`, with the set done or not as `doneAt` says. True when
	 * that leaves something to save.
	 */
	saved(rev: number, doneAt: number | null): boolean {
		const unmarked = this.confirmedDoneAt !== null && doneAt === null;
		this.confirmedDoneAt = doneAt;
		this.savedRev = rev;
		if (doneAt !== null) this.markFailed = false;
		if (rev === this.rev && this.error === 'saveFailed' && !this.markFailed) this.error = null;
		// Typed while the mark was coming off: on a set not done it counts as typed.
		return unmarked && !this.keepsNumbers && this.take(this.typed());
	}

	/** A write failed with a change of this set still waiting. */
	notSaved(): void {
		if (this.editRev > this.savedRev || this.desiredDoneAt !== this.confirmedDoneAt) {
			this.error = 'saveFailed';
		}
		// A set that goes back to not done must have the numbers its fields show.
		if (this.confirmedDoneAt === null) this.leave();
		this.markFailed ||= this.desiredDoneAt !== null && this.confirmedDoneAt === null;
		this.justMarked = false;
		// A done mark that was never shown must not appear later by itself.
		this.desiredDoneAt = this.confirmedDoneAt;
	}

	private take(numbers: Partial<SetNumbers>): boolean {
		let changed = false;
		for (const [key, value] of Object.entries(numbers) as [keyof SetNumbers, number | null][]) {
			if (value === undefined || value === this[key]) continue;
			this[key] = value;
			changed = true;
		}
		return changed;
	}

	/** The numbers this kind of set has: `null` when empty, `undefined` when not valid. */
	private typed(): { weight?: number | null; reps?: number | null; seconds?: number | null } {
		if (this.kind === 'time') return { seconds: parseTime(this.minutesText, this.secondsText) };
		const reps = parseReps(this.repsText);
		if (this.kind === 'reps') return { reps };
		return { weight: parseWeight(this.weightText), reps };
	}

	private showWeight(): void {
		this.weightText = this.weight === null ? '' : formatWeight(this.weight, i18n.language);
	}

	private showReps(): void {
		this.repsText = this.reps === null ? '' : String(this.reps);
	}

	private showTime(): void {
		if (this.seconds === null) return;
		const parts = splitTime(this.seconds);
		this.minutesText = parts.minutes || '0';
		this.secondsText = parts.seconds;
	}
}
