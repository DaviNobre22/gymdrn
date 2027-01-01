<script lang="ts">
import { i18n } from '#lib/i18n/index.svelte.ts';
import type { NutritionMessages } from '#lib/i18n/nutrition.ts';
import Button from '#lib/ui/Button.svelte';
import { nutrition } from './nutrition.svelte.ts';

let { text }: { text: NutritionMessages } = $props();
</script>

<div class="flex flex-col items-start gap-4">
	<p role="alert" class="text-base text-danger">{text.failed}</p>
	<Button variant="quiet" onclick={nutrition.load}>{i18n.messages.shell.failed.retry}</Button>
</div>
