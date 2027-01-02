<script lang="ts">
import type { Kind } from '#lib/db/types.ts';
import { formatDate, formatSet, formatValue } from '#lib/history/format.ts';
import type { Point, RecordName } from '#lib/history/progress.ts';
import { axis } from '#lib/history/scale.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { formatTime } from '#lib/workout/values.ts';

const HEIGHT = 180;
const PAD_TOP = 12;
const PAD_RIGHT = 12;
const PAD_BOTTOM = 28;
const PAD_LEFT = 44;

let {
	points,
	kind,
	metric,
	label,
}: {
	points: readonly Point[];
	kind: Kind;
	metric?: RecordName;
	label: string;
} = $props();

let containerEl = $state<HTMLDivElement | undefined>(undefined);
let width = $state(0);
let selectedIndex = $state(0);
let dragging = false;

$effect(() => {
	points;
	selectedIndex = Math.max(0, points.length - 1);
});

const lang = $derived(i18n.language);
const activeMetric = $derived<RecordName>(metric ?? kind);
const scaleKind = $derived<Kind>(activeMetric === 'oneRepMax' ? 'weight' : activeMetric);
const chartWidth = $derived(width > 0 ? width : 328);
const plotLeft = PAD_LEFT;
const plotRight = $derived(Math.max(plotLeft + 1, chartWidth - PAD_RIGHT));
const plotWidth = $derived(Math.max(1, plotRight - plotLeft));
const plotTop = PAD_TOP;
const plotBottom = HEIGHT - PAD_BOTTOM;
const plotHeight = Math.max(1, plotBottom - plotTop);

const ticks = $derived(
	axis(
		points.map((p) => p.value),
		scaleKind,
	),
);
const axisMin = $derived(ticks[0] ?? 0);
const axisMax = $derived(ticks.at(-1) ?? 1);
const tickItems = $derived(ticks.map((tick) => ({ tick, y: yOf(tick), label: formatTick(tick) })));
const minAt = $derived(points[0]?.at ?? 0);
const maxAt = $derived(points.at(-1)?.at ?? 0);

function xOf(at: number): number {
	if (points.length <= 1 || maxAt === minAt) return plotLeft + plotWidth / 2;
	return plotLeft + ((at - minAt) / (maxAt - minAt)) * plotWidth;
}

function yOf(value: number): number {
	if (axisMax === axisMin) return plotTop + plotHeight / 2;
	return plotBottom - ((value - axisMin) / (axisMax - axisMin)) * plotHeight;
}

function formatTick(value: number): string {
	if (scaleKind === 'time') return formatTime(value);
	const rounded = Math.round(value * 100) / 100;
	const text = String(rounded);
	return lang === 'pt' ? text.replace('.', ',') : text;
}

const pathData = $derived.by(() => {
	if (points.length < 2) return '';
	let d = '';
	for (let i = 0; i < points.length; i++) {
		const point = points[i];
		if (!point) continue;
		const cmd = i === 0 ? 'M' : 'L';
		d += `${cmd}${xOf(point.at).toFixed(1)},${yOf(point.value).toFixed(1)}`;
	}
	return d;
});

const safeIndex = $derived(Math.min(Math.max(0, selectedIndex), Math.max(0, points.length - 1)));
const chosen = $derived(points[safeIndex]);
const chosenText = $derived.by(() => {
	if (!chosen) return '';
	if (activeMetric === 'oneRepMax') {
		const rounded = Math.round(chosen.value * 10) / 10;
		return `${formatValue(rounded, 'weight', lang)} · ${formatSet(chosen.set, lang)}`;
	}
	return formatSet(chosen.set, lang);
});
const chosenDate = $derived(chosen ? formatDate(chosen.at, lang) : '');
const chosenX = $derived(chosen ? xOf(chosen.at) : plotLeft);
const chosenY = $derived(chosen ? yOf(chosen.value) : plotTop + plotHeight / 2);

const firstDate = $derived(points[0] ? formatDate(points[0].at, lang) : '');
const lastDate = $derived(points.at(-1) ? formatDate(points.at(-1)?.at ?? 0, lang) : '');
const sameDay = $derived(firstDate === lastDate);

function nearestIndex(targetAt: number): number {
	let lo = 0;
	let hi = points.length - 1;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		const point = points[mid];
		if (point && point.at < targetAt) lo = mid + 1;
		else hi = mid;
	}
	if (lo === 0) return 0;
	const prev = points[lo - 1];
	const curr = points[lo];
	if (!prev || !curr) return lo;
	return Math.abs(targetAt - prev.at) <= Math.abs(curr.at - targetAt) ? lo - 1 : lo;
}

