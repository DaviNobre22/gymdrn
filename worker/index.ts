import { Hono } from 'hono';

const app = new Hono<{ Bindings: { ASSETS: Fetcher } }>();

app.get('/api/health', (c) => c.json({ ok: true }));
app.all('/api/*', (c) => c.notFound());

// Only requests that match no file get here. Page addresses open the app; anything else is missing.
app.get('/_app/*', (c) => c.notFound());
app.get('*', (c) =>
	c.req.header('Sec-Fetch-Mode') === 'navigate'
		? c.env.ASSETS.fetch(new URL('/', c.req.url))
		: c.notFound(),
);

export default app;
