import { untrack } from 'svelte';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { readSetting, removeSetting, writeSetting } from '#lib/storage.ts';
import type { RestAlertKey, RestAlertTime } from '#lib/sync/protocol.ts';
import { sync } from '#lib/sync/sync.svelte.ts';
import { rest } from './rest.svelte.ts';
import { keepNotice, REST_TAG } from './rest-notice.ts';
import { workoutStore } from './store.svelte.ts';

/** Also read by `sync/start.ts`, which loads this file only when it is on. */
const KEY = 'restPush';
/** Several taps on "15 seconds more" are one request. */
const SETTLE_MS = 400;
/** With the app open, the push is cancelled this long before the end: the app itself alerts. */
const HANDOVER_MS = 3000;
/** A phone that can't reach its push service may never answer. */
const SUBSCRIBE_MS = 15_000;
const RETRY_MS = 3000;
const MAX_RETRIES = 3;

export type TurnOnResult = 'on' | 'signed-out' | 'unsupported' | 'blocked' | 'failed';

let isOn = $state(readSetting(KEY) === 'on');
let started = false;
/**
 * When the server thinks the rest ends. 0 when it surely waits for nothing, and `null` when that isn't
 * known: the app was just opened, or a request failed and may still have arrived.
 */
let sentAt: number | null = null;
let retries = 0;
let forgetting: Promise<unknown> = Promise.resolve();
let lastOrder = 0;
let settling: ReturnType<typeof setTimeout> | undefined;
let handover: ReturnType<typeof setTimeout> | undefined;

function wantedAt(): number {
	const left = rest.endsAt - Date.now();
	if (left <= 0) return 0;
	return document.visibilityState === 'visible' && left <= HANDOVER_MS ? 0 : rest.endsAt;
}

async function send(at: number) {
	lastOrder = Math.max(Date.now(), lastOrder + 1);
	const body: RestAlertTime = {
		inMs: at === 0 ? null : Math.max(0, at - Date.now()),
		order: lastOrder,
	};
	return sync.call('PUT', '/api/rest-alert', body);
}

/** Tells the server when the rest ends, if it doesn't know yet. The screen never waits for this. */
async function update(): Promise<void> {
	clearTimeout(settling);
	if (!isOn) return;
	const at = wantedAt();
	// One that already rang has nothing to cancel.
	if (at === 0 && sentAt !== null && sentAt <= Date.now()) sentAt = 0;
	if (at === sentAt) return;
	sentAt = at;
	let result = await send(at);
	// The push service forgot this phone.
	if (!result.ok && result.error === 'missing') {
		if (at === 0) return;
		// Registering takes a while: the rest may have been skipped since.
		if ((await subscribe()) && sentAt === at) result = await send(at);
	}
	if (result.ok || sentAt !== at) return;
	sentAt = null;
	if (result.error !== 'session' && retries++ < MAX_RETRIES) {
		settling = setTimeout(update, RETRY_MS);
	}
}

function plan(): void {
	retries = 0;
	clearTimeout(settling);
	clearTimeout(handover);
	settling = setTimeout(update, SETTLE_MS);
	const left = rest.endsAt - Date.now();
	if (left > HANDOVER_MS) handover = setTimeout(update, left - HANDOVER_MS);
}

async function closeNotices(): Promise<void> {
	const registration = await navigator.serviceWorker.getRegistration();
	for (const notice of (await registration?.getNotifications({ tag: REST_TAG })) ?? []) {
		notice.close();
	}
}

function onVisibility(): void {
	// At once: a locked phone soon stops the page.
	void update();
	if (document.visibilityState !== 'visible') return;
	plan();
	void closeNotices().catch(() => {});
}

function writeNotice(): void {
	const { workout } = i18n.messages;
	const { current } = workoutStore;
	const name = current && workoutStore.exercisesById[current.exerciseId]?.[i18n.language];
	const body = name ? `${name} · ${workout.dock.setOf(current.index + 1, current.count)}` : '';
	void keepNotice({ title: workout.dock.over, body }).catch(() => {});
}

export function startRestPush(): void {
	if (started) return;
	started = true;
	$effect.root(() => {
		$effect(() => {
			if (isOn && rest.endsAt > 0) writeNotice();
		});
		$effect(() => {
			void rest.endsAt;
			if (isOn) untrack(plan);
		});
	});
	document.addEventListener('visibilitychange', onVisibility);
	addEventListener('online', plan);
}

async function subscribe(): Promise<boolean> {
	try {
		const answer = await sync.call('GET', '/api/rest-alert/key');
		if (!answer.ok) return false;
		const { key } = answer.data as RestAlertKey;
		const registration = await navigator.serviceWorker.getRegistration();
		if (!registration) return false;
		// One made with another key can't be used, and stops a new one from being made.
		await (await registration.pushManager.getSubscription())?.unsubscribe();
		const { endpoint } = await Promise.race([
			registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }),
			new Promise<never>((_, reject) => setTimeout(reject, SUBSCRIBE_MS)),
		]);
		return (await sync.call('PUT', '/api/rest-alert/phone', { endpoint })).ok;
	} catch {
		return false;
	}
}

export const restPush = {
	/** Also false when the person signed out, or took the permission away in the phone's settings. */
	get on(): boolean {
		return isOn && !!sync.status?.account && Notification.permission === 'granted';
	},

	/** Call it straight from a tap: phones only ask for permission then. */
	async turnOn(): Promise<TurnOnResult> {
		if (!('PushManager' in window && 'Notification' in window)) return 'unsupported';
		if (!sync.status?.account) return 'signed-out';
		if ((await Notification.requestPermission()) !== 'granted') return 'blocked';
		// Or it could arrive after the new registration, and undo it.
		await forgetting;
		if (!(await subscribe())) return 'failed';
		sentAt = 0;
		isOn = true;
		writeSetting(KEY, 'on');
		startRestPush();
		return 'on';
	},

	/** Works with no signal: with the subscription gone, the server has nowhere to send. */
	async turnOff(): Promise<void> {
		isOn = false;
		removeSetting(KEY);
		clearTimeout(settling);
		clearTimeout(handover);
		forgetting = sync.call('DELETE', '/api/rest-alert/phone');
		const registration = await navigator.serviceWorker.getRegistration();
		await (await registration?.pushManager.getSubscription())?.unsubscribe();
	},
};
