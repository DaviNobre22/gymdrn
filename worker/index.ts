import { Hono } from 'hono';
import { type Env, registerAccountRoutes } from './accounts';
import { registerAgentRoutes } from './agents';
import { registerMcpRoutes } from './mcp';
import { registerOAuthRoutes } from './oauth';
import { registerRestAlertRoutes } from './rest-alert-routes';
import { registerSyncRoutes } from './sync';

const app = new Hono<{ Bindings: Env }>();

app.use('/api/*', async (c, next) => {
	await next();
	if (c.req.path !== '/api/health') {
		c.header('Cache-Control', 'no-store');
	}
});

app.onError((err, c) => {
	// Drizzle's own message lists the query's values: names, addresses and hashes.
	console.error(err.cause ?? err);
	const headers =
		c.req.path.startsWith('/api/') && c.req.path !== '/api/health'
			? { 'Cache-Control': 'no-store' }
			: undefined;
	return new Response(null, { status: 500, headers });
});

app.get('/api/health', (c) => c.json({ ok: true }));
registerAccountRoutes(app);
registerAgentRoutes(app);
registerOAuthRoutes(app);
registerSyncRoutes(app);
registerMcpRoutes(app);
registerRestAlertRoutes(app);
app.all('/api/*', (c) => c.notFound());

// Only requests that match no file get here. Page addresses open the app; anything else is missing.
app.get('/_app/*', (c) => c.notFound());
app.get('*', (c) =>
	c.req.header('Sec-Fetch-Mode') === 'navigate'
		? c.env.ASSETS.fetch(new URL('/', c.req.url))
		: c.notFound(),
);

export { RestAlert } from './rest-alert';
export default app;
