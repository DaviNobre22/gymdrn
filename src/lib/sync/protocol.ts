import type { CustomExercise, Routine, Workout, WorkoutSet } from '../db/types';

/** What the phone and the server say to each other. Both sides are deployed together. */

/** A record as it travels: only what is the same on every phone. */
type Shared<T> = Omit<T, 'deletedAt' | 'withWorkout' | 'orderedAt' | 'namedAt'> & {
	/** Removed by itself. A set removed with its workout is not. */
	deleted: boolean;
};

export type SharedSet = Omit<Shared<WorkoutSet>, 'workoutId'>;
export type SharedWorkout = Shared<Workout> & { namedAt: number; sets: SharedSet[] };

export type SharedRoutine = Shared<Routine> & { orderedAt: number };

export interface Documents {
	/** Finished ones only, with every set there ever was, sorted by id. */
	workouts: SharedWorkout;
	routines: SharedRoutine;
	customExercises: Shared<CustomExercise>;
}

export type DocumentKind = keyof Documents;
export type SyncDocument = {
	[K in DocumentKind]: { kind: K; data: Documents[K] };
}[DocumentKind];

/** Keeps an upload near a third of the 10 ms the free plan gives a request. */
export const MAX_DOCUMENTS = 30;
export const MAX_REQUEST_BYTES = 300_000;
export const MAX_DOCUMENT_BYTES = 200_000;
/** Documents in one answer. */
export const PAGE = 50;

/** `POST /api/sync` */
export interface SyncRequest {
	/** Where the last answer ended. 0 for everything. */
	cursor: number;
	documents: SyncDocument[];
}

export interface SyncResult {
	kind: DocumentKind;
	id: string;
	/** Not valid, so not saved. The phone keeps it. */
	refused?: true;
	/** What the server has now, when it is not exactly what was sent. */
	document?: SyncDocument;
}

export interface SyncResponse {
	/** One per document sent, in the same order. */
	results: SyncResult[];
	documents: SyncDocument[];
	cursor: number;
	more: boolean;
}

/** `POST /api/sign-in`. The same code and token again give the same answer. */
export interface SignInRequest {
	code: string;
	/** 32 random bytes in base64url, made by the phone. */
	token: string;
	/** What the owner sees in the list, such as "iPhone". */
	phone: string;
	/** The person whose data this phone already has. */
	userId?: string;
}

export interface Account {
	userId: string;
	name: string;
	isOwner: boolean;
}

/**
 * The `error` of every answer that is not 2xx.
 * - `invalid` 400: the request makes no sense
 * - `code` 401: wrong, used, cancelled or expired. Never says which
 * - `session` 401: signed out, or ended by the owner
 * - `forbidden` 403: only for the owner
 * - `other-account` 409: the code is for someone else than `userId`
 * - `too-many` 429: too many tries
 */
export type ApiError =
	| 'invalid'
	| 'code'
	| 'session'
	| 'forbidden'
	| 'missing'
	| 'other-account'
	| 'too-large'
	| 'too-many';

/** `GET /api/people`, for the owner. */
export interface Person {
	id: string;
	name: string;
	isOwner: boolean;
	phones: Phone[];
	agents: ConnectedAgent[];
	/** When their unused code stops working, if they have one. */
	codeExpiresAt: number | null;
}

export interface Phone {
	id: string;
	phone: string;
	createdAt: number;
	lastSeenAt: number;
	/** The phone that asked. */
	current: boolean;
}

/** `POST /api/people` with `{ id, name }`, and `POST /api/people/:id/codes`. The only time the code is seen. */
export interface NewCode {
	code: string;
	expiresAt: number;
}

// Also: `DELETE /api/session` signs this phone out and `DELETE /api/phones/:id` ends another one. Both 204.

/** `POST /api/agents/requests` with `{ number }`. */
export interface AgentRequest {
	id: string;
	app: string;
	expiresAt: number;
}

/** `GET /api/rest-alert/key`. */
export interface RestAlertKey {
	/** What the phone subscribes with, in base64url. Always the same for a signed-in phone. */
	key: string;
}

/** `PUT /api/rest-alert`. 204, or `missing` when the phone has to register again. */
export interface RestAlertTime {
	/** From now, so that the two clocks don't matter. `null` cancels it. */
	inMs: number | null;
	/** The highest wins: requests can arrive in another order. */
	order: number;
}

// Also: `PUT /api/rest-alert/phone` with `{ endpoint }` registers it and `DELETE` forgets it. Both 204.

/** `GET /api/agents`. */
export interface ConnectedAgent {
	id: string;
	name: string;
	createdAt: number;
	lastSeenAt: number;
	/** The request it came from, while the server still has it. Only in `GET /api/agents`. */
	requestId?: string | null;
	/** False when the person approved it for reading only. Only in `GET /api/agents`. */
	canWrite?: boolean;
}

// Also: `POST /api/agents/requests/:id/approve` with `{ canWrite }`, `POST /api/agents/requests/:id/refuse`, and `DELETE /api/agents/:id`. All 204.
