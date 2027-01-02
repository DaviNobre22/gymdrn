/** Runs at once, when the day ends and when the app comes back: a sleeping phone runs no timers. */
export function watchDay(run: () => unknown): () => void {
	let midnight: ReturnType<typeof setTimeout>;
	const wait = () => {
		const now = new Date();
		const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
		midnight = setTimeout(() => {
			run();
			wait();
		}, next.getTime() - now.getTime());
	};
	const onVisible = () => {
		if (document.visibilityState === 'visible') run();
	};
	run();
	wait();
	document.addEventListener('visibilitychange', onVisible);
	return () => {
		clearTimeout(midnight);
		document.removeEventListener('visibilitychange', onVisible);
	};
}
