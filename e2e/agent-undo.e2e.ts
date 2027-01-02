import { expect, type Page, test } from '@playwright/test';
import { scan } from './support/accessibility';
import { addDatabase } from './support/database';

const set = (reps: number) => ({ kind: 'weight' as const, weight: 80, reps, seconds: null });
const squats = (reps: number) => [{ exerciseId: 'Barbell_Squat', sets: [set(reps)] }];

/** Two routines as sync leaves them after Claude changed the first and made the second. */
async function seed(page: Page, language: 'en' | 'pt') {
	await page.addInitScript((value) => localStorage.setItem('language', value), language);
	await page.goto('/settings');
	await addDatabase(page);
	const mine = { name: 'Push', exercises: squats(5), updatedAt: 1000, deleted: false };
	const never = { name: '', exercises: [], updatedAt: 0, deleted: true };
	const routine = (
		id: string,
		name: string,
		order: number,
		before: typeof mine | typeof never,
	) => ({
		...{ id, name, order, orderedAt: 1000, exercises: squats(12) },
		...{ updatedAt: 2000, deletedAt: null },
		agent: { name: 'Claude', times: [2000], mine: before },
	});
	await page.evaluate(
		async (rows) => {
			const db = await gymdrnDatabase.openDatabase();
			await db.transact(['routines'], 'readwrite', undefined, async (tx, done) => {
				for (const row of rows) void tx.objectStore('routines').put(row);
				await done;
			});
			db.close();
		},
		[routine('push', 'Push by Claude', 0, mine), routine('legs', 'Legs', 1, never)],
	);
}

test('a routine an agent changed says so, and Undo in the list gives back mine with no signal', async ({
	page,
	context,
}) => {
	await seed(page, 'en');
	await page.goto('/workout');
	await expect(page.getByText('Changed by Claude', { exact: false })).toBeVisible();
	await expect(page.getByText('Added by Claude', { exact: false })).toBeVisible();
	await page.goto('/routines');
	const rows = page.getByRole('main').getByRole('listitem');
	await expect(rows.nth(0)).toContainText('Changed by Claude');
	await expect(rows.nth(1)).toContainText('Added by Claude');
	expect((await scan(page)).violations).toEqual([]);

	await context.setOffline(true);
	await page.getByRole('button', { name: 'Undo: Push by Claude' }).click();
	await expect(page.getByRole('status')).toHaveText('Your version is back.');
	await expect(page.getByRole('link', { name: /^Push 1 exercise/ })).toBeFocused();
	await expect(rows.nth(0)).not.toContainText('Claude');
	await page.getByRole('button', { name: 'Undo: Legs' }).click();
	await expect(rows).toHaveCount(1);
});

test('an open routine an agent changed says so and can be undone there', async ({ page }) => {
	await seed(page, 'pt');
	await page.goto('/routines/push');
	await expect(page.getByText('Alterada por Claude')).toBeVisible();
	expect((await scan(page)).violations).toEqual([]);
	await page.getByRole('button', { name: 'Desfazer: Push by Claude' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Push', exact: true })).toBeVisible();
	await expect(page.getByText('Alterada por Claude')).toHaveCount(0);
	await expect(page.getByRole('button', { name: /80 kg × 5/ })).toBeVisible();
	await page.reload();
	await expect(page.getByRole('heading', { level: 1, name: 'Push', exact: true })).toBeVisible();

	await page.goto('/routines/legs');
	await expect(page.getByText('Criada por Claude')).toBeVisible();
	await page.getByRole('button', { name: 'Desfazer: Legs' }).click();
	await expect(page).toHaveURL('/workout');
	await expect(page.getByText('Rotina excluída.').first()).toBeVisible();
});
