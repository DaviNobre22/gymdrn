import { RestAlert } from '../rest-alert';

/** Stands for Cloudflare's objects: one `RestAlert` per name, each with its own storage and alarm. */
export function fakeRestAlerts() {
	const objects = new Map<string, { object: RestAlert; alarm: number | null; size(): number }>();

	function open(name: string) {
		const existing = objects.get(name);
		if (existing) return existing;
		const values = new Map<string, unknown>();
		const entry = { alarm: null as number | null, size: () => values.size } as {
			object: RestAlert;
			alarm: number | null;
			size(): number;
		};
		const storage = {
			get: async (key: string) => structuredClone(values.get(key)),
			put: async (key: string, value: unknown) => void values.set(key, structuredClone(value)),
			delete: async (key: string) => values.delete(key),
			deleteAll: async () => values.clear(),
			setAlarm: async (at: number) => {
				entry.alarm = at;
			},
			deleteAlarm: async () => {
				entry.alarm = null;
			},
		};
		entry.object = new RestAlert({ storage } as unknown as DurableObjectState);
		objects.set(name, entry);
		return entry;
	}

	const namespace = {
		idFromName: (name: string) => name,
		get: (name: string) => ({
			fetch: (url: string, init: RequestInit) => open(name).object.fetch(new Request(url, init)),
		}),
	} as unknown as DurableObjectNamespace;

	return {
		namespace,
		/** When each waiting alarm rings. */
		alarms: () => [...objects.values()].flatMap(({ alarm }) => alarm ?? []),
		/** Rings every alarm that is waiting, as Cloudflare does when its time comes. */
		async ring() {
			for (const entry of objects.values()) {
				if (entry.alarm === null) continue;
				entry.alarm = null;
				await entry.object.alarm();
			}
		},
		/** Values kept for every phone together. */
		kept: () => [...objects.values()].reduce((sum, entry) => sum + entry.size(), 0),
		forget: () => objects.clear(),
	};
}
