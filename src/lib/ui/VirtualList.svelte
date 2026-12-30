<script lang="ts" generics="T">
import { type Snippet, untrack } from 'svelte';

let {
	items,
	itemHeight,
	overscan = 10,
	top = 0,
	label,
	class: className = '',
	row,
}: {
	items: readonly T[];
	itemHeight: number;
	overscan?: number;
	/** About where the list starts on the screen, until it can be measured. */
	top?: number;
	label?: string;
	class?: string;
	row: Snippet<[T, number]>;
} = $props();

let listEl = $state<HTMLUListElement | undefined>(undefined);
let listTop = $state(untrack(() => top));
let viewportHeight = $state(typeof window === 'undefined' ? 844 : window.innerHeight);

function measure() {
	viewportHeight = window.innerHeight;
	if (listEl) listTop = listEl.getBoundingClientRect().top;
}

$effect(() => {
	// Re-measure whenever the list grows/shrinks or itemHeight changes.
	items.length;
	itemHeight;
	measure();
});

$effect(() => {
	const onScroll = () => {
		if (listEl) listTop = listEl.getBoundingClientRect().top;
	};
	const onResize = () => measure();

	window.addEventListener('scroll', onScroll, { passive: true });
	window.addEventListener('resize', onResize, { passive: true });

	return () => {
		window.removeEventListener('scroll', onScroll);
		window.removeEventListener('resize', onResize);
	};
});

const range = $derived.by(() => {
	const total = items.length;
	if (total === 0) return { start: 0, end: 0 };
	// Nothing at all for a list far from the screen: there can be several, one under the other.
	const within = (index: number) => Math.min(total, Math.max(0, index));
	return {
		start: within(Math.floor(-listTop / itemHeight) - overscan),
		end: within(Math.ceil((viewportHeight - listTop) / itemHeight) + overscan),
	};
});

const visible = $derived.by(() => {
	const out: { item: T; index: number }[] = [];
	for (let i = range.start; i < range.end; i++) {
		const item = items[i];
		if (item !== undefined) out.push({ item, index: i });
	}
	return out;
});
</script>

<ul
	bind:this={listEl}
	aria-label={label}
	class="relative w-full {className}"
	style:height="{items.length * itemHeight}px"
>
	<!-- By place, not by item: a new search then changes the text of the rows, not the rows. -->
	{#each visible as { item, index } (index)}
		<li
			aria-setsize={items.length}
			aria-posinset={index + 1}
			class="absolute inset-x-0"
			style:top="{index * itemHeight}px"
			style:height="{itemHeight}px"
		>
			{@render row(item, index)}
		</li>
	{/each}
</ul>
