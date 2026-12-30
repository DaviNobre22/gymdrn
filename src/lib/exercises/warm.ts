import type { Language } from '#lib/i18n/language.ts';
import { preloadCode } from '$app/navigation';

const IDLE_MS = 300;

/** Gets the screen at `path` and its list ready while nothing else happens. Returns how to stop. */
export function warmPicker(
	path: Parameters<typeof preloadCode>[0],
	language: Language,
): () => void {
	const timer = setTimeout(async () => {
		try {
			const [{ loadPicker }, { createSearch }] = await Promise.all([
				import('./picker.ts'),
				import('./search.ts'),
				preloadCode(path),
			]);
			createSearch((await loadPicker()).exercises, language);
		} catch {
			// The screen loads them itself, and says so if it can't.
		}
	}, IDLE_MS);
	return () => clearTimeout(timer);
}
