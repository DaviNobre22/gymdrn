export function readSetting(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

export function writeSetting(key: string, value: string): void {
	try {
		if (value === 'system') localStorage.removeItem(key);
		else localStorage.setItem(key, value);
	} catch {
		// Settings still apply in memory when storage is blocked.
	}
}
