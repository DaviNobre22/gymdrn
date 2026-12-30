<script lang="ts">
import type { AccountMessages } from '#lib/i18n/account.ts';
import Choice, { type ChoiceOption } from '#lib/ui/Choice.svelte';
import { restPush, type TurnOnResult } from '#lib/workout/rest-push.svelte.ts';

let { messages }: { messages: AccountMessages['restPush'] } = $props();

type Problem = Exclude<TurnOnResult, 'on'>;

/** What was just chosen, until it is known to have worked. */
let asked = $state<'on' | 'off' | null>(null);
let problem = $state<Problem | null>(null);

const options = $derived<readonly ChoiceOption<'on' | 'off'>[]>([
	{ value: 'off', label: messages.off },
	{ value: 'on', label: messages.on },
]);
const isTurningOn = $derived(asked === 'on');

async function choose(next: 'on' | 'off'): Promise<void> {
	if (asked) return;
	asked = next;
	problem = null;
	try {
		if (next === 'on') {
			const result = await restPush.turnOn();
			if (result !== 'on') problem = result;
		} else {
			await restPush.turnOff();
		}
	} catch {
		if (next === 'on') problem = 'failed';
	} finally {
		asked = null;
	}
}
</script>

<div class="flex flex-col gap-2">
	<Choice
		label={messages.label}
		{options}
		bind:value={() => asked ?? (restPush.on ? 'on' : 'off'), (next) => void choose(next)}
	/>
	{#if problem}
		<p role="alert" class="text-sm text-danger">{messages.problems[problem]}</p>
	{:else}
		<p class="text-sm text-ink-2" role="status">
			{isTurningOn ? messages.turningOn : messages.hint}
		</p>
	{/if}
</div>
