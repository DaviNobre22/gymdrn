export type EnterKind = 'in' | 'out' | 'fade';

const TABS = new Set(['/', '/exercises', '/history', '/settings']);

function depth(path: string): number {
	if (TABS.has(path)) return 0;
	// People opens from Account rather than from Settings directly.
	if (path === '/settings/people') return 3;
	return path.split('/').filter(Boolean).length;
}

export function enterKind(from: string, to: string): EnterKind | null {
	if (from === to) return null;
	const delta = depth(to) - depth(from);
	if (delta > 0) return 'in';
	if (delta < 0) return 'out';
	return 'fade';
}
