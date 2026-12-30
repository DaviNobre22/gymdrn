export type PageLang = 'en' | 'pt';

interface Copy {
	connectTitle: (app: string) => string;
	typeNumber: string;
	goodFor: string;
	onPhone: string;
	steps: readonly [string, string, string];
	waiting: string;
	cancel: string;
	done: (app: string) => string;
	back: (app: string) => string;
	expired: string;
	newNumber: string;
	unknownTitle: string;
	unknownBody: string;
	tooManyTitle: string;
	tooManyBody: string;
	noJs: string;
}

const COPY: Record<PageLang, Copy> = {
	en: {
		connectTitle: (app) => `Connect ${app} to gymdrn`,
		typeNumber: 'Type this number in gymdrn',
		goodFor: 'Good for 5 minutes',
		onPhone: 'On your phone',
		steps: [
			'Open gymdrn, then Settings',
			'Tap AI agents',
			'Tap Connect an agent and type the number',
		],
		waiting: 'Waiting for you to approve. Keep this page open.',
		cancel: 'Cancel',
		done: (app) => `Done. You can go back to ${app}.`,
		back: (app) => `Back to ${app}`,
		expired: 'This number ran out.',
		newNumber: 'Get a new number',
		unknownTitle: 'This app can’t connect',
		unknownBody: 'gymdrn connects only to Claude, Claude Code and ChatGPT. Nothing was shared.',
		tooManyTitle: 'Too many tries',
		tooManyBody: 'Wait 15 minutes and try again.',
		noJs: 'Turn on JavaScript to continue.',
	},
	pt: {
		connectTitle: (app) => `Conectar o ${app} ao gymdrn`,
		typeNumber: 'Digite este número no gymdrn',
		goodFor: 'Vale por 5 minutos',
		onPhone: 'No seu celular',
		steps: [
			'Abra o gymdrn e vá em Ajustes',
			'Toque em Agentes de IA',
			'Toque em Conectar um agente e digite o número',
		],
		waiting: 'Esperando você aprovar. Deixe esta página aberta.',
		cancel: 'Cancelar',
		done: (app) => `Pronto. Você já pode voltar para o ${app}.`,
		back: (app) => `Voltar para o ${app}`,
		expired: 'Este número venceu.',
		newNumber: 'Gerar outro número',
		unknownTitle: 'Este app não pode se conectar',
		unknownBody:
			'O gymdrn só se conecta ao Claude, ao Claude Code e ao ChatGPT. Nada foi compartilhado.',
		tooManyTitle: 'Tentativas demais',
		tooManyBody: 'Espere 15 minutos e tente de novo.',
		noJs: 'Ative o JavaScript para continuar.',
	},
};

const STYLES = `@font-face{font-family:"Geist";src:url("/fonts/geist-latin-1.woff2") format("woff2");font-weight:100 900;font-display:swap}
:root{color-scheme:light dark;--ground:light-dark(#f4f4f5,#0b0b0c);--surface:light-dark(#ffffff,#18181a);--fill:light-dark(#ececee,#29292c);--fill-press:light-dark(#dcdce0,#37373b);--ink:light-dark(#111113,#f5f5f6);--ink-2:light-dark(#55555c,#adadb6);--primary:light-dark(#111113,#f5f5f6);--on-primary:light-dark(#ffffff,#111113);--radius-control:12px;--radius-card:16px;--font-sans:"Geist",system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
*,*::before,*::after{box-sizing:border-box;margin:0}
[hidden]{display:none!important}
html{color-scheme:light dark}
body{background:var(--ground);color:var(--ink);font-family:var(--font-sans);-webkit-font-smoothing:antialiased;min-height:100dvh}
main{width:100%;max-width:28rem;min-height:100dvh;margin:0 auto;padding:1.5rem 1rem 2rem;display:flex;flex-direction:column;gap:1.25rem}
h1{font-size:1.875rem;line-height:1.15;letter-spacing:-0.025em;font-weight:700;overflow-wrap:break-word}
h2{font-size:1.125rem;line-height:1.25;letter-spacing:-0.02em;font-weight:600}
p{font-size:1rem;line-height:1.5}
.muted{color:var(--ink-2)}
.small{font-size:0.875rem;line-height:1.45}
.center{text-align:center}
.card{background:var(--surface);border-radius:var(--radius-card);padding:1rem;display:flex;flex-direction:column;gap:0.5rem}
.num{font-size:clamp(2.5rem,14vw,3.25rem);line-height:1.1;font-weight:700;letter-spacing:0.02em;font-variant-numeric:tabular-nums;text-align:center;padding:0.5rem 0 0.125rem;white-space:nowrap}
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
ol{padding-inline-start:1.25rem;display:flex;flex-direction:column;gap:0.375rem;font-size:1rem;line-height:1.5}
.actions{margin-top:auto;display:flex;flex-direction:column;gap:0.75rem}
.btn{min-height:3rem;width:100%;border:0;border-radius:var(--radius-control);background:var(--fill);color:var(--ink);font-family:inherit;font-weight:600;font-size:1rem;display:grid;place-items:center;text-decoration:none;cursor:pointer;padding:0 1rem}
.btn:active{background:var(--fill-press)}
.btn:disabled{opacity:0.6;cursor:default}
.btn-primary{background:var(--primary);color:var(--on-primary)}
:focus-visible{outline:2px solid var(--ink);outline-offset:2px}`;

