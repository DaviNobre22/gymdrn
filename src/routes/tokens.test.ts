import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

type Colour = [red: number, green: number, blue: number, alpha: number];

const css = readFileSync('src/routes/layout.css', 'utf8');
const COLOUR = String.raw`(#[0-9a-f]{6}|rgb\([^)]+\))`;

/** The colours set in one block: other blocks may give the same name another value. */
function colours(opening: string) {
	const start = css.indexOf(opening);
	if (start < 0) throw new Error(`no block ${opening}`);
	const block = css.slice(start, css.indexOf('\n}', start));
	return new Map(
		[
			...block.matchAll(
				new RegExp(
					`--color-([\\w-]+):\\s*(?:light-dark\\(${COLOUR},\\s*${COLOUR}\\)|${COLOUR};)`,
					'g',
				),
			),
		].map(([, name = '', light, dark, both = '']) => [
			name,
			{ light: light ?? both, dark: dark ?? both },
		]),
	);
}

const tokens = colours('@theme static {');
const onMessage = colours('.message > * > :is(button, a) {');

function parse(value: string): Colour {
	if (value.startsWith('#')) {
		const part = (at: number) => Number.parseInt(value.slice(at, at + 2), 16);
		return [part(1), part(3), part(5), 1];
	}
	const [red = 0, green = 0, blue = 0, alpha = 100] = (value.match(/[\d.]+/g) ?? []).map(Number);
	return [red, green, blue, alpha / 100];
}

function token(name: string, theme: 'light' | 'dark', from = tokens): Colour {
	const value = from.get(name);
	if (!value) throw new Error(`no colour called ${name}`);
	return parse(value[theme]);
}

function over(top: Colour, below: Colour): Colour {
	const mix = (at: 0 | 1 | 2) => top[at] * top[3] + below[at] * (1 - top[3]);
	return [mix(0), mix(1), mix(2), 1];
}

function contrast(a: Colour, b: Colour): number {
	const luminance = (colour: Colour) => {
		const linear = (at: 0 | 1 | 2) => {
			const part = colour[at] / 255;
			return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
		};
		return 0.2126 * linear(0) + 0.7152 * linear(1) + 0.0722 * linear(2);
	};
	const [x, y] = [luminance(a), luminance(b)];
	return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const TEXT = 4.5;
const EDGE = 3;
const PAIRS: [colour: string, grounds: string, minimum: number][] = [
	[
		'ink',
		'ground surface fill flat flat-press sheet-flat sheet-flat-press raised raised-press accent-soft',
		TEXT,
	],
	['ink-2', 'ground surface fill flat flat-press accent-soft', TEXT],
	['accent', 'ground surface accent-soft', TEXT],
	['on-accent', 'accent', TEXT],
	['on-primary', 'primary', TEXT],
	['on-record', 'record', TEXT],
	['danger', 'ground surface fill danger-soft', TEXT],
	['ground', 'danger', TEXT],
	['line-control', 'ground surface accent-soft', EDGE],
];

describe.each(['light', 'dark'] as const)('the %s theme', (theme) => {
	test('every colour can be read on what it is meant for', () => {
		const failures = PAIRS.flatMap(([name, grounds, minimum]) =>
			grounds
				.split(' ')
				.filter((ground) => contrast(token(name, theme), token(ground, theme)) < minimum)
				.map((ground) => `${name} on ${ground}`),
		);
		expect(failures).toEqual([]);
	});

	test('a flat button stands out from every surface and grey group, and pressed from resting', () => {
		const sheet = over(token('glass-thick', theme), token('ground', theme));
		const around: [button: string, grounds: Colour[]][] = [
			['flat', ['ground', 'surface', 'fill', 'flat-press'].map((name) => token(name, theme))],
			[
				'sheet-flat',
				[
					sheet,
					over(token('sheet-fill', theme), sheet),
					token('surface', theme),
					token('sheet-flat-press', theme),
				],
			],
			['danger-soft', [token('ground', theme), token('surface', theme), sheet]],
		];
		for (const [button, grounds] of around) {
			for (const ground of grounds) {
				expect(
					contrast(token(button, theme), ground),
					`${button} on ${ground}`,
				).toBeGreaterThanOrEqual(1.08);
			}
		}
	});

	test('a button can be read on a message, and the main one under the pointer', () => {
		const ground = token('ground', theme);
		for (const name of ['flat', 'flat-press', 'flat-faint']) {
			const button = over(token(name, theme, onMessage), token('ink', theme));
			expect(contrast(ground, button), name).toBeGreaterThanOrEqual(TEXT);
		}
		const source = readFileSync('src/lib/ui/Button.svelte', 'utf8');
		const share = Number(/--color-primary\) (\d+)%, var\(--color-ground\)/.exec(source)?.[1]);
		const [red, green, blue] = token('primary', theme);
		const hovered = over([red, green, blue, share / 100], ground);
		expect(contrast(token('on-primary', theme), hovered)).toBeGreaterThanOrEqual(TEXT);
	});

	test('text on glass can be read whatever scrolls under it', () => {
		const pages: Colour[] = [
			[255, 255, 255, 1],
			[0, 0, 0, 1],
			...['accent', 'record', 'danger'].map((name) => token(name, theme)),
		];
		for (const page of pages) {
			const bar = over(token('glass', theme), page);
			const selected = over(token('glass-fill', theme), bar);
			const sheet = over(token('glass-thick', theme), page);
			expect(contrast(token('ink', theme), bar)).toBeGreaterThanOrEqual(TEXT);
			expect(contrast(token('ink', theme), selected)).toBeGreaterThanOrEqual(TEXT);
			expect(contrast(token('danger', theme), sheet)).toBeGreaterThanOrEqual(TEXT);
			// The page behind a sheet is dimmed.
			const dimmed = over(token('glass-thick', theme), over(token('scrim', theme), page));
			const option = over(token('sheet-fill', theme), dimmed);
			for (const text of ['ink', 'danger']) {
				expect(contrast(token(text, theme), option)).toBeGreaterThanOrEqual(TEXT);
			}
		}
	});
});

