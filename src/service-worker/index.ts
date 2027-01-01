import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';
import { self } from '$app/service-worker';
import { REST_TAG, readNotice } from '../lib/workout/rest-notice';
import { route } from './route';

const PREFIX = 'gymdrn-';
const CACHE = `${PREFIX}${version}`;
const SHELL = '/';

// `_headers` configures the host and is never served, so caching it would fail the install.
const FILES = [...immutable, ...assets]
	.map((file) => new URL(file.path, self.location.origin).pathname)
	.filter((path) => !path.endsWith('/_headers'));
const KNOWN = new Set(FILES);

self.addEventListener('install', (event) => {
	event.waitUntil(
		caches
			.open(CACHE)
			.then((cache) => cache.addAll([new Request(SHELL, { cache: 'reload' }), ...FILES])),
	);
});

// Old files go only once no open page can still ask for them.
self.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(
					keys
						.filter((key) => key.startsWith(PREFIX) && key !== CACHE)
						.map((key) => caches.delete(key)),
				),
			),
	);
});

self.addEventListener('fetch', (event) => {
	const { request } = event;
	const url = new URL(request.url);
	if (url.origin !== self.location.origin) return;

	const kind = route(request.method, request.mode, url.pathname, KNOWN);
	if (kind === 'network') return;

	const key = kind === 'shell' ? SHELL : url.pathname;
	event.respondWith(
		caches
			.open(CACHE)
			.then((cache) => cache.match(key))
			.then((hit) => hit ?? fetch(request)),
	);
});

// The rest ended. Only the time of it came from the server: the text was already on the phone.
self.addEventListener('push', (event) => {
	event.waitUntil(
		readNotice().then(({ title, body }) =>
			self.registration.showNotification(title, { body, tag: REST_TAG, icon: '/icon-192.png' }),
		),
	);
});

self.addEventListener('notificationclick', (event) => {
	event.notification.close();
	event.waitUntil(
		self.clients
			.matchAll({ type: 'window', includeUncontrolled: true })
			.then(([open]) => (open ? open.focus() : self.clients.openWindow('/workout'))),
	);
});
