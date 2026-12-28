<script lang="ts">
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Screen from '#lib/ui/Screen.svelte';
</script>

<Screen title={i18n.messages.shell.notFound.title}>
	<p class="mt-4 text-base text-muted">{i18n.messages.shell.notFound.text}</p>
	<div class="mt-8">
		<Button href="/">{i18n.messages.shell.notFound.home}</Button>
	</div>
</Screen>
