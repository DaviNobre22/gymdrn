import { expect } from 'vitest';
import { newToken, type Server } from './server';

export const ORIGIN = 'https://gymdrn.test';
export const RESOURCE = `${ORIGIN}/mcp`;

export const CLAUDE = {
	client_id: 'https://claude.ai/oauth/some-document',
	redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
};
export const CLAUDE_CODE = {
	client_id: 'https://claude.ai/oauth/claude-code-client-metadata',
	redirect_uri: 'http://localhost:3118/callback',
};
export const CHATGPT = {
	client_id: 'https://chatgpt.com/oauth/client.json',
	redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
};

export interface Tokens {
	access_token: string;
	token_type: string;
	expires_in: number;
	refresh_token: string;
}
export type Status = { state: 'waiting' | 'expired' } | { state: 'done'; location: string };

const encoder = new TextEncoder();
let addresses = 0;
const freshAddress = () => `203.0.${addresses >> 8}.${addresses++ & 255}`;

export async function challengeOf(verifier: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', encoder.encode(verifier));
	return Buffer.from(digest).toString('base64url');
}

/** A browser, with its cookies, on the page an agent opened. */
export async function openPage(
	server: Server,
	app: { client_id: string; redirect_uri: string } = CLAUDE,
	more: Record<string, string | null> = {},
	address = freshAddress(),
) {
	const verifier = newToken();
	const params = new URLSearchParams({
		response_type: 'code',
		...app,
		code_challenge: await challengeOf(verifier),
		code_challenge_method: 'S256',
		state: 'st&te=1',
		resource: RESOURCE,
	});
	for (const [name, value] of Object.entries(more)) {
		if (value === null) params.delete(name);
		else params.set(name, value);
	}
	return browse(server, `?${params}`, { app, verifier, address });
}

export async function browse(
	server: Server,
	query: string,
	{
		app = CLAUDE,
		verifier = '',
		address = freshAddress(),
	}: { app?: typeof CLAUDE; verifier?: string; address?: string } = {},
) {
	const cookies = new Map<string, string>();
	const request = async (method: string, path: string, headers: Record<string, string> = {}) => {
		const response = await server.app.request(
			`${ORIGIN}${path}`,
			{
				method,
				headers: {
					'CF-Connecting-IP': address,
					Cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
					...headers,
				},
			},
			server.env,
			server.ctx,
		);
		for (const cookie of response.headers.getSetCookie()) {
			const [pair = ''] = cookie.split(';');
			const at = pair.indexOf('=');
			cookies.set(pair.slice(0, at), pair.slice(at + 1));
		}
		return response;
	};
	const load = (headers?: Record<string, string>) =>
		request('GET', `/api/oauth/authorize${query}`, headers);
	const response = await load();
	const html = await response.clone().text();
	const ask = async (action: 'status' | 'cancel', headers?: Record<string, string>) => {
		const answer = await request('POST', `/api/oauth/authorize/${action}${query}`, headers);
		expect(answer.status).toBe(200);
		expect(answer.headers.get('Cache-Control')).toBe('no-store');
		return (await answer.json()) as Status;
	};
	return {
		app,
		verifier,
		cookies,
		response,
		html,
		number: numberOn(html),
		load,
		request,
		query,
		status: () => ask('status'),
		cancel: () => ask('cancel'),
		/** Where the page goes once it is over. */
		async location(): Promise<URL> {
			const status = await ask('status');
			if (status.state !== 'done') throw new Error(`The page is ${status.state}`);
			return new URL(status.location);
		},
	};
}
export type Browser = Awaited<ReturnType<typeof openPage>>;

export function numberOn(html: string): string {
	return />(\d{3})\s(\d{3})</.exec(html)?.slice(1).join('') ?? '';
}

export function appApi(server: Server, token: string) {
	const call = (method: string, path: string, body?: unknown) =>
		server.call(method, path, { token, body });
	return {
		look: (number: string) => call('POST', '/api/agents/requests', { number }),
		answer: (id: string, answer: 'approve' | 'refuse', body?: unknown) =>
			call('POST', `/api/agents/requests/${id}/${answer}`, body),
		list: async () => {
			const response = await call('GET', '/api/agents');
			expect(response.status).toBe(200);
			return (await response.json()) as {
				id: string;
				name: string;
				createdAt: number;
				lastSeenAt: number;
				canWrite: boolean;
			}[];
		},
		end: (id: string) => call('DELETE', `/api/agents/${id}`),
		async approve(number: string, body?: unknown) {
			const response = await call('POST', '/api/agents/requests', { number });
			expect(response.status).toBe(200);
			const { id } = (await response.json()) as { id: string };
			expect((await call('POST', `/api/agents/requests/${id}/approve`, body)).status).toBe(204);
			return id;
		},
	};
}

export const token = (server: Server, body: Record<string, string>, address = '160.79.104.1') =>
	server.app.request(
		`${ORIGIN}/api/oauth/token`,
		{
			method: 'POST',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded',
				'CF-Connecting-IP': address,
			},
			body: new URLSearchParams(body).toString(),
		},
		server.env,
		server.ctx,
	);

export const exchange = (
	server: Server,
	browser: Browser,
	code: string,
	more: Record<string, string> = {},
) =>
	token(server, {
		grant_type: 'authorization_code',
		code,
		...browser.app,
		code_verifier: browser.verifier,
		resource: RESOURCE,
		...more,
	});

export const renew = (
	server: Server,
	refresh_token: string,
	{ client_id } = CLAUDE,
	more: Record<string, string> = {},
) => token(server, { grant_type: 'refresh_token', refresh_token, client_id, ...more });

/** From nothing to an agent that works. */
export async function connect(
	server: Server,
	phone: string,
	app = CLAUDE,
	approval?: unknown,
): Promise<Tokens> {
	const browser = await openPage(server, app);
	await appApi(server, phone).approve(browser.number, approval);
	const code = (await browser.location()).searchParams.get('code') ?? '';
	const response = await exchange(server, browser, code);
	expect(response.status).toBe(200);
	return (await response.json()) as Tokens;
}

export async function mcp(
	server: Server,
	access: string | null,
	method = 'tools/list',
	params = {},
) {
	return server.app.request(
		RESOURCE,
		{
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				Accept: 'application/json, text/event-stream',
				...(access ? { Authorization: `Bearer ${access}` } : {}),
			},
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
		},
		server.env,
		server.ctx,
	);
}
