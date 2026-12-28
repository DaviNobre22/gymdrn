import { error } from '@sveltejs/kit';
import { database } from '#lib/db/index.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ params }) => {
	const db = await database();
	const exercise = await db.get('customExercises', params.id);
	if (!exercise) error(404, 'Exercise not found');
	return { exercise };
};
