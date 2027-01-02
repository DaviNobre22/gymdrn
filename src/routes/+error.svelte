<script lang="ts">
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Screen from '#lib/ui/Screen.svelte';
import { page } from '$app/state';

const notFound = $derived(page.status === 404);
</script>

{#if notFound}
	<Screen title={i18n.messages.shell.notFound.title}>
		<p class="text-base text-ink-2">{i18n.messages.shell.notFound.text}</p>
		<Button href="/workout" class="w-full">{i18n.messages.shell.notFound.home}</Button>
	</Screen>
{:else}
	<Screen title={i18n.messages.shell.failed.title}>
		<p class="text-base text-ink-2">{i18n.messages.shell.failed.text}</p>
		<Button onclick={() => location.reload()} class="w-full">
			{i18n.messages.shell.failed.retry}
		</Button>
	</Screen>
{/if}
