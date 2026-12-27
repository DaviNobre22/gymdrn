import { expect, test } from 'vitest';
import * as en from './en';
import { pickLanguage } from './language';
import * as pt from './pt';

test('a saved choice wins over the phone', () => {
	expect(pickLanguage('en', ['pt-BR'])).toBe('en');
	expect(pickLanguage('pt', ['en-US'])).toBe('pt');
});

test('follows the phone when there is no valid choice', () => {
	for (const choice of [null, '', 'system', 'fr']) {
		expect(pickLanguage(choice, ['pt-BR', 'en'])).toBe('pt');
		expect(pickLanguage(choice, ['en-GB', 'pt'])).toBe('en');
	}
	expect(pickLanguage(null, ['PT'])).toBe('pt');
});

test('skips languages we do not have, and ends in English', () => {
	expect(pickLanguage(null, ['fr-FR', 'pt-PT', 'en'])).toBe('pt');
	expect(pickLanguage(null, ['fr-FR', 'ptx'])).toBe('en');
	expect(pickLanguage(null, [])).toBe('en');
});

/** Every message with its path, such as `shell.tabs.workout`. */
function flatten(value: unknown, path = ''): [string, unknown][] {
	return typeof value === 'object' && value !== null
		? Object.entries(value).flatMap(([key, inner]) => flatten(inner, path ? `${path}.${key}` : key))
		: [[path, value]];
}

test('both languages have the same messages, none empty', () => {
	const paths = (messages: object) =>
		flatten({ ...messages })
			.map(([path]) => path)
			.sort();
	expect(paths(pt)).toEqual(paths(en));
	expect(paths(en).length).toBeGreaterThan(10);
	for (const [path, message] of [...flatten({ ...en }), ...flatten({ ...pt })]) {
		if (typeof message === 'string') expect(message.trim(), path).not.toBe('');
		else expect(typeof message, path).toBe('function');
	}
});
