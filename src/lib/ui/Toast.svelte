<script lang="ts">
import type { Snippet } from 'svelte';
import Icon from './Icon.svelte';
import { LEAVE_MS, observeSpace, rescueFocus } from './message.ts';

export type ToastKind = 'check' | 'trash' | 'warning';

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
let shown = $state.raw<{
	text: string;
	kind: ToastKind;
	action?: Snippet;
	swap: boolean;
} | null>(null);
let wasOpen = false;
let prevAction: Snippet | undefined;

// While leaving, keep showing the last text, kind and action until hidden.
$effect.pre(() => {
	void newsOf;
	const lost =
		boxEl?.contains(document.activeElement) &&
		((wasOpen && !open) || (open && action !== prevAction));
	if (open && text) {
		shown = { text, kind, action, swap: wasOpen };
	}
	wasOpen = open;
	prevAction = action;
	if (lost) rescueFocus(boxEl);
});

const isProblem = $derived(kind === 'warning');
const isAlert = $derived(open && isProblem);

// Clear what was shown once it has faded out so hidden text does not stay in the page.
$effect(() => {
	if (open || !shown) return;
	const timer = setTimeout(() => {
		shown = null;
	}, LEAVE_MS);
	return () => clearTimeout(timer);
});

// Set a moment after opening (and cleared first when `of` changes) so screen readers repeat it.
let announced = $state('');
$effect(() => {
	const currentText = text;
	void newsOf;
	announced = '';
	if (isProblem || !open || !currentText) return;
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
	<div bind:this={boxEl}>
		{#if shown}
			<Icon name={shown.kind} class="size-5 shrink-0" />
			{#key shown}
				<p
					role={isAlert ? 'alert' : undefined}
					aria-hidden={isAlert ? undefined : true}
					class={shown.swap ? 'msg-swap' : undefined}
				>
					{shown.text}
				</p>
			{/key}
			{@render shown.action?.()}
		{/if}
	</div>
</div>
