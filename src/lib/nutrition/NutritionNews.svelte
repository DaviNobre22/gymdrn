<script lang="ts">
import type { NutritionMessages } from '#lib/i18n/nutrition.ts';
import Button from '#lib/ui/Button.svelte';
import Toast from '#lib/ui/Toast.svelte';
import { nutrition } from './nutrition.svelte.ts';

let { text }: { text: NutritionMessages } = $props();

const news = $derived(nutrition.news);
</script>

{#snippet undoButton()}
	<Button variant="quiet" onclick={() => nutrition.undo(text)}>{text.undo}</Button>
{/snippet}

<Toast
	open={!!news}
	text={news?.text ?? ''}
	kind={news?.kind ?? 'check'}
	of={news}
	action={news?.undo && undoButton}
/>
