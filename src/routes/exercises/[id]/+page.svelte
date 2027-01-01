<script lang="ts">
import {
	fetchInstructionsFile,
	type Instructions,
	loadInstructions,
} from '#lib/exercises/library.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Icon from '#lib/ui/Icon.svelte';
import MuscleMap from '#lib/ui/MuscleMap.svelte';
import Screen from '#lib/ui/Screen.svelte';
import Skeleton from '#lib/ui/Skeleton.svelte';
import type { PageProps } from './$types';

// Phosphor's chart-line-up. Here because only this screen has it.
const CHART =
	'M232,208a8,8,0,0,1-8,8H32a8,8,0,0,1-8-8V48a8,8,0,0,1,16,0V156.69l50.34-50.35a8,8,0,0,1,11.32,0L128,132.69,180.69,80H160a8,8,0,0,1,0-16h40a8,8,0,0,1,8,8v40a8,8,0,0,1-16,0V91.31l-58.34,58.35a8,8,0,0,1-11.32,0L96,123.31l-56,56V200H224A8,8,0,0,1,232,208Z';

let { data }: PageProps = $props();

const exercise = $derived(data.exercise);
const ex = $derived(i18n.messages.exercises);
const title = $derived(exercise[i18n.language]);
const equipmentLabel = $derived(exercise.equipment ? ex.equipmentNames[exercise.equipment] : null);
const metaLine = $derived(
	[equipmentLabel, exercise.custom ? ex.custom : null].filter(Boolean).join(' · '),
);
const mainLabel = $derived(exercise.primary.map((muscle) => ex.muscleNames[muscle]).join(', '));
const otherLabel = $derived(exercise.secondary.map((muscle) => ex.muscleNames[muscle]).join(', '));

let instructions = $state.raw<Instructions | null>(null);
let instructionsLoaded = $state(false);
let instructionsFailed = $state(false);
let instructionsRequest = 0;

function fetchSteps(id = exercise.id, language = i18n.language, isCustom = exercise.custom) {
	const request = ++instructionsRequest;
	instructions = null;
	instructionsFailed = false;
	if (isCustom) {
		instructionsLoaded = true;
		return;
	}

	instructionsLoaded = false;
	loadInstructions(id, language, fetchInstructionsFile)
		.then((result) => {
			if (request !== instructionsRequest) return;
			instructions = result;
			instructionsLoaded = true;
		})
		.catch(() => {
			if (request !== instructionsRequest) return;
			instructionsFailed = true;
			instructionsLoaded = true;
		});
}

$effect(() => {
	fetchSteps(exercise.id, i18n.language, exercise.custom);
	return () => {
		instructionsRequest++;
	};
});
</script>

<Screen {title} back={{ href: '/exercises', label: ex.back }}>
	{#snippet action()}
		{#if exercise.custom}
			<Button
				variant="quiet"
				href={`/exercises/${encodeURIComponent(exercise.id)}/edit`}
				class="whitespace-nowrap"
			>
				<Icon name="edit" class="size-5" />
				<span>{ex.edit}</span>
			</Button>
		{/if}
	{/snippet}

	<div class={['flex flex-col items-start gap-4', metaLine && '-mt-5']}>
		{#if metaLine}
			<p class="text-base text-ink-2">{metaLine}</p>
		{/if}
		<Button variant="quiet" href={`/exercises/${encodeURIComponent(exercise.id)}/progress`}>
			<Icon path={CHART} class="size-5" />
			<span>{i18n.messages.history.progressLink}</span>
		</Button>
	</div>

	<MuscleMap primary={exercise.primary} secondary={exercise.secondary} />

	<section class="flex flex-col gap-3">
		<h2 class="text-xl font-bold tracking-tight text-ink">{ex.muscles}</h2>
		{#if exercise.primary.length === 0 && exercise.secondary.length === 0}
			<p class="text-base text-ink-2">{ex.noMuscles}</p>
		{:else}
			<dl class="flex flex-col gap-2 text-base">
				{#if exercise.primary.length > 0}
					<div>
						<dt class="font-semibold text-ink">{ex.mainMuscles}</dt>
						<dd class="text-ink-2">{mainLabel}</dd>
					</div>
				{/if}
				{#if exercise.secondary.length > 0}
					<div>
						<dt class="font-semibold text-ink">{ex.otherMuscles}</dt>
						<dd class="text-ink-2">{otherLabel}</dd>
					</div>
				{/if}
			</dl>
		{/if}
	</section>

	{#if exercise.custom && data.notes.trim()}
		<section class="flex flex-col gap-2">
			<h2 class="text-xl font-bold tracking-tight text-ink">{ex.form.notes}</h2>
			<p class="wrap-anywhere whitespace-pre-line text-base leading-relaxed text-ink">
				{data.notes}
			</p>
		</section>
	{/if}

	{#if !exercise.custom}
		<section class="flex flex-col gap-3">
			<h2 class="text-xl font-bold tracking-tight text-ink">{ex.instructions}</h2>
			{#if instructionsFailed}
				<div class="flex flex-col items-start gap-4">
					<p class="text-base text-ink-2">{ex.loadFailed}</p>
					<Button variant="quiet" onclick={() => fetchSteps()}>
						{i18n.messages.shell.failed.retry}
					</Button>
				</div>
			{:else if instructionsLoaded && instructions}
				<ol
					lang={instructions.language}
					class="flex list-decimal flex-col gap-3 pl-5 text-base leading-relaxed text-ink"
				>
					{#each instructions.steps as step, index (index)}
						<li>{step}</li>
					{/each}
				</ol>
			{:else if instructionsLoaded}
				<p class="text-base text-ink-2">{ex.noInstructions}</p>
			{:else}
				<Skeleton>
					{#each ['w-full', 'w-11/12', 'w-full', 'w-2/3'] as width, index (index)}
						<div class="mb-3 h-4 rounded-chip bg-fill {width}"></div>
					{/each}
				</Skeleton>
			{/if}
		</section>
	{/if}
</Screen>
