import type { Env } from './accounts';

/** Later than this, the next set has probably started. */
const LATE_MS = 10_000;
/** How long the push service keeps trying a phone with no signal. */
const TTL_SECONDS = 30;
const JWT_SECONDS = 3600;
/** An older number than the last one by more than this is a clock put back, not a late request. */
const REORDER_MS = 60_000;

const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' };

interface Subscription {
	endpoint: string;
	/** This app's address: push services want to know who sends. */
	sender: string;
}

interface Rest {
	/** 0 when nothing is waiting. */
	at: number;
	order: number;
}

type Action =
	| { do: 'key' }
	| ({ do: 'register' } & Subscription)
	| { do: 'set'; inMs: number | null; order: number }
	| { do: 'forget' };

function base64Url(bytes: Uint8Array): string {
	return btoa(String.fromCharCode(...bytes))
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replaceAll('=', '');
}

/**
 * Tells one signed-in phone that its rest is over, even when it is locked. It keeps what it needs by
 * itself: the phone's push address, the keys made for it, and the alarm.
 *
 * The push is empty. The phone wrote the text to show, so no exercise ever goes through here.
 */
export class RestAlert {
	private readonly storage: DurableObjectStorage;

	constructor(state: DurableObjectState) {
		this.storage = state.storage;
	}

	async fetch(request: Request): Promise<Response> {
		const action = (await request.json()) as Action;
		if (action.do === 'key') {
			return Response.json({ key: base64Url(await this.publicKey(await this.privateKey())) });
		}
		if (action.do === 'register') {
			const { endpoint, sender } = action;
			// The phone counts on starting with nothing waiting.
			await this.storage.deleteAlarm();
			await this.storage.delete('rest');
			await this.storage.put('subscription', { endpoint, sender } satisfies Subscription);
			return new Response(null, { status: 204 });
		}
		if (action.do === 'set') return this.set(action.inMs, action.order);
		await this.storage.deleteAlarm();
		await this.storage.deleteAll();
		return new Response(null, { status: 204 });
	}

	async alarm(): Promise<void> {
		const rest = await this.storage.get<Rest>('rest');
		const subscription = await this.storage.get<Subscription>('subscription');
		if (!rest?.at || !subscription || Date.now() - rest.at > LATE_MS) return;
		const { endpoint, sender } = subscription;
		const response = await fetch(endpoint, {
			method: 'POST',
			headers: {
				Authorization: await this.authorization(new URL(endpoint).origin, sender),
				TTL: String(TTL_SECONDS),
				Urgency: 'high',
				Topic: 'rest',
			},
		});
		if (response.ok) return;
		// Unknown there, or made for another key: the phone registers again at its next rest.
		if ([401, 403, 404, 410].includes(response.status)) {
			await this.storage.delete('subscription');
			return;
		}
		console.error(`Push refused: ${response.status}`);
		// Failing makes Cloudflare ring again in 2 seconds.
		if (response.status === 429 || response.status >= 500)
			throw new Error('Push service in trouble');
	}

	private async set(inMs: number | null, order: number): Promise<Response> {
		if (!(await this.storage.get('subscription'))) return new Response(null, { status: 404 });
		const last = await this.storage.get<Rest>('rest');
		const isLate = !!last && order <= last.order && last.order - order < REORDER_MS;
		if (!isLate) {
			const at = inMs === null ? 0 : Date.now() + inMs;
			await this.storage.put('rest', { at, order } satisfies Rest);
			if (at) await this.storage.setAlarm(at);
			else await this.storage.deleteAlarm();
		}
		return new Response(null, { status: 204 });
	}

	private async privateKey(): Promise<JsonWebKey> {
		const kept = await this.storage.get<JsonWebKey>('key');
		if (kept) return kept;
		const pair = (await crypto.subtle.generateKey(ECDSA, true, [
			'sign',
			'verify',
		])) as CryptoKeyPair;
		const made = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey;
		await this.storage.put('key', made);
		return made;
	}

	private async publicKey({ kty, crv, x, y }: JsonWebKey): Promise<Uint8Array> {
		const key = await crypto.subtle.importKey('jwk', { kty, crv, x, y }, ECDSA, true, ['verify']);
		return new Uint8Array((await crypto.subtle.exportKey('raw', key)) as ArrayBuffer);
	}

	/** Proves to the push service that this is the server the phone subscribed to (RFC 8292). */
	private async authorization(audience: string, sender: string): Promise<string> {
		const jwk = await this.privateKey();
		const encode = (value: object) => base64Url(new TextEncoder().encode(JSON.stringify(value)));
		const claims = {
			aud: audience,
			exp: Math.floor(Date.now() / 1000) + JWT_SECONDS,
			sub: sender,
		};
		const text = `${encode({ typ: 'JWT', alg: 'ES256' })}.${encode(claims)}`;
		const key = await crypto.subtle.importKey('jwk', jwk, ECDSA, false, ['sign']);
		const signature = await crypto.subtle.sign(
			{ name: 'ECDSA', hash: 'SHA-256' },
			key,
			new TextEncoder().encode(text),
		);
		const publicKey = base64Url(await this.publicKey(jwk));
		return `vapid t=${text}.${base64Url(new Uint8Array(signature))}, k=${publicKey}`;
	}
}

export function askRestAlert(env: Env, sessionId: string, action: Action): Promise<Response> {
	const phone = env.REST_ALERTS.get(env.REST_ALERTS.idFromName(sessionId));
	return phone.fetch('https://rest-alert/', { method: 'POST', body: JSON.stringify(action) });
}

/** For a session that ended. Ending it must work even when this doesn't. */
export async function forgetRestAlert(env: Env, sessionId: string): Promise<void> {
	try {
		await askRestAlert(env, sessionId, { do: 'forget' });
	} catch (error) {
		console.error(error);
	}
}
