export type EnterKind = 'in' | 'out' | 'fade';

export type EnterChange = {
	from: string;
	to: string;
	type: string;
	delta?: number | undefined;
	fromBack?: string | undefined;
	toBack?: string | undefined;
};

type Change = Pick<EnterChange, 'from' | 'to' | 'type' | 'delta'>;
type Pending = Change & { fromBack: string | undefined };
type Back = () => string | undefined;

type Running = {
	keyframes: Keyframe[];
	options: KeyframeAnimationOptions;
	first: Animation | undefined;
};

const TABS = new Set(['/', '/exercises', '/history', '/settings']);
const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';
const SLIDE_PX = 16;

let currentBack: Back | undefined;
let pending: Pending | null = null;
let running: Running | null = null;

function pathOf(href: string | undefined): string | undefined {
	return href?.split('?')[0];
}

export function enterKind({
	from,
	to,
	type,
	delta,
	fromBack,
	toBack,
}: EnterChange): EnterKind | null {
	if (from === to) return null;
	if (to === pathOf(fromBack)) return 'out';
	if (type !== 'popstate' && from === pathOf(toBack)) return 'in';
	if (TABS.has(to)) return TABS.has(from) ? 'fade' : 'out';
	if (type === 'popstate') return delta !== undefined && delta < 0 ? 'out' : 'in';
	return type === 'link' ? 'in' : 'fade';
}

/** Remember the navigation before the new screen mounts, and drop any earlier entrance. */
export function leave(change: Change | null): void {
	if (change && change.from === change.to) return;
	running = null;
	pending = change ? { ...change, fromBack: currentBack?.() } : null;
}

function isOver(state: Running): boolean {
	const { first } = state;
	return !!first && (first.playState === 'finished' || first.playState === 'idle');
}

function start(state: Running, element: Element): Animation | undefined {
	if (getComputedStyle(element).position === 'fixed') return undefined;
	const animation = element.animate(state.keyframes, state.options);
	const { first } = state;
	if (!first) {
		// Leave the first animation unscheduled so the browser starts it at the first painted frame.
		state.first = animation;
		return animation;
	}
	if (first.startTime !== null) {
		animation.startTime = first.startTime;
	} else {
		// Cancelled animations reject ready; nothing left to sync.
		first.ready.then(
			() => {
				animation.startTime = first.startTime;
			},
			() => {},
		);
	}
	return animation;
}

function makeEntrance(kind: EnterKind): Running {
	const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
	const keyframes: Keyframe[] =
		kind === 'fade' || reduced
			? [{ opacity: 0 }, { opacity: 1 }]
			: [
					{ opacity: 0, transform: `translateX(${kind === 'in' ? SLIDE_PX : -SLIDE_PX}px)` },
					{ opacity: 1, transform: 'translateX(0)' },
				];
	return {
		keyframes,
		options: { duration: kind === 'fade' ? 160 : 220, easing: EASE, fill: 'backwards' },
		first: undefined,
	};
}

/** Play or join the current screen entrance on `main`'s non-fixed direct children. */
export function enter(main: HTMLElement, back: Back): () => void {
	currentBack = back;
	const change = pending;
	pending = null;

	let state: Running | null = null;
	if (change) {
		const kind = enterKind({ ...change, toBack: back() });
		if (kind) {
			state = makeEntrance(kind);
			running = state;
		}
	} else if (running && !isOver(running)) {
		state = running;
		// A screen swapped out before the first paint never got a start time; take the new one's.
		if (state.first?.startTime === null) state.first = undefined;
	} else {
		running = null;
	}

	if (!state) {
		return () => {
			if (currentBack === back) currentBack = undefined;
		};
	}

	const active = state;
	const stop = () => {
		observer.disconnect();
		if (running === active) running = null;
	};
	const observer = new MutationObserver((records) => {
		if (running !== active || isOver(active)) {
			stop();
			return;
		}
		for (const record of records) {
			for (const node of record.addedNodes) {
				if (node instanceof Element) start(active, node);
			}
		}
	});

	let localFirst: Animation | undefined;
	for (const child of main.children) {
		const anim = start(active, child);
		localFirst ??= anim;
	}
	observer.observe(main, { childList: true });
	// Listen on this screen's own animation so a swapped-out screen cannot stall cleanup.
	(localFirst ?? active.first)?.addEventListener('finish', stop, { once: true });

	return () => {
		observer.disconnect();
		if (currentBack === back) currentBack = undefined;
	};
}
