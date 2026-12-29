import { readSetting, writeSetting } from './storage';

const KEY = 'theme';
const BAR_COLOUR = { light: '#f4f4f5', dark: '#0b0b0c' } as const;

export type ThemeChoice = 'system' | 'light' | 'dark';

function parseTheme(value: string | null): ThemeChoice {
	return value === 'light' || value === 'dark' ? value : 'system';
}

function applyTheme(choice: ThemeChoice): void {
	if (choice === 'system') delete document.documentElement.dataset.theme;
	else document.documentElement.dataset.theme = choice;

	const dark =
		choice === 'dark' ||
		(choice === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
	document
		.querySelector('meta[name="theme-color"]')
		?.setAttribute('content', dark ? BAR_COLOUR.dark : BAR_COLOUR.light);
}

let choice = $state<ThemeChoice>(parseTheme(readSetting(KEY)));

export const theme = {
	get choice() {
		return choice;
	},
	set(next: ThemeChoice) {
		choice = next;
		writeSetting(KEY, next);
		applyTheme(next);
	},
	sync() {
		applyTheme(choice);
	},
};
