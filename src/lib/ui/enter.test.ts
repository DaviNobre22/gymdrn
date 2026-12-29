import { expect, test } from 'vitest';
import { enterKind } from './enter.ts';

test.each([
	['/history', '/history/past'],
	['/', '/routines'],
	['/', '/workout/add'],
	['/', '/exercises/new'],
	['/routines', '/routines/a'],
	['/exercises/a', '/exercises/a/progress'],
	['/settings', '/settings/account'],
	// Not deeper by its address, but it opens from the account and goes back to it.
	['/settings/account', '/settings/people'],
])('%s and %s are one step apart', (outer, inner) => {
	expect(enterKind(outer, inner)).toBe('in');
	expect(enterKind(inner, outer)).toBe('out');
});

test.each([
	['/', '/history'],
	['/settings', '/exercises'],
	// Replaced by what was just made, so neither is behind the other.
	['/routines/new', '/routines/a'],
	['/exercises/new', '/exercises/a'],
])('%s and %s are side by side', (from, to) => {
	expect(enterKind(from, to)).toBe('fade');
	expect(enterKind(to, from)).toBe('fade');
});

test('a change of the same screen is not a new screen', () => {
	expect(enterKind('/exercises/new', '/exercises/new')).toBeNull();
});
