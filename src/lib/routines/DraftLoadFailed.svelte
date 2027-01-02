<script lang="ts">
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';

let { onRetry }: { onRetry: () => void } = $props();
</script>

<div class="flex flex-col items-start gap-4">
	<p role="alert" class="text-base text-danger">{i18n.messages.routines.loadFailed}</p>
	<div class="flex flex-wrap gap-2">
		<Button variant="quiet" onclick={onRetry}>
			{i18n.messages.shell.failed.retry}
		</Button>
		<Button variant="quiet" href="/workout">
			{i18n.messages.shell.notFound.home}
		</Button>
	</div>
</div>
