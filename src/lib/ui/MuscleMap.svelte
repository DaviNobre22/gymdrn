<script lang="ts">
import type { Muscle } from '#lib/exercises/types.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { BACK, FRONT, SHELL } from './body.ts';

let {
	primary,
	secondary = [],
	view,
}: {
	primary: readonly Muscle[];
	secondary?: readonly Muscle[];
	/** Only this part of the drawing (an SVG `viewBox`), as a picture beside a name. */
	view?: string;
} = $props();

const muscleNames = $derived(i18n.messages.exercises.muscleNames);
const label = $derived(
	i18n.messages.exercises.map(
		primary.map((muscle) => muscleNames[muscle]).join(', '),
		secondary.map((muscle) => muscleNames[muscle]).join(', '),
	),
);

/** One path for each colour: the filter shows this drawing 15 times at once. */
function layers(shapes: Partial<Record<Muscle, string>>) {
	const paths = { rest: '', secondary: '', primary: '' };
	for (const [muscle, path] of Object.entries(shapes) as [Muscle, string][]) {
		if (primary.includes(muscle)) paths.primary += path;
		else if (secondary.includes(muscle)) paths.secondary += path;
		else paths.rest += path;
	}
	return paths;
}

const sides = $derived([layers(FRONT), layers(BACK)]);
</script>

{#snippet bodies()}
	{#each sides as side, index (index)}
		{#each [false, true] as mirrored (mirrored)}
			<g transform="translate({index * 200 + (mirrored ? 200 : 0)} 0) scale({mirrored ? -1 : 1} 1)">
				<path class="shell" d={SHELL.join('')} />
				<path class="rest" d={side.rest} />
				<path class="secondary" d={side.secondary} />
				<path class="primary" d={side.primary} />
			</g>
		{/each}
	{/each}
{/snippet}

{#if view}
	<svg viewBox={view} aria-hidden="true" class="muscle-map part">
		{@render bodies()}
	</svg>
{:else}
	<figure class="muscle-map flex flex-col items-center gap-3">
		<svg
			viewBox="0 0 400 440"
			role="img"
			aria-label={label}
			class="mx-auto h-auto w-full max-w-[340px]"
		>
			{@render bodies()}
		</svg>
		<figcaption class="flex items-center gap-5 text-sm text-ink-2">
			<span class="inline-flex items-center gap-2">
				<span
					aria-hidden="true"
					class="swatch swatch-primary inline-block size-3 rounded-sm"
				></span>
				{i18n.messages.exercises.mainMuscles}
			</span>
			<span class="inline-flex items-center gap-2">
				<span
					aria-hidden="true"
					class="swatch swatch-secondary inline-block size-3 rounded-sm"
				></span>
				{i18n.messages.exercises.otherMuscles}
			</span>
		</figcaption>
	</figure>
{/if}

<style>
.part {
	width: auto;
	max-width: 100%;
	height: 3.5rem;
}

.muscle-map {
	--muscle-secondary: light-dark(
		color-mix(in srgb, var(--color-accent) 70%, var(--color-ground)),
		color-mix(in srgb, var(--color-accent) 58%, var(--color-fill))
	);
}

.shell {
	fill: color-mix(in srgb, var(--color-ink) 13%, transparent);
}

.rest {
	fill: color-mix(in srgb, var(--color-ink) 13%, transparent);
}

.secondary {
	fill: var(--muscle-secondary);
}

.primary {
	fill: var(--color-accent);
}

.swatch-primary {
	background-color: var(--color-accent);
}

.swatch-secondary {
	background-color: var(--muscle-secondary);
}
</style>
