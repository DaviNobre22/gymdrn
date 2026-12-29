import type { AccountMessages } from '#lib/i18n/account.ts';
import type { Language } from '#lib/i18n/language.ts';
import type { PhoneStatus } from './engine';
import type { ApiError } from './protocol';
import type { SyncPhase } from './scheduler';

const lastSeenFormatters: Record<Language, Intl.DateTimeFormat> = {
	en: new Intl.DateTimeFormat('en-US', {
		month: 'short',
		day: 'numeric',
		hour: 'numeric',
		minute: '2-digit',
	}),
	pt: new Intl.DateTimeFormat('pt-BR', {
		day: 'numeric',
		month: 'short',
		hour: '2-digit',
		minute: '2-digit',
	}),
};

const expiryFormatters: Record<Language, Intl.DateTimeFormat> = {
	en: new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'long' }),
	pt: new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long' }),
};

export function formatLastSeen(at: number, language: Language): string {
	return lastSeenFormatters[language].format(at);
}

export function formatExpiry(at: number, language: Language): string {
	return expiryFormatters[language].format(at);
}

export function phoneName(): string {
	if (typeof navigator === 'undefined') return 'Browser';
	const ua = navigator.userAgent;
	if (/iPhone/i.test(ua)) return 'iPhone';
	if (/iPad/i.test(ua)) return 'iPad';
	if (/Android/i.test(ua)) return 'Android';
	if (/Macintosh|Mac OS/i.test(ua)) return 'Mac';
	if (/Windows/i.test(ua)) return 'Windows';
	if (/Linux/i.test(ua)) return 'Linux';
	return 'Browser';
}

export function isIosBrowserTab(): boolean {
	if (typeof navigator === 'undefined') return false;
	return 'standalone' in navigator && (navigator as { standalone?: boolean }).standalone === false;
}

/** Nothing is backed up yet, so the state before "Backing up…" appears would be a lie. */
function isFirstSync(status: PhoneStatus, phase: SyncPhase): boolean {
	return phase === 'syncing' && status.lastSyncedAt === null;
}

export function shortStatusText(
	a: AccountMessages,
	status: PhoneStatus,
	phase: SyncPhase,
	showSyncing: boolean,
): string {
	if (!status.account) {
		return status.ended ? a.shortStatus.ended : a.shortStatus.signedOut;
	}
	if (phase === 'offline') {
		return status.waiting > 0
			? a.shortStatus.offlineWaiting(status.waiting)
			: a.shortStatus.offline;
	}
	if (phase === 'failed') return a.shortStatus.failed;
	if (showSyncing || isFirstSync(status, phase)) return a.shortStatus.syncing;
	if (status.waiting > 0) return a.shortStatus.waiting(status.waiting);
	if (status.refused > 0) return a.shortStatus.refused(status.refused);
	return a.shortStatus.backedUp;
}

export function syncStatusSentence(
	a: AccountMessages,
	status: PhoneStatus,
	phase: SyncPhase,
	showSyncing: boolean,
): { text: string; isError: boolean; separateRefused: boolean } {
	if (phase === 'offline') {
		return {
			text:
				status.waiting > 0
					? a.syncStatus.offlineWaiting(status.waiting)
					: status.underWay || status.lastSyncedAt === null
						? a.syncStatus.offline
						: a.syncStatus.offlineNothing,
			isError: false,
			separateRefused: status.refused > 0,
		};
	}
	if (phase === 'failed') {
		return {
			text: status.waiting > 0 ? a.syncStatus.failedWaiting(status.waiting) : a.syncStatus.failed,
			isError: true,
			separateRefused: status.refused > 0,
		};
	}
	if (showSyncing || isFirstSync(status, phase)) {
		return {
			text: a.syncStatus.syncing,
			isError: false,
			separateRefused: status.refused > 0,
		};
	}
	if (status.waiting > 0) {
		return {
			text: a.syncStatus.waiting(status.waiting),
			isError: false,
			separateRefused: status.refused > 0,
		};
	}
	if (status.refused > 0) {
		return {
			text: a.syncStatus.refused(status.refused),
			isError: true,
			separateRefused: false,
		};
	}
	if (status.underWay) {
		return {
			text: a.syncStatus.underWay,
			isError: false,
			separateRefused: false,
		};
	}
	return {
		text: a.syncStatus.backedUp,
		isError: false,
		separateRefused: false,
	};
}

export function actionErrorText(
	a: AccountMessages,
	error: ApiError | 'offline' | 'failed',
): string {
	if (error === 'offline') return a.actionErrors.offline;
	if (error === 'forbidden') return a.actionErrors.forbidden;
	if (error === 'missing') return a.actionErrors.missing;
	if (error === 'invalid') return a.actionErrors.invalid;
	return a.actionErrors.failed;
}