test('the page colour is the same before and after the stylesheet arrives', () => {
	const ground = tokens.get('ground');
	const html = readFileSync('src/app.html', 'utf8');
	expect(html).toContain(`light-dark(${ground?.light}, ${ground?.dark})`);
	expect(html).toContain(`dark ? '${ground?.dark}' : '${ground?.light}'`);
	expect(readFileSync('src/lib/theme.svelte.ts', 'utf8')).toContain(
		`light: '${ground?.light}', dark: '${ground?.dark}'`,
	);
	expect(readFileSync('static/manifest.webmanifest', 'utf8')).toContain(
		`"theme_color": "${ground?.dark}"`,
	);
	expect(readFileSync('static/manifest.webmanifest', 'utf8')).toContain(
		`"background_color": "${ground?.dark}"`,
	);
});

test('components take their colours from the tokens', () => {
	const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((file) =>
		file.endsWith('.svelte'),
	);
	const raw = files.filter((file) =>
		/#[0-9a-f]{3,8}\b(?=[;"'\s)\]])/i.test(readFileSync(`src/${file}`, 'utf8')),
	);
	expect(files.length).toBeGreaterThan(10);
	expect(raw).toEqual([]);
});

test('an installed iPhone app always has a strip tall enough to stop the blur', () => {
	const rule =
		/@supports \(-webkit-touch-callout: none\) \{\s*@media \(display-mode: standalone\) \{\s*:root \{\s*--top-strip: max\(env\(safe-area-inset-top\), (\d+)px\);/;
	// WebKit skips a box of 10px or less.
	expect(Number(css.match(rule)?.[1])).toBeGreaterThan(10);
});

test('nothing you press looks like plain text', () => {
	const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(
		(file) => file.endsWith('.svelte') && !file.endsWith('Button.svelte'),
	);
	// A row of a list, an option, a tab, a filter with an edge, a set's check, or a name with an arrow after it.
	const shape =
		/\b(flat|exercise-row|result-row|record-row|set-row|option|chip|done-btn|tab-link)\b|name="back"/;
	const menu = /<div class="[^"]*\bdivide-y\b[^"]*\bbg-fill">[\s\S]*?<\/div>/g;
	let seen = 0;
	const bare = files.flatMap((file) => {
		const source = readFileSync(`src/${file}`, 'utf8');
		const pressed = [...source.matchAll(/<(button|a)\s[\s\S]*?<\/\1>/g)].map(([all]) => all);
		seen += pressed.length;
		return [
			...pressed.filter((element) => !shape.test(element)),
			...(source.replace(menu, '').match(/variant="(danger-)?row"/g) ?? []),
		].map((found) => `${file}: ${found}`);
	});
	expect(seen).toBeGreaterThan(20);
	expect(bare).toEqual([]);
});
