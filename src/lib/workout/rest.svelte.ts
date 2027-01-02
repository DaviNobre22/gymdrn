import { readSetting, readStored, removeSetting, writeSetting } from '#lib/storage.ts';

export const REST_KEY = 'rest';
export const LENGTH_KEY = 'restLength';
export const LENGTHS = [60, 90, 120, 180, 240] as const;

const DEFAULT_LENGTH = 120;
const MAX_SECONDS = 3600;
/** Later than this, as when the phone slept, an alert would only be wrong. */
const LATE_MS = 2000;

interface RestState {
	workoutId: string;
	setId: string;
	/** 0 means skipped or finished without an end time left to run. */
	endsAt: number;
	total: number;
}

function parseLength(raw: string | null): number {
	const value = raw ? Number(raw) : Number.NaN;
	return (LENGTHS as readonly number[]).includes(value) ? value : DEFAULT_LENGTH;
}

function parseRest(raw: string | null): RestState | null {
	if (!raw) return null;
	try {
		const value: unknown = JSON.parse(raw);
		if (!value || typeof value !== 'object') return null;
		const { workoutId, setId, endsAt, total } = value as Record<string, unknown>;
		if (
			typeof workoutId !== 'string' ||
			typeof setId !== 'string' ||
			typeof endsAt !== 'number' ||
			!Number.isFinite(endsAt) ||
			typeof total !== 'number' ||
			!Number.isFinite(total) ||
			total <= 0
		) {
			return null;
		}
		return { workoutId, setId, endsAt, total };
	} catch {
		return null;
	}
}

function isVisible(): boolean {
	return typeof document !== 'undefined' && document.visibilityState === 'visible';
}

function remainingMs(current: RestState | null): number {
	if (!current || current.endsAt <= 0) return 0;
	return Math.max(0, current.endsAt - Date.now());
}

function leftSeconds(current: RestState | null): number {
	const ms = remainingMs(current);
	if (ms <= 0 || !current) return 0;
	return Math.min(Math.ceil(ms / 1000), Math.ceil(current.total / 1000));
}

let state = $state.raw<RestState | null>(parseRest(readSetting(REST_KEY)));
let length = $state(parseLength(readSetting(LENGTH_KEY)));
let over = $state(false);
let tick = $state(0);

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

function clearTimer(): void {
	if (timer !== null) {
		clearTimeout(timer);
		timer = null;
	}
}

function schedule(): void {
	clearTimer();
	if (listeners.size === 0 || !isVisible()) return;
	const ms = remainingMs(state);
	if (ms <= 0) return;
	// Wait until the next whole second so the countdown changes right on the boundary.
	const delay = ms % 1000 || 1000;
	timer = setTimeout(() => {
		timer = null;
		tick++;
		if (remainingMs(state) <= 0) {
			if (isVisible() && state && Date.now() - state.endsAt < LATE_MS) {
				over = true;
				for (const fn of listeners) fn();
			}
			return;
		}
		schedule();
	}, delay);
}

function setState(next: RestState): void {
	state = next;
	tick++;
	writeSetting(REST_KEY, JSON.stringify(next));
	schedule();
}

function onVisibility(): void {
	if (!isVisible()) {
		clearTimer();
		return;
	}
	const raw = readStored(REST_KEY);
	if (raw !== undefined) state = parseRest(raw);
	const rawLength = readStored(LENGTH_KEY);
	if (rawLength !== undefined) length = parseLength(rawLength);
	if (!state || remainingMs(state) > 0) over = false;
	tick++;
	schedule();
}

export const rest = {
	get active(): boolean {
		void tick;
		return remainingMs(state) > 0;
	},
	get left(): number {
		void tick;
		return leftSeconds(state);
	},
	get fraction(): number {
		void tick;
		if (!state) return 0;
		const totalSeconds = state.total / 1000;
		return totalSeconds > 0 ? Math.min(1, leftSeconds(state) / totalSeconds) : 0;
	},
	get over(): boolean {
		return over;
	},
	get canRestart(): boolean {
		void tick;
		return state !== null && remainingMs(state) <= 0;
	},
	/** 0 when there is no rest left to run. */
	get endsAt(): number {
		return state?.endsAt ?? 0;
	},
	get workoutId(): string | null {
		return state?.workoutId ?? null;
	},
	get length(): number {
		return length;
	},
	set length(seconds: number) {
		if (!(LENGTHS as readonly number[]).includes(seconds)) return;
		length = seconds;
		writeSetting(LENGTH_KEY, String(seconds));
	},

	start(workoutId: string, setId: string, from: number): void {
		const total = length * 1000;
		over = false;
		setState({ workoutId, setId, endsAt: from + total, total });
	},

	add(seconds: number): void {
		if (!state || remainingMs(state) <= 0) return;
		const now = Date.now();
		const nextEndsAt = Math.min(now + MAX_SECONDS * 1000, state.endsAt + seconds * 1000);
		const nextLeft = nextEndsAt - now;
		if (nextLeft <= 0) {
			rest.skip();
			return;
		}
		setState({ ...state, endsAt: nextEndsAt, total: Math.max(state.total, nextLeft) });
	},

	skip(): void {
		if (!state) return;
		over = false;
		setState({ ...state, endsAt: 0 });
	},

	restart(): void {
		if (!state) return;
		const total = length * 1000;
		over = false;
		setState({
			workoutId: state.workoutId,
			setId: state.setId,
			endsAt: Date.now() + total,
			total,
		});
	},

	unmark(setId: string): void {
		if (state?.setId === setId) rest.clear();
	},

	clear(): void {
		clearTimer();
		over = false;
		state = null;
		tick++;
		removeSetting(REST_KEY);
	},

	dismiss(): void {
		over = false;
	},

	watch(onEnd: () => void): () => void {
		if (listeners.size === 0 && typeof document !== 'undefined') {
			document.addEventListener('visibilitychange', onVisibility);
		}
		listeners.add(onEnd);
		schedule();
		return () => {
			listeners.delete(onEnd);
			if (listeners.size === 0) {
				clearTimer();
				if (typeof document !== 'undefined') {
					document.removeEventListener('visibilitychange', onVisibility);
				}
			}
		};
	},
};
