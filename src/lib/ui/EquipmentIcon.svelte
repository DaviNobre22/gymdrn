<script lang="ts">
import type { Equipment } from '#lib/exercises/types.ts';

let { of }: { of: Equipment } = $props();

const circle = (x: number, y: number, r: number) =>
	`M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;

/** Drawn for this app: Phosphor only has a barbell. */
const SHAPES: Record<Equipment, string> = {
	barbell: 'M2 16h28M5 12v8M9 8v16M23 8v16M27 12v8',
	dumbbell: 'M12 20l8-8M5 19l8 8M3 23l6 6M19 5l8 8M23 3l6 6',
	machine: 'M6 28V4h20v24M3 28h26M16 4v7M11 11h10v13H11zM11 15.5h10M11 20h10',
	cable: `M9 3h14M16 3v2${circle(16, 9, 4)}M16 13v6M16 19l-7 8h14z`,
	'body-only': `${circle(16, 6, 3)}M7 14c6-2.5 12-2.5 18 0M16 12.5v7M16 19.5l-5 9M16 19.5l5 9`,
	kettlebells: `${circle(16, 20, 8)}M10.5 14c-2-6 0-10 5.5-10s7.5 4 5.5 10`,
	'ez-bar': 'M2 16h7l3.5 4 3.5-4 3.5 4 3.5-4h7M6 10v12M26 10v12',
	bands: 'M9 9c-6 0-6 14 0 14s8-14 14-14 6 14 0 14-8-14-14-14z',
	'medicine-ball': `${circle(16, 16, 11)}M7 10c5 4 13 4 18 0M7 22c5-4 13-4 18 0`,
	'exercise-ball': `${circle(16, 15, 11)}M9.5 14a6.5 6.5 0 0 1 5.5-5.5M7 29h18`,
	'foam-roll':
		'M8 8c-2.2 0-4 3.6-4 8s1.8 8 4 8 4-3.6 4-8-1.8-8-4-8zM8 8h16c2.2 0 4 3.6 4 8s-1.8 8-4 8H8M8 14v4',
	other: `${circle(7, 16, 2)}${circle(16, 16, 2)}${circle(25, 16, 2)}`,
};
</script>

<svg
	viewBox="0 0 32 32"
	fill="none"
	stroke="currentColor"
	stroke-width="2"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
	class="size-8"
>
	<path d={SHAPES[of]} />
</svg>
