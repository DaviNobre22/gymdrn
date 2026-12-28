/** Returns `undefined` when storage is blocked, `null` when the key is missing. */
export function readStored(key: string): string | null | undefined {
	try {
		return localStorage.getItem(key);
	} catch {
		return undefined;
	}
}

export function readSetting(key: string): string | null {
	return readStored(key) ?? null;
}

export function writeSetting(key: string, value: string): void {
	try {
		if (value === 'system') localStorage.removeItem(key);
		else localStorage.setItem(key, value);
	} catch {
		// Settings still apply in memory when storage is blocked.
	}
}

export function removeSetting(key: string): void {
	try {
		localStorage.removeItem(key);
	} catch {
		// Settings still apply in memory when storage is blocked.
	}
}
