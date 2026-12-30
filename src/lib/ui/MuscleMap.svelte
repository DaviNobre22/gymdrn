<script lang="ts">
import type { Muscle } from '#lib/exercises/types.ts';
import { i18n } from '#lib/i18n/index.svelte.ts';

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

const primarySet = $derived(new Set(primary));
const secondarySet = $derived(new Set(secondary));

const muscleNames = $derived(i18n.messages.exercises.muscleNames);
const label = $derived(
	i18n.messages.exercises.map(
		primary.map((muscle) => muscleNames[muscle]).join(', '),
		secondary.map((muscle) => muscleNames[muscle]).join(', '),
	),
);

function muscleClass(muscle: Muscle): string {
	if (primarySet.has(muscle)) return 'muscle primary';
	if (secondarySet.has(muscle)) return 'muscle secondary';
	return 'muscle';
}
</script>

{#snippet bodies()}
	<!-- Front body (centered at x = 80) -->
	<g>
		<!-- Head -->
		<path
			class="body-shell"
			d="M80 12 C69 12 63 20 63 31 C63 40 67 48 73 51 C76 53 84 53 87 51 C93 48 97 40 97 31 C97 20 91 12 80 12 Z"
		/>
		<!-- Torso, neck, arms, legs silhouette -->
		<path
			class="body-shell"
			d="M72 51 L71 61 C63 65 51 67 41 72 C34 76 31 85 29 98 C27 112 24 128 22 138 C19 152 15 168 13 184 L11 190 C9 194 9 201 11 206 C13 210 17 209 18 205 C19 201 20 198 22 199 C24 200 24 202 25 200 C26 196 24 189 23 185 C26 172 30 156 34 142 C37 132 41 118 44 106 C45 102 47 99 48 99 C48 110 49 126 51 138 C52 146 50 156 48 166 C45 178 44 196 46 216 C48 232 51 244 52 252 C51 262 50 278 52 296 C53 306 54 314 53 318 C49 322 44 324 44 327 C44 330 50 331 58 331 C65 331 69 329 69 326 C69 323 67 319 66 315 C67 302 70 282 72 264 C73 255 74 248 75 240 C77 224 78 204 79 186 C79.5 180 80.5 180 81 186 C82 204 83 224 85 240 C86 248 87 255 88 264 C90 282 93 302 94 315 C93 319 91 323 91 326 C91 329 95 331 102 331 C110 331 116 330 116 327 C116 324 111 322 107 318 C106 314 107 306 108 296 C110 278 109 262 108 252 C109 244 112 232 114 216 C116 196 115 178 112 166 C110 156 108 146 109 138 C111 126 112 110 112 99 C113 99 115 102 116 106 C119 118 123 132 126 142 C130 156 134 172 137 185 C136 189 134 196 135 200 C136 202 136 200 138 199 C140 198 141 201 142 205 C143 209 147 210 149 206 C151 201 151 194 149 190 L147 184 C145 168 141 152 138 138 C136 128 133 112 131 98 C129 85 126 76 119 72 C109 67 97 65 89 61 L88 51 C84 53 76 53 72 51 Z"
		/>

		<!-- Front muscles (left half + mirrored right half) -->
		{#each [false, true] as mirrored (mirrored)}
			<g transform={mirrored ? 'translate(160, 0) scale(-1, 1)' : undefined}>
				<path
					class={muscleClass('neck')}
					d="M73 53 C76 55 79 55 79.5 55 L79.5 67 L69 65 L72 53 Z"
				/>
				<path class={muscleClass('traps')} d="M71 58 C65 62 56 66 47 70 C54 71 63 70 72 67 Z" />
				<path
					class={muscleClass('shoulders')}
					d="M46 71 C38 74 33 81 31 93 C31 97 33 99 36 99 C41 96 45 90 47 83 C48 78 48 74 46 71 Z"
				/>
				<path
					class={muscleClass('chest')}
					d="M79 73 C69 72 56 72 49 77 C48 84 49 92 52 98 C59 102 70 103 79 99 Z"
				/>
				<path
					class={muscleClass('biceps')}
					d="M32 100 C29 111 26 122 25 131 C27 134 31 135 34 132 C38 124 41 112 43 102 C40 99 36 98 32 100 Z"
				/>
				<path
					class={muscleClass('forearms')}
					d="M24 137 C21 149 17 166 15 182 C17 184 20 184 22 182 C25 168 30 153 33 139 C31 136 27 135 24 137 Z"
				/>
				<path
					class={muscleClass('abdominals')}
					d="M79 102 C71 105 63 104 59 103 C57 118 57 138 60 152 C65 162 72 170 79 174 Z"
				/>
				<path
					class={muscleClass('abductors')}
					d="M52 150 C49 158 47 169 47 182 C51 178 55 170 57 160 C55 155 54 152 52 150 Z"
				/>
				<path
					class={muscleClass('adductors')}
					d="M77 180 C72 183 68 190 66 202 C65 214 66 226 69 236 C73 232 76 218 77 202 Z"
				/>
				<path
					class={muscleClass('quadriceps')}
					d="M56 170 C50 176 47 188 47 203 C47 220 51 236 55 244 C61 247 67 244 70 236 C68 220 67 202 65 186 C63 178 60 173 56 170 Z"
				/>
				<path
					class={muscleClass('calves')}
					d="M54 260 C51 271 52 287 54 301 C56 303 59 303 61 301 C65 289 67 273 65 262 C62 258 57 257 54 260 Z"
				/>
			</g>
		{/each}

		<!-- Center sternum/linea alba highlight line for clarity -->
		<line x1="80" y1="74" x2="80" y2="173" class="center-line" />
		<path d="M62 119 H98 M62 135 H98 M63 151 H97" class="ab-line" />
	</g>

	<!-- Back body (centered at x = 240 via translate(160, 0)) -->
	<g transform="translate(160, 0)">
		<!-- Head -->
		<path
			class="body-shell"
			d="M80 12 C69 12 63 20 63 31 C63 40 67 48 73 51 C76 53 84 53 87 51 C93 48 97 40 97 31 C97 20 91 12 80 12 Z"
		/>
		<!-- Same outer body silhouette -->
		<path
			class="body-shell"
			d="M72 51 L71 61 C63 65 51 67 41 72 C34 76 31 85 29 98 C27 112 24 128 22 138 C19 152 15 168 13 184 L11 190 C9 194 9 201 11 206 C13 210 17 209 18 205 C19 201 20 198 22 199 C24 200 24 202 25 200 C26 196 24 189 23 185 C26 172 30 156 34 142 C37 132 41 118 44 106 C45 102 47 99 48 99 C48 110 49 126 51 138 C52 146 50 156 48 166 C45 178 44 196 46 216 C48 232 51 244 52 252 C51 262 50 278 52 296 C53 306 54 314 53 318 C49 322 44 324 44 327 C44 330 50 331 58 331 C65 331 69 329 69 326 C69 323 67 319 66 315 C67 302 70 282 72 264 C73 255 74 248 75 240 C77 224 78 204 79 186 C79.5 180 80.5 180 81 186 C82 204 83 224 85 240 C86 248 87 255 88 264 C90 282 93 302 94 315 C93 319 91 323 91 326 C91 329 95 331 102 331 C110 331 116 330 116 327 C116 324 111 322 107 318 C106 314 107 306 108 296 C110 278 109 262 108 252 C109 244 112 232 114 216 C116 196 115 178 112 166 C110 156 108 146 109 138 C111 126 112 110 112 99 C113 99 115 102 116 106 C119 118 123 132 126 142 C130 156 134 172 137 185 C136 189 134 196 135 200 C136 202 136 200 138 199 C140 198 141 201 142 205 C143 209 147 210 149 206 C151 201 151 194 149 190 L147 184 C145 168 141 152 138 138 C136 128 133 112 131 98 C129 85 126 76 119 72 C109 67 97 65 89 61 L88 51 C84 53 76 53 72 51 Z"
		/>

		<!-- Back muscles (left half + mirrored right half) -->
		{#each [false, true] as mirrored (mirrored)}
			<g transform={mirrored ? 'translate(160, 0) scale(-1, 1)' : undefined}>
				<path
					class={muscleClass('neck')}
					d="M73 51 C76 53 79 53 79.5 53 L79.5 64 L71 62 L72 52 Z"
				/>
				<path
					class={muscleClass('traps')}
					d="M79.5 61 L70 63 C62 67 54 70 48 73 C56 79 65 84 72 95 C75 98 78 99 79.5 99 Z"
				/>
				<path
					class={muscleClass('shoulders')}
					d="M46 72 C38 75 33 82 31 94 C32 98 35 100 39 99 C44 95 48 88 49 80 C49 76 48 73 46 72 Z"
				/>
				<path
					class={muscleClass('middle-back')}
					d="M79 101 C72 101 66 96 61 88 C58 92 56 98 56 108 C59 117 67 125 79 128 Z"
				/>
				<path
					class={muscleClass('lats')}
					d="M55 96 C51 98 49 102 49 109 C50 120 53 132 57 141 C62 136 66 130 70 124 C63 118 57 109 55 96 Z"
				/>
				<path
					class={muscleClass('lower-back')}
					d="M79 130 C71 128 63 125 58 134 C57 141 56 147 56 153 C64 152 72 153 79 157 Z"
				/>
				<path
					class={muscleClass('triceps')}
					d="M32 101 C29 112 26 123 25 133 C27 136 31 136 34 133 C39 124 42 112 43 102 C40 99 36 99 32 101 Z"
				/>
				<path
					class={muscleClass('forearms')}
					d="M24 138 C21 150 17 167 15 182 C17 184 20 184 22 182 C25 168 30 153 33 140 C31 137 27 136 24 138 Z"
				/>
				<path
					class={muscleClass('abductors')}
					d="M53 153 C49 158 47 166 47 175 C51 171 54 164 56 157 Z"
				/>
				<path
					class={muscleClass('glutes')}
					d="M79 159 C71 154 61 153 55 159 C49 167 48 179 51 188 C58 193 70 192 78 183 C79 175 79.5 167 79 159 Z"
				/>
				<path
					class={muscleClass('adductors')}
					d="M77 187 C73 190 70 197 69 208 C69 218 70 229 73 236 C76 230 78 216 78 202 Z"
				/>
				<path
					class={muscleClass('hamstrings')}
					d="M50 192 C48 204 49 221 53 236 C56 244 62 246 67 242 C70 232 70 214 69 196 C63 195 56 194 50 192 Z"
				/>
				<path
					class={muscleClass('calves')}
					d="M54 257 C50 268 51 284 55 299 C57 307 59 311 61 311 C63 311 64 306 65 299 C69 285 69 269 65 258 C62 255 57 254 54 257 Z"
				/>
			</g>
		{/each}

		<line x1="80" y1="62" x2="80" y2="180" class="center-line" />
	</g>
{/snippet}

{#if view}
	<svg viewBox={view} aria-hidden="true" class="muscle-map h-16 w-auto max-w-full">
		{@render bodies()}
	</svg>
{:else}
	<figure class="muscle-map flex flex-col items-center gap-3">
		<svg
			viewBox="0 0 320 340"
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
.muscle-map {
	--muscle-neutral: var(--color-fill);
	--muscle-secondary: light-dark(
		color-mix(in srgb, var(--color-accent) 70%, var(--color-ground)),
		color-mix(in srgb, var(--color-accent) 58%, var(--color-fill))
	);
}

.body-shell {
	fill: var(--color-ground);
	stroke: var(--color-line);
	stroke-width: 1.25;
	stroke-linejoin: round;
}

.muscle {
	fill: var(--muscle-neutral);
	stroke: var(--color-line);
	stroke-width: 0.75;
	stroke-linejoin: round;
}

.muscle.secondary {
	fill: var(--muscle-secondary);
	stroke: var(--color-ground);
}

.muscle.primary {
	fill: var(--color-accent);
	stroke: var(--color-ground);
}

.center-line {
	stroke: var(--color-ground);
	stroke-width: 1.25;
	stroke-linecap: round;
}

.ab-line {
	fill: none;
	stroke: var(--color-ground);
	stroke-width: 0.9;
	stroke-linecap: round;
}

.swatch-primary {
	background-color: var(--color-accent);
}

.swatch-secondary {
	background-color: var(--muscle-secondary);
}
</style>
