import { expect, test } from 'vitest';
import { route } from './route';

const files = new Set(['/_app/immutable/entry.js', '/icon.svg']);

test('opens any page from the phone', () => {
	expect(route('GET', 'navigate', '/', files)).toBe('shell');
	expect(route('GET', 'navigate', '/history/123', files)).toBe('shell');
});

test('serves shipped files from the phone', () => {
	expect(route('GET', 'cors', '/_app/immutable/entry.js', files)).toBe('file');
});

test('never answers the API or writes from the cache', () => {
	expect(route('GET', 'cors', '/api/sync', files)).toBe('network');
	expect(route('GET', 'navigate', '/api/sync', files)).toBe('network');
	expect(route('POST', 'cors', '/', files)).toBe('network');
});
