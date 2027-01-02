<script lang="ts">
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import FinishDialog from '#lib/ui/FinishDialog.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Sheet from '#lib/ui/Sheet.svelte';

export interface ExerciseOptions {
	exerciseId: string;
	setId?: string;
	title: string;
	isFirst: boolean;
	isLast: boolean;
}

const CHART_ICON =
	'M232,208a8,8,0,0,1-8,8H32a8,8,0,0,1-8-8V48a8,8,0,0,1,16,0V156.69l50.34-50.35a8,8,0,0,1,11.32,0L128,132.69,180.69,80H160a8,8,0,0,1,0-16h40a8,8,0,0,1,8,8v40a8,8,0,0,1-16,0V91.31l-58.34,58.35a8,8,0,0,1-11.32,0L96,123.31l-56,56V200H224A8,8,0,0,1,232,208Z';

let {
	onMove,
	onRemove,
	onFinished,
	onDiscarded,
}: {
	onMove: (exerciseId: string, by: -1 | 1) => Promise<void>;
	onRemove: (exerciseId: string, setId?: string) => Promise<void>;
	onFinished: () => void;
	onDiscarded: () => void;
} = $props();

const w = $derived(i18n.messages.workout);

let optionsSheet = $state<ReturnType<typeof Sheet> | undefined>(undefined);
let navSheet = $state<ReturnType<typeof Sheet> | undefined>(undefined);
let finishDialogRef = $state<ReturnType<typeof FinishDialog> | undefined>(undefined);
// As it was when the sheet opened: it is still on screen after the change it made.
let optionsFor = $state.raw<ExerciseOptions | null>(null);

export function openOptions(opener: HTMLElement | undefined, options: ExerciseOptions): void {
	optionsFor = options;
	optionsSheet?.open(opener);
}

export function openNav(opener?: HTMLElement | null): void {
	navSheet?.open(opener);
}

export function openFinish(opener?: HTMLElement | null): void {
	finishDialogRef?.open(opener);
}

export function closeOptions(): void {
	optionsSheet?.close();
}

export function closeAll(): void {
	optionsSheet?.close();
	navSheet?.close();
	finishDialogRef?.close();
}

async function handleMove(by: -1 | 1): Promise<void> {
	if (!optionsFor) return;
	const { exerciseId } = optionsFor;
	optionsSheet?.close();
	await onMove(exerciseId, by);
}

async function handleRemove(): Promise<void> {
	if (!optionsFor) return;
	const { exerciseId, setId } = optionsFor;
	optionsSheet?.close();
	await onRemove(exerciseId, setId);
}
</script>

<Sheet bind:this={optionsSheet} title={optionsFor?.title ?? ''}>
	<div class="flex flex-col divide-y divide-line overflow-hidden rounded-control bg-fill">
		{#if optionsFor && !optionsFor.setId}
			<Button variant="row" disabled={optionsFor.isFirst} onclick={() => void handleMove(-1)}>
				<Icon name="arrow-up" />
				{w.moveUp}
			</Button>
			<Button variant="row" disabled={optionsFor.isLast} onclick={() => void handleMove(1)}>
				<Icon name="arrow-down" />
				{w.moveDown}
			</Button>
			<Button
				variant="row"
				href={`/exercises/${encodeURIComponent(optionsFor.exerciseId)}`}
				onclick={() => optionsSheet?.close()}
			>
				<Icon name="exercises" />
				{w.exerciseDetails}
			</Button>
			<Button
				variant="row"
				href={`/exercises/${encodeURIComponent(optionsFor.exerciseId)}/progress`}
				onclick={() => optionsSheet?.close()}
			>
				<Icon path={CHART_ICON} />
				{i18n.messages.history.progressLink}
			</Button>
		{/if}
		<Button variant="danger-row" onclick={() => void handleRemove()}>
			<Icon name="trash" />
			{optionsFor?.setId ? w.removeSet : w.removeExercise}
		</Button>
	</div>
</Sheet>

<Sheet bind:this={navSheet} title={w.goTo}>
	<div class="flex flex-col gap-3">
		<p class="-mt-2 text-base text-ink-2">{w.staysOpen}</p>
		<div class="flex flex-col divide-y divide-line overflow-hidden rounded-control bg-fill">
			{#each ['today', 'nutrition', 'exercises', 'history', 'settings'] as const as tab (tab)}
				<Button
					variant="row"
					href={tab === 'today' ? '/' : `/${tab}`}
					onclick={() => navSheet?.close()}
				>
					<Icon name={tab} />
					{i18n.messages.shell.tabs[tab]}
				</Button>
			{/each}
		</div>
	</div>
</Sheet>

<FinishDialog bind:this={finishDialogRef} {onFinished} {onDiscarded} />