const POLL_SCRIPT = `(() => {
	const numberCard = document.getElementById('number-card');
	const stepsCard = document.getElementById('steps-card');
	const statusMsg = document.getElementById('status-msg');
	const backLink = document.getElementById('back-link');
	const cancelBtn = document.getElementById('cancel-btn');
	const reloadBtn = document.getElementById('reload-btn');
	if (!numberCard || !stepsCard || !statusMsg || !backLink || !cancelBtn || !reloadBtn) return;

	let timer = 0;
	let stopped = false;
	let inFlight = false;
	let cancelling = false;
	let cancelHadFocus = false;

	const safeLocation = (url) => {
		try {
			const parsed = new URL(url);
			return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
		} catch {
			return null;
		}
	};

	const stop = () => {
		stopped = true;
		clearTimeout(timer);
	};

	const shouldMoveFocus = () =>
		document.activeElement === cancelBtn ||
		(cancelHadFocus && document.activeElement === document.body);

	const showExpired = () => {
		const moveFocus = shouldMoveFocus();
		stop();
		numberCard.hidden = true;
		stepsCard.hidden = true;
		cancelBtn.hidden = true;
		statusMsg.className = 'card';
		statusMsg.textContent = statusMsg.dataset.expired ?? '';
		reloadBtn.hidden = false;
		if (moveFocus) reloadBtn.focus();
	};

	const showDone = (locationUrl) => {
		const href = safeLocation(locationUrl);
		if (!href) {
			showExpired();
			return;
		}
		const moveFocus = shouldMoveFocus();
		stop();
		numberCard.hidden = true;
		stepsCard.hidden = true;
		cancelBtn.hidden = true;
		statusMsg.className = '';
		statusMsg.textContent = statusMsg.dataset.done ?? '';
		backLink.setAttribute('href', href);
		backLink.hidden = false;
		if (moveFocus) backLink.focus();
		window.location.assign(href);
	};

	const handle = (data) => {
		if (stopped || !data || typeof data !== 'object') return;
		if (data.state === 'done' && typeof data.location === 'string') {
			showDone(data.location);
		} else if (data.state === 'expired') {
			showExpired();
		}
	};

	const schedule = () => {
		clearTimeout(timer);
		if (!stopped && !cancelling && document.visibilityState === 'visible') {
			timer = setTimeout(poll, 3000);
		}
	};

	const poll = async () => {
		if (stopped || inFlight || cancelling || document.visibilityState !== 'visible') return;
		clearTimeout(timer);
		inFlight = true;
		try {
			const response = await fetch('/api/oauth/authorize/status' + window.location.search, {
				method: 'POST',
				credentials: 'same-origin',
				signal: AbortSignal.timeout(10_000),
			});
			if (response.ok) {
				const data = await response.json();
				if (!cancelling) handle(data);
			}
		} catch {
			// Keep polling on transient failures.
		} finally {
			inFlight = false;
			schedule();
		}
	};

	cancelBtn.addEventListener('click', async () => {
		if (stopped || cancelling) return;
		cancelling = true;
		cancelHadFocus = document.activeElement === cancelBtn;
		cancelBtn.disabled = true;
		clearTimeout(timer);
		try {
			const response = await fetch('/api/oauth/authorize/cancel' + window.location.search, {
				method: 'POST',
				credentials: 'same-origin',
				signal: AbortSignal.timeout(10_000),
			});
			if (response.ok) {
				handle(await response.json());
				if (stopped) return;
			}
		} catch {
			// Let the user try again.
		}
		cancelling = false;
		cancelHadFocus = false;
		if (stopped) return;
		cancelBtn.disabled = false;
		schedule();
	});

	reloadBtn.addEventListener('click', () => {
		window.location.reload();
	});

	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') poll();
		else clearTimeout(timer);
	});

	const start = () => {
		if (document.visibilityState === 'visible') poll();
	};
	if (document.readyState === 'complete') start();
	else window.addEventListener('load', start, { once: true });
})();`;

