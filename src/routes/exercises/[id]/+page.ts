import { error } from '@sveltejs/kit';
import { findExercise } from '#lib/exercises/library.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ params }) => {
	const found = await findExercise(params.id);
	if (!found) error(404, 'Exercise not found');
	return found;
};
