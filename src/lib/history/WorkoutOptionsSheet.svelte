<script lang="ts">
import { tick } from 'svelte';
import type { Result } from '#lib/history/past-workout.svelte.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Sheet from '#lib/ui/Sheet.svelte';

let {
	onRename,
	onDelete,
	onSaveAsRoutine,
	onDone,
}: {
	onRename: (name: string) => Promise<Result>;
	onDelete: () => Promise<Result>;
	onSaveAsRoutine?: () => void;
	onDone?: (action: 'rename' | 'delete', result: Result) => void | Promise<void>;
} = $props();

const h = $derived(i18n.messages.history);

const uid = $props.id();
const nameId = `${uid}-name`;

let sheet = $state<ReturnType<typeof Sheet> | undefined>(undefined);
let sheetTitle = $state('');
let name = $state('');
let confirmingDelete = $state(false);
let busy = $state(false);
let saveError = $state(false);

export function open(currentName: string, opener?: HTMLElement | null): void {
	sheetTitle = currentName || h.unnamed;
	name = currentName;
	confirmingDelete = false;
	saveError = false;
	busy = false;
	sheet?.open(opener);
}

export function close(): void {
	busy = false;
	sheet?.close();
}

async function askDelete(): Promise<void> {
	saveError = false;
	confirmingDelete = true;
	await tick();
	sheet?.focusTitle();
}

async function handleSave(event: SubmitEvent): Promise<void> {
	event.preventDefault();
	if (busy) return;
	busy = true;
	saveError = false;
	const result = await onRename(name);
	busy = false;
	if (result === 'saved' || result === 'changed') {
		sheet?.close();
		await onDone?.('rename', result);
	} else {
		saveError = true;
	}
}

async function handleDelete(): Promise<void> {
	if (busy) return;
	busy = true;
	saveError = false;
	const result = await onDelete();
	busy = false;
	if (result === 'saved' || result === 'changed') {
		sheet?.close();
		await onDone?.('delete', result);
	} else {
		saveError = true;
	}
}
</script>

<Sheet bind:this={sheet} title={confirmingDelete ? h.deleteTitle : sheetTitle} locked={busy}>
	{#if confirmingDelete}
		<div class="flex flex-col gap-4">
			<p class="-mt-2 text-base text-ink-2">{h.deleteText}</p>
			{#if saveError}
				<p role="alert" class="rounded-control border border-danger px-3 py-2 text-sm text-danger">
					{h.failed}
				</p>
			{/if}
			<div class="flex flex-col gap-2">
				<Button
					variant="danger"
					disabled={busy}
					onclick={handleDelete}
					class="w-full border border-danger"
				>
					{h.deleteConfirm}
				</Button>
				<Button variant="quiet" disabled={busy} onclick={() => sheet?.dismiss()} class="w-full">
					{h.deleteCancel}
				</Button>
			</div>
		</div>
	{:else}
		<form class="flex flex-col gap-4" onsubmit={handleSave}>
			<div class="flex flex-col gap-2">
				<label for={nameId} class="text-sm font-semibold text-ink">{h.name}</label>
				<input
					id={nameId}
					type="text"
					bind:value={name}
					oninput={() => (saveError = false)}
					readonly={busy}
					class="field"
				>
			</div>

			{#if saveError}
				<p role="alert" class="rounded-control border border-danger px-3 py-2 text-sm text-danger">
					{h.failed}
				</p>
			{/if}

			<div class="flex flex-col gap-2">
				<Button type="submit" disabled={busy} class="w-full">{h.save}</Button>
				{#if onSaveAsRoutine}
					<Button
						variant="quiet"
						disabled={busy}
						onclick={() => {
							sheet?.close();
							onSaveAsRoutine();
						}}
						class="w-full"
					>
						{i18n.messages.routines.saveAs}
					</Button>
				{/if}
				<Button variant="danger" disabled={busy} onclick={askDelete} class="w-full">
					{h.delete}
				</Button>
			</div>
		</form>
	{/if}
</Sheet>
