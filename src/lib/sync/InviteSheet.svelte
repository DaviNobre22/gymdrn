<script lang="ts">
import type { AccountMessages } from '#lib/i18n/account.ts';
import { actionErrorText } from '#lib/sync/format.ts';
import { createPerson } from '#lib/sync/people.ts';
import { sync } from '#lib/sync/sync.svelte.ts';
import Button from '#lib/ui/Button.svelte';
import Sheet from '#lib/ui/Sheet.svelte';

let {
	a,
	onCreated,
}: {
	a: AccountMessages;
	onCreated: (name: string, code: string, expiresAt: number, opener: HTMLElement | null) => void;
} = $props();

const uid = $props.id();
const nameId = `${uid}-name`;
const errorId = `${uid}-error`;

let sheet = $state<ReturnType<typeof Sheet> | undefined>(undefined);
let nameEl = $state<HTMLInputElement | undefined>(undefined);
let openerEl: HTMLElement | null = null;
let personId = '';
let name = $state('');
let busy = $state(false);
let error = $state<string | null>(null);

export function open(opener?: HTMLElement | null): void {
	openerEl = opener ?? null;
	// Kept across retries inside this sheet so a lost response never creates a second person.
	personId = crypto.randomUUID();
	name = '';
	busy = false;
	error = null;
	sheet?.open(opener);
}

async function handleSubmit(event: SubmitEvent): Promise<void> {
	event.preventDefault();
	if (busy) return;
	const trimmed = name.trim();
	if (!trimmed) {
		error = a.inviteSheet.nameRequired;
		nameEl?.focus();
		return;
	}

	busy = true;
	error = null;
	const result = await createPerson(sync, personId, trimmed);
	busy = false;

	if (result.ok) {
		const opener = openerEl;
		sheet?.close();
		onCreated(trimmed, result.data.code, result.data.expiresAt, opener);
		return;
	}
	error = actionErrorText(a, result.error);
	nameEl?.focus();
}
</script>

<Sheet bind:this={sheet} title={a.inviteSheet.title} locked={busy}>
	<form class="flex flex-col gap-4" onsubmit={handleSubmit} novalidate>
		<div class="flex flex-col gap-2">
			<label for={nameId} class="text-sm font-semibold text-ink">{a.inviteSheet.nameLabel}</label>
			<input
				bind:this={nameEl}
				id={nameId}
				type="text"
				autocomplete="off"
				bind:value={name}
				readonly={busy}
				oninput={() => (error = null)}
				aria-invalid={error ? 'true' : undefined}
				aria-describedby={error ? errorId : undefined}
				class="field"
			>
			{#if error}
				<p id={errorId} role="alert" class="text-sm text-danger">{error}</p>
			{/if}
		</div>

		<div class="flex flex-col gap-2">
			<Button type="submit" disabled={busy} class="w-full">
				{busy ? a.inviteSheet.making : a.inviteSheet.makeCode}
			</Button>
			<Button variant="quiet" disabled={busy} onclick={() => sheet?.dismiss()} class="w-full">
				{a.inviteSheet.cancel}
			</Button>
		</div>
	</form>
</Sheet>
