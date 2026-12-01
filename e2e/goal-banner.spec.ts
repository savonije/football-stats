import { expect, test } from '@playwright/test';

import { createMatch, deleteMatch, login, uniqueLabel } from './helpers/app';

test.describe('Goal banner', () => {
    let matchUrl = '';

    test.beforeEach(async ({ page }) => {
        // Keeps time running, so Firebase works as usual, but lets the test
        // jump the banner's 10s and 20s timers instead of waiting them out.
        await page.clock.install();
        await login(page);
    });

    test.afterEach(async ({ page }) => {
        if (matchUrl) await deleteMatch(page, matchUrl);
        matchUrl = '';
    });

    test('celebrates our goals, not the opponent', async ({ page }) => {
        // "Goal!" for 10s, then the scorer, closing 20s after the goal.
        matchUrl = await createMatch(page, uniqueLabel('E2E banner'));
        await page.getByRole('button', { name: 'Start wedstrijd' }).click();

        await expect(page.getByTestId('appearance').first()).toBeVisible();

        // The strip is collapsed but still in the DOM, so open/closed is read
        // from the screen reader announcement, which is only set while open.
        const banner = page.getByTestId('goal-banner');
        const word = (text: string) => banner.getByText(text, { exact: true });
        const scorerDialog = page.getByRole('dialog', {
            name: 'Doelpuntenmaker',
        });

        await test.step('a goal against shows a toast, no banner', async () => {
            await page
                .getByRole('button', { name: 'Doelpunt tegen toevoegen' })
                .click();

            await expect(page.getByTestId('score-against')).toHaveText('1');
            // Not getByText: for its first second a toast also has an
            // aria-hidden copy in a live region, which would match as well.
            await expect(
                page.getByRole('listitem').filter({
                    hasText: 'Doelpunt gemaakt door de tegenstander',
                }),
            ).toBeVisible();
            await expect(banner).not.toContainText('Doelpunt');
        });

        await test.step('an own goal opens the banner', async () => {
            await page
                .getByRole('button', { name: 'Doelpunt voor toevoegen' })
                .click();
            await scorerDialog
                .getByRole('button', { name: 'Eigen doelpunt tegenstander' })
                .click();

            await expect(banner).toContainText(
                'Eigen doelpunt door de tegenstander',
            );
            await expect(word('Goal!').first()).toBeAttached();
        });

        let scorer = '';

        await test.step('a goal by one of ours restarts it', async () => {
            await page.clock.fastForward(5_000);
            await page
                .getByRole('button', { name: 'Doelpunt voor toevoegen' })
                .click();
            await scorerDialog.locator('[data-testid="goal-scorer"]').click();

            const choice = page.getByRole('option').first();
            scorer = (await choice.innerText()).trim();
            await choice.click();
            await scorerDialog.getByRole('button', { name: 'Opslaan' }).click();

            await expect(banner).toContainText(`door ${scorer}`);
            await expect(word('Goal!').first()).toBeAttached();
        });

        // Each check comes 2s after the own goal's timers would have fired,
        // had the second goal not restarted them.
        await test.step('"Goal!" makes way for the scorer', async () => {
            await page.clock.fastForward(7_000);
            await expect(word('Goal!').first()).toBeAttached();

            await page.clock.fastForward(3_000);
            await expect(word(scorer).first()).toBeAttached();
            await expect(word('Goal!')).toHaveCount(0);
        });

        await test.step('the banner closes again', async () => {
            await page.clock.fastForward(7_000);
            await expect(banner).toContainText('Doelpunt');

            await page.clock.fastForward(3_000);
            await expect(banner).not.toContainText('Doelpunt');
        });
    });
});
