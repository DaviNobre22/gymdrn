import type { APIRequestContext, Browser } from '@playwright/test';

const CALLBACK = 'http://localhost:3118/callback';
const CLIENT = 'https://claude.ai/oauth/claude-code-client-metadata';
// The pair in the appendix of RFC 7636.
const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

/** Claude Code, asking to connect in a browser of its own. */
export async function startAgent(browser: Browser, request: APIRequestContext, baseURL = '') {
	const context = await browser.newContext({ baseURL, locale: 'en-US' });
	await context.route(`${CALLBACK}*`, (route) =>
		route.fulfill({ contentType: 'text/html', body: '<h1>Back in the agent</h1>' }),
	);
	const page = await context.newPage();
	const query = new URLSearchParams({
		response_type: 'code',
		client_id: CLIENT,
		redirect_uri: CALLBACK,
		code_challenge: CHALLENGE,
		code_challenge_method: 'S256',
		state: crypto.randomUUID(),
	});
	await page.goto(`/api/oauth/authorize?${query}`);
	const number = (await page.getByText(/^\d{3}\s\d{3}$/).innerText()).replace(/\s/g, '');
	const answer = async () => {
		await page.waitForURL(`${CALLBACK}*`);
		return new URL(page.url()).searchParams;
	};
	let token = '';
	return {
		number,
		/** What the browser page tells the agent once the person has answered. */
		answer,
		/** Trades the approval for access, as the agent does. */
		async finish() {
			const response = await request.post('/api/oauth/token', {
				form: {
					grant_type: 'authorization_code',
					code: (await answer()).get('code') ?? '',
					client_id: CLIENT,
					redirect_uri: CALLBACK,
					code_verifier: VERIFIER,
				},
			});
			({ access_token: token } = (await response.json()) as { access_token: string });
		},
		/** The status of asking for the routines. */
		async ask() {
			const response = await request.post('/mcp', {
				headers: {
					Authorization: `Bearer ${token}`,
					Accept: 'application/json, text/event-stream',
					'MCP-Protocol-Version': '2025-11-25',
				},
				data: {
					jsonrpc: '2.0',
					id: 1,
					method: 'tools/call',
					params: { name: 'list_routines', arguments: {} },
				},
			});
			return response.status();
		},
		close: () => context.close(),
	};
}
