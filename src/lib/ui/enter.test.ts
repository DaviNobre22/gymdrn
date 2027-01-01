import { expect, test } from 'vitest';
import { enterKind } from './enter.ts';

const link = { type: 'link', delta: undefined } as const;
const goto = { type: 'goto', delta: undefined } as const;

test.each([
	['/history', '/workout'],
	['/exercises', '/workout'],
	['/settings', '/'],
	['/history/past', '/history'],
	['/routines', '/workout'],
	['/settings/people', '/settings/account'],
	['/exercises/new', '/routines/a/add'],
	['/exercises/a/progress', '/history/past'],
])('%s opens from %s and goes back to it', (inner, outer) => {
	expect(enterKind({ ...link, from: outer, to: inner, toBack: outer })).toBe('in');
	expect(enterKind({ ...link, from: inner, to: outer, fromBack: outer })).toBe('out');
	// Also when the app does it, as after saving.
	expect(enterKind({ ...goto, from: inner, to: outer, fromBack: outer })).toBe('out');
});

test('the address after "?" says nothing about which screen it is', () => {
	const from = '/routines/a/add';
	expect(enterKind({ ...link, from, to: '/exercises/new', toBack: `${from}?x=1` })).toBe('in');
	expect(enterKind({ ...link, from: '/exercises/new', to: from, fromBack: `${from}?x=1` })).toBe(
		'out',
	);
});

test('tabs are side by side, and any of them is behind the other screens', () => {
	expect(enterKind({ ...link, from: '/', to: '/nutrition' })).toBe('fade');
	expect(enterKind({ type: 'popstate', delta: -1, from: '/workout', to: '/' })).toBe('fade');
	const from = '/history/past';
	expect(enterKind({ ...link, from, fromBack: '/history', to: '/nutrition' })).toBe('out');
	expect(enterKind({ ...link, from: '/history', fromBack: '/workout', to: '/' })).toBe('out');
});

test('a link to a screen that goes back elsewhere still opens it', () => {
	const from = '/exercises/a/progress';
	const back = { fromBack: '/exercises/a', toBack: '/history' };
	expect(enterKind({ ...link, ...back, from, to: '/history/past' })).toBe('in');
});

test('the buttons of the browser say the way themselves', () => {
	const between = { from: '/history/past', to: '/exercises/a/progress', fromBack: '/history' };
	expect(enterKind({ ...between, type: 'popstate', delta: -1 })).toBe('out');
	expect(enterKind({ ...between, type: 'popstate', delta: 1 })).toBe('in');
});

test('going back in the browser to the screen behind comes from the left', () => {
	const at = { from: '/history', to: '/history/past', toBack: '/history' };
	expect(enterKind({ ...at, type: 'popstate', delta: -1 })).toBe('out');
});

test('a screen replaced by what was made in it only fades', () => {
	const from = '/exercises/new';
	const back = { fromBack: '/exercises', toBack: '/exercises' };
	expect(enterKind({ ...goto, ...back, from, to: '/exercises/a' })).toBe('fade');
});

test('a change of the same screen is not a new screen', () => {
	expect(enterKind({ ...link, from: '/exercises/new', to: '/exercises/new' })).toBeNull();
});
