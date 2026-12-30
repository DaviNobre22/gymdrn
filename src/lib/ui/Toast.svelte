<script lang="ts">
import type { Snippet } from 'svelte';
import Icon, { type IconName } from './Icon.svelte';
import { LEAVE_MS, observeSpace } from './message.ts';

export type ToastKind = 'saved' | 'removed' | 'problem' | 'rest';

const ICONS: Record<ToastKind, IconName> = {
	saved: 'check',
	removed: 'trash',
	problem: 'warning',
	rest: 'timer',
};

let {
	open,
	text,
	kind,
	action,
	of: newsOf,
}: {
	open: boolean;
	text: string;
	kind: ToastKind;
	action?: Snippet;
	/** When this changes while open, the message is announced and faded in again. */
	of?: unknown;
} = $props();

let wrapEl: HTMLElement;
let boxEl: HTMLElement;
let alive = $state(false);
let lastText = '';
let lastKind: ToastKind = 'saved';
let lastAction: Snippet | undefined;
let prevOpen = false;
let prevOf: unknown;
let seq = 0;

// While leaving, keep showing the last text, kind and action until gone.
const shown = $derived.by(() => {
	const currentOf = newsOf;
	if (open && text) {
		const changed = text !== lastText || kind !== lastKind || !Object.is(currentOf, prevOf);
		if (prevOpen && changed) seq++;
		lastText = text;
		lastKind = kind;
		lastAction = action;
		prevOf = currentOf;
	}
	const isSwap = prevOpen && open && seq > 0;
	prevOpen = open;
	return { text: lastText, kind: lastKind, action: lastAction, seq, isSwap };
});

const isProblem = $derived(kind === 'problem');
const isAlert = $derived(open && shown.kind === 'problem');

$effect(() => {
	if (open) {
		alive = true;
		return;
	}
	const timer = setTimeout(() => {
		alive = false;
	}, LEAVE_MS);
	return () => clearTimeout(timer);
});

// Set a moment after opening (and cleared first when `of` changes) so screen readers repeat it.
let announced = $state('');
$effect(() => {
	const currentText = text;
	void newsOf;
	if (isProblem || !open || !currentText) {
		announced = '';
		return;
	}
	announced = '';
	const timer = setTimeout(() => {
		announced = currentText;
	}, 100);
	return () => clearTimeout(timer);
});

// Nothing that gets focus may hide behind it; page room stays until the screen is left.
$effect(() => {
	if (!open) return;
	return observeSpace(boxEl, wrapEl.closest('main'), isProblem ? 'problem' : 'toast');
});
</script>

{#if !isProblem}
	<div role="status" class="sr-only">{announced}</div>
{/if}

<div bind:this={wrapEl} class={['message toast', isProblem && 'problem', open && 'open']}>
	<div
		bind:this={boxEl}
		class={shown.action && (open || alive) ? 'pointer-events-auto' : undefined}
	>
		<Icon
			name={ICONS[shown.kind]}
			class={shown.kind === 'problem' ? 'size-5 shrink-0 text-danger-on-ink' : 'size-5 shrink-0'}
		/>
		{#key `${shown.seq}-${isAlert}`}
			<p
				role={isAlert ? 'alert' : undefined}
				aria-hidden={isAlert ? undefined : true}
				class={shown.isSwap ? 'msg-swap' : undefined}
			>
				{open || alive ? shown.text : ''}
			</p>
		{/key}
		{#if open || alive}
			{@render shown.action?.()}
		{/if}
	</div>
</div>
