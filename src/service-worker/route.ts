export type Source = 'network' | 'shell' | 'file';

/** Where a request is answered from. The API always goes to the network, so sync never sees stale data. */
export function route(
	method: string,
	mode: string,
	pathname: string,
	files: ReadonlySet<string>,
): Source {
	if (method !== 'GET' || pathname === '/api' || pathname.startsWith('/api/')) return 'network';
	if (files.has(pathname)) return 'file';
	return mode === 'navigate' ? 'shell' : 'network';
}
