<script lang="ts">
import { i18n } from '#lib/i18n/index.svelte.ts';
import Screen from '#lib/ui/Screen.svelte';
</script>

<Screen title={i18n.messages.shell.tabs.workout}>
	<p class="mt-6 text-base text-muted">{i18n.messages.workout.empty}</p>
</Screen>
