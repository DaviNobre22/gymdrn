import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Kind } from '../src/lib/db/types.ts';
import {
	EQUIPMENT,
	type Equipment,
	type Exercise,
	MUSCLES,
	type Muscle,
} from '../src/lib/exercises/types.ts';
import ptOverrides from './exercises-pt.json';

const EN_URL =
	'https://raw.githubusercontent.com/yuhonas/free-exercise-db/a304abf2afcf2d2e89db658431f2a1ae52b5ebf1/dist/exercises.json';
const PT_URL =
	'https://raw.githubusercontent.com/gugeldev/exercicios-bd-ptbr/6bb9118e46cf8d0ee98b42e0285bae5036d04a19/exercises/exercises-ptbr-minimal.json';

const DATA_DIR = new URL('../src/lib/exercises/data/', import.meta.url);

// Exercises done with body weight even though the upstream data lists their equipment as "other".
const BODYWEIGHT_OTHER = new Set([
	'Bodyweight Mid Row',
	'Dips - Chest Version',
	'Gironda Sternum Chins',
	'Hyperextensions (Back Extensions)',
	'Inverted Row',
	'Inverted Row with Straps',
	'Kipping Muscle Up',
	'Knee/Hip Raise On Parallel Bars',
	'Mixed Grip Chin',
	'Muscle Up',
	'One Arm Chin-Up',
	'Parallel Bar Dip',
	'Ring Dips',
	'Rocky Pull-Ups/Pulldowns',
	'Rope Climb',
	'Side To Side Chins',
	'Suspended Fallout',
	'Suspended Push-Up',
	'Suspended Reverse Crunch',
	'Suspended Row',
	'Suspended Split Squat',
	'Ab Roller',
	'Band Assisted Pull-Up',
	'Platform Hamstring Slides',
]);

const MUSCLE_KEYS = new Set<string>(MUSCLES);
const EQUIPMENT_KEYS = new Set<string>(EQUIPMENT);

interface RawEn {
	id: string;
	name: string;
	force: string | null;
	equipment: string | null;
	category: string;
	primaryMuscles: string[];
	secondaryMuscles: string[];
	instructions: string[];
}

interface RawPt {
	id: string;
	name: string;
	instructions: string[];
}

interface PtOverride {
	name?: string;
	instructions?: string[];
}

function toMuscle(raw: string): Muscle {
	const key = raw.trim().replaceAll(' ', '-');
	if (!MUSCLE_KEYS.has(key)) throw new Error(`Unknown muscle: ${raw}`);
	return key as Muscle;
}

function toEquipment(raw: string | null): Equipment {
	const trimmed = (raw ?? 'other').trim();
	const key = trimmed === 'e-z curl bar' ? 'ez-bar' : trimmed.replaceAll(' ', '-');
	if (!EQUIPMENT_KEYS.has(key)) throw new Error(`Unknown equipment: ${raw}`);
	return key as Equipment;
}

function toKind(raw: RawEn): Kind {
	if (raw.category === 'stretching' || raw.category === 'cardio' || raw.force === 'static') {
		return 'time';
	}
	if (
		raw.equipment === 'body only' ||
		raw.category === 'plyometrics' ||
		BODYWEIGHT_OTHER.has(raw.name.trim())
	) {
		return 'reps';
	}
	return 'weight';
}

function cleanSteps(steps: readonly string[] | undefined): string[] {
	return (steps ?? [])
		.map((step) =>
			step
				.replaceAll(/\p{Cc}/gu, ' ')
				.replaceAll(/ {2,}/g, ' ')
				.trim(),
		)
		.filter(Boolean);
}

async function fetchJson<T>(url: string): Promise<T> {
	const response = await fetch(url);
	if (!response.ok) throw new Error(`Failed to fetch ${url}: ${response.status}`);
	return (await response.json()) as T;
}

function formatJson(value: unknown): string {
	return `${JSON.stringify(value, null, '\t')}\n`;
}

async function main() {
	const [enRaw, ptRaw] = await Promise.all([
		fetchJson<RawEn[]>(EN_URL),
		fetchJson<RawPt[]>(PT_URL),
	]);
	const ptById = new Map(ptRaw.map((entry) => [entry.id, entry]));
	const overrides = ptOverrides as Record<string, PtOverride>;

	const sorted = [...enRaw].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	const list: Omit<Exercise, 'custom'>[] = [];
	const instructionsEn: Record<string, string[]> = {};
	const instructionsPt: Record<string, string[]> = {};

	for (const entry of sorted) {
		const id = entry.id.trim();
		const enName = entry.name.trim();
		const ptEntry = ptById.get(id);
		const override = overrides[id];
		const ptName = (override?.name ?? ptEntry?.name ?? '').trim();

		if (!ptName) throw new Error(`Missing PT name for ${id}`);

		const primary = entry.primaryMuscles.map(toMuscle);
		const primarySet = new Set(primary);
		const secondary = entry.secondaryMuscles
			.map(toMuscle)
			.filter((muscle) => !primarySet.has(muscle));

		list.push({
			id,
			en: enName,
			pt: ptName,
			kind: toKind(entry),
			equipment: toEquipment(entry.equipment),
			primary,
			secondary,
		});

		const enSteps = cleanSteps(entry.instructions);
		if (enSteps.length > 0) instructionsEn[id] = enSteps;

		const ptSteps = cleanSteps(override?.instructions ?? ptEntry?.instructions);
		if (ptSteps.length > 0) instructionsPt[id] = ptSteps;
	}

	const outputs: [string, unknown][] = [
		[fileURLToPath(new URL('list.json', DATA_DIR)), list],
		[fileURLToPath(new URL('instructions.en.json', DATA_DIR)), instructionsEn],
		[fileURLToPath(new URL('instructions.pt.json', DATA_DIR)), instructionsPt],
	];
	await Promise.all(outputs.map(([path, data]) => writeFile(path, formatJson(data))));

	execFileSync(
		process.execPath,
		['x', 'biome', 'format', '--write', ...outputs.map(([path]) => path)],
		{ stdio: 'inherit' },
	);

	console.log(
		`Wrote ${list.length} exercises (${Object.keys(instructionsEn).length} EN, ${Object.keys(instructionsPt).length} PT instructions).`,
	);
}

await main();
