import { expect, test, type Page } from '@playwright/test';

import {
    createMatch,
    deleteMatch,
    login,
    openMenu,
    uniqueLabel,
    viewArchivedSeason,
    visitorPage,
} from './helpers/app';

/** Waits for the match and its squad, so missing controls mean something. */
const openLoadedMatch = async (page: Page, url: string) => {
    await page.goto(url);
    await expect(page.getByTestId('match-hero')).toBeVisible();
    await expect(page.getByTestId('appearance').first()).toBeVisible();
};

const editControls = (page: Page) => [
    page.getByRole('button', { name: 'Meer opties' }),
    page.getByRole('button', { name: 'Statistieken bewerken' }),
    page.getByRole('button', { name: 'Start wedstrijd' }),
];

test.describe('Edit controls', () => {
    let matchUrl = '';

    test.afterEach(async ({ page }) => {
        if (matchUrl) await deleteMatch(page, matchUrl);
        matchUrl = '';
    });

    test('are shown to coaches and hidden from visitors', async ({
        page,
        browser,
    }) => {
        await login(page);
        matchUrl = await createMatch(page, uniqueLabel('E2E rechten'));

        await openLoadedMatch(page, matchUrl);
        for (const control of editControls(page)) {
            await expect(control.first()).toBeVisible();
        }

        const visitor = await visitorPage(browser);
        await openLoadedMatch(visitor, matchUrl);
        for (const control of editControls(visitor)) {
            await expect(control).toHaveCount(0);
        }
        await visitor.context().close();
    });

    test('are hidden on an archived season, even for coaches', async ({
        page,
    }) => {
        await viewArchivedSeason(page);
        await login(page);

        await openLoadedMatch(page, '/match/archive-win');
        await expect(page.getByTestId('match-hero')).toContainText(
            'Wedstrijd beëindigd',
        );
        for (const control of editControls(page)) {
            await expect(control).toHaveCount(0);
        }

        // Season-independent management stays; adding a match does not.
        await page.goto('/');
        await openMenu(page);
        await expect(
            page.getByRole('button', { name: 'Speler toevoegen' }),
        ).toBeVisible();
        await expect(
            page.getByRole('button', { name: 'Wedstrijd toevoegen' }),
        ).toHaveCount(0);
    });
});
