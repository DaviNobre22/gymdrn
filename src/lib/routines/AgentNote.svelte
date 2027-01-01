<script lang="ts">
import type { AgentChange } from '#lib/db/types.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';

let {
	agent,
	name,
	onUndo,
	class: className,
}: {
	agent: AgentChange;
	/** The routine's, so that each Undo of a list says what it is for. */
	name: string;
	onUndo: () => void;
	class?: string;
} = $props();

const r = $derived(i18n.messages.routines);
const undo = $derived(i18n.messages.workout.undo);
</script>

<div class={['flex items-center justify-between gap-3', className]}>
	<p class="min-w-0 text-sm text-ink wrap-anywhere">{r.byAgent(agent)}</p>
	<Button variant="quiet" aria-label={`${undo}: ${name}`} onclick={onUndo} class="shrink-0">
		{undo}
	</Button>
</div>