export function pageLang(header: string | undefined): PageLang {
	if (!header) return 'en';
	const first = header.split(',')[0]?.split(';')[0]?.trim().toLowerCase() ?? '';
	return first === 'pt' || first.startsWith('pt-') ? 'pt' : 'en';
}

function escapeHtml(value: string): string {
	return value
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');
}

function makeNonce(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	return btoa(String.fromCharCode(...bytes))
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replaceAll('=', '');
}

function htmlResponse(
	lang: PageLang,
	title: string,
	body: string,
	status: 200 | 400 | 429,
	options: { script?: boolean; extraHeaders?: Record<string, string> } = {},
): Response {
	const nonce = makeNonce();
	const csp = [
		"default-src 'none'",
		`style-src 'nonce-${nonce}'`,
		`script-src 'nonce-${nonce}'`,
		"connect-src 'self'",
		"font-src 'self'",
		"img-src 'self'",
		"base-uri 'none'",
		"form-action 'none'",
		"frame-ancestors 'none'",
	].join('; ');
	const scriptTag = options.script ? `<script nonce="${nonce}">${POLL_SCRIPT}</script>` : '';
	const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style nonce="${nonce}">${STYLES}</style></head><body><main>${body}</main>${scriptTag}</body></html>`;
	return new Response(html, {
		status,
		headers: {
			'Content-Type': 'text/html; charset=utf-8',
			'Cache-Control': 'no-store',
			'Referrer-Policy': 'same-origin',
			'X-Content-Type-Options': 'nosniff',
			'Content-Security-Policy': csp,
			...options.extraHeaders,
		},
	});
}

export function authorizePage(
	lang: PageLang,
	appName: string,
	number: string,
	setCookie: string | null,
): Response {
	const t = COPY[lang];
	const title = t.connectTitle(appName);
	const display = `${number.slice(0, 3)} ${number.slice(3)}`;
	const spoken = number.split('').join(' ');
	const steps = t.steps.map((step) => `<li>${escapeHtml(step)}</li>`).join('');
	const body = [
		`<h1>${escapeHtml(title)}</h1>`,
		`<section class="card" id="number-card"><p class="muted center">${escapeHtml(t.typeNumber)}</p><div class="num"><span aria-hidden="true">${escapeHtml(display)}</span><span class="sr-only">${escapeHtml(spoken)}</span></div><p class="muted small center">${escapeHtml(t.goodFor)}</p></section>`,
		`<section class="card" id="steps-card"><h2>${escapeHtml(t.onPhone)}</h2><ol>${steps}</ol></section>`,
		`<p class="muted small" id="status-msg" role="status" data-expired="${escapeHtml(t.expired)}" data-done="${escapeHtml(t.done(appName))}">${escapeHtml(t.waiting)}</p>`,
		`<noscript><div class="card"><p>${escapeHtml(t.noJs)}</p></div></noscript>`,
		`<div class="actions"><a class="btn btn-primary" id="back-link" href="/" hidden>${escapeHtml(t.back(appName))}</a><button class="btn btn-primary" id="reload-btn" type="button" hidden>${escapeHtml(t.newNumber)}</button><button class="btn" id="cancel-btn" type="button">${escapeHtml(t.cancel)}</button></div>`,
	].join('');
	return htmlResponse(lang, title, body, 200, {
		script: true,
		extraHeaders: setCookie ? { 'Set-Cookie': setCookie } : undefined,
	});
}

export function unknownAppPage(lang: PageLang): Response {
	const t = COPY[lang];
	const body = `<h1>${escapeHtml(t.unknownTitle)}</h1><p class="muted">${escapeHtml(t.unknownBody)}</p>`;
	return htmlResponse(lang, t.unknownTitle, body, 400);
}

export function tooManyPage(lang: PageLang, retryAfter: number): Response {
	const t = COPY[lang];
	const body = `<h1>${escapeHtml(t.tooManyTitle)}</h1><p class="muted">${escapeHtml(t.tooManyBody)}</p>`;
	return htmlResponse(lang, t.tooManyTitle, body, 429, {
		extraHeaders: { 'Retry-After': String(retryAfter) },
	});
}
