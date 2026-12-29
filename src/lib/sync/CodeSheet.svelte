<script lang="ts">
import type { AccountMessages } from '#lib/i18n/account.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { formatExpiry } from '#lib/sync/format.ts';
import Button from '#lib/ui/Button.svelte';
import Sheet from '#lib/ui/Sheet.svelte';

let {
	a,
}: {
	a: AccountMessages;
} = $props();

let sheet = $state<ReturnType<typeof Sheet> | undefined>(undefined);
let personName = $state('');
let code = $state('');
let expiresAt = $state(0);
let copied = $state(false);
let copyFailed = $state(false);

const canShare = $derived(
	typeof navigator !== 'undefined' && typeof navigator.share === 'function',
);
const expiryDate = $derived(formatExpiry(expiresAt, i18n.language));

export function open(
	name: string,
	newCode: string,
	expiry: number,
	opener?: HTMLElement | null,
): void {
	personName = name;
	code = newCode;
	expiresAt = expiry;
	copied = false;
	copyFailed = false;
	sheet?.open(opener);
}

async function handleCopy(): Promise<void> {
	copyFailed = false;
	try {
		await navigator.clipboard.writeText(code);
		copied = true;
	} catch {
		copied = false;
		copyFailed = true;
	}
}

async function handleShare(): Promise<void> {
	try {
		await navigator.share({ text: code });
	} catch {
		// Dismissed share sheet or unsupported target.
	}
}
</script>

<Sheet bind:this={sheet} title={a.codeSheet.title(personName)}>
	<div class="flex flex-col gap-4">
		<div class="rounded-control bg-fill p-4 text-center">
			<p
				data-testid="code"
				class="text-xl font-bold tracking-wide text-ink tabular-nums select-all sm:text-2xl"
			>
				{code}
			</p>
		</div>

		<div class="flex flex-col gap-1 text-base text-ink-2">
			<p>{a.codeSheet.worksUntil(expiryDate)}</p>
			<p>{a.codeSheet.shownOnce}</p>
		</div>

		{#if copyFailed}
			<p role="alert" class="text-sm text-danger">{a.codeSheet.copyFailed}</p>
		{/if}

		<div class="flex flex-col gap-2">
			{#if canShare}
				<Button variant="primary" onclick={handleShare} class="w-full">{a.codeSheet.share}</Button>
				<Button variant="quiet" onclick={handleCopy} class="w-full">
					{copied ? a.codeSheet.copied : a.codeSheet.copy}
				</Button>
			{:else}
				<Button variant="primary" onclick={handleCopy} class="w-full">
					{copied ? a.codeSheet.copied : a.codeSheet.copy}
				</Button>
			{/if}
			<Button variant="plain" onclick={() => sheet?.dismiss()} class="w-full">
				{a.codeSheet.close}
			</Button>
		</div>
	</div>
</Sheet>