function pickAtClientX(clientX: number): void {
	if (!containerEl || points.length === 0) return;
	if (points.length === 1) {
		selectedIndex = 0;
		return;
	}
	const rect = containerEl.getBoundingClientRect();
	const x = clientX - rect.left;
	const ratio = Math.min(1, Math.max(0, (x - plotLeft) / plotWidth));
	const targetAt = minAt + ratio * (maxAt - minAt);
	selectedIndex = nearestIndex(targetAt);
}

function handlePointerDown(event: PointerEvent): void {
	dragging = true;
	pickAtClientX(event.clientX);
}

function handlePointerMove(event: PointerEvent): void {
	if (event.pointerType === 'mouse' || dragging) {
		pickAtClientX(event.clientX);
	}
}

function handlePointerUp(): void {
	dragging = false;
}

// Pointer listeners are attached here because the accessible control is the range input inside.
$effect(() => {
	const element = containerEl;
	if (!element) return;
	element.addEventListener('pointerdown', handlePointerDown);
	element.addEventListener('pointermove', handlePointerMove);
	element.addEventListener('pointerup', handlePointerUp);
	element.addEventListener('pointercancel', handlePointerUp);
	element.addEventListener('pointerleave', handlePointerUp);
	return () => {
		element.removeEventListener('pointerdown', handlePointerDown);
		element.removeEventListener('pointermove', handlePointerMove);
		element.removeEventListener('pointerup', handlePointerUp);
		element.removeEventListener('pointercancel', handlePointerUp);
		element.removeEventListener('pointerleave', handlePointerUp);
	};
});
</script>

<div class="flex flex-col gap-2">
	<p class="flex min-h-6 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm">
		<span class="font-[560] text-ink">{chosenText}</span>
		<span class="text-ink-2">{chosenDate}</span>
	</p>

	<div
		bind:this={containerEl}
		bind:clientWidth={width}
		data-chart
		class="chart relative h-[180px] w-full rounded-control select-none"
	>
		<input
			type="range"
			min={0}
			max={Math.max(0, points.length - 1)}
			step={1}
			bind:value={selectedIndex}
			aria-label={label}
			aria-valuetext={chosen ? `${chosenText}, ${chosenDate}` : ''}
		>

		<svg
			aria-hidden="true"
			width={chartWidth}
			height={HEIGHT}
			viewBox="0 0 {chartWidth} {HEIGHT}"
			class="block h-[180px] w-full overflow-visible"
		>
			{#each tickItems as item (item.tick)}
				<line
					x1={plotLeft}
					y1={item.y}
					x2={plotRight}
					y2={item.y}
					stroke="var(--color-line)"
					stroke-width="1"
				/>
				<text
					x={plotLeft - 8}
					y={item.y + 4}
					text-anchor="end"
					fill="var(--color-ink-2)"
					font-size="12"
				>
					{item.label}
				</text>
			{/each}

			{#if chosen}
				<line
					x1={chosenX}
					y1={plotTop}
					x2={chosenX}
					y2={plotBottom}
					stroke="var(--color-line-control)"
					stroke-width="1"
				/>
			{/if}

			{#if points.length > 1}
				<path
					d={pathData}
					fill="none"
					stroke="var(--color-ink)"
					stroke-width="2"
					stroke-linejoin="round"
					stroke-linecap="round"
				/>
			{/if}

			{#if chosen}
				<circle
					cx={chosenX}
					cy={chosenY}
					r="5"
					fill="var(--color-ink)"
					stroke="var(--color-surface)"
					stroke-width="2"
				/>
			{/if}

			{#if sameDay}
				<text
					x={plotLeft + plotWidth / 2}
					y={HEIGHT - 6}
					text-anchor="middle"
					fill="var(--color-ink-2)"
					font-size="12"
				>
					{firstDate}
				</text>
			{:else}
				<text
					x={plotLeft}
					y={HEIGHT - 6}
					text-anchor="start"
					fill="var(--color-ink-2)"
					font-size="12"
				>
					{firstDate}
				</text>
				<text
					x={plotRight}
					y={HEIGHT - 6}
					text-anchor="end"
					fill="var(--color-ink-2)"
					font-size="12"
				>
					{lastDate}
				</text>
			{/if}
		</svg>
	</div>
</div>

<style>
.chart {
	touch-action: pan-y;
}

/* As big as the chart, so the keyboard focus scrolls all of it into view. */
.chart input {
	position: absolute;
	inset: 0;
	width: 100%;
	height: 100%;
	margin: 0;
	opacity: 0;
	pointer-events: none;
}

.chart:has(input:focus-visible) {
	outline: 2px solid var(--color-ink);
	outline-offset: 2px;
}
</style>
