import { expect, test, type Page } from '@playwright/test';
import dayjs from 'dayjs';

import {
    createMatch,
    deleteMatch,
    login,
    openMenu,
    uniqueLabel,
    visitorPage,
} from './helpers/app';

const FEATURES = [
    {
        link: 'Wasschema',
        path: '/washing',
        toggle: 'Wasschema gebruiken',
        warning:
            'Het wasschema is uitgeschakeld, zet het aan via Instellingen.',
    },
    {
        link: 'Rijschema',
        path: '/driving',
        toggle: 'Rijschema gebruiken',
        warning:
            'Het rijschema is uitgeschakeld, zet het aan via Instellingen.',
    },
    {
        link: 'Regels & afspraken',
        path: '/regulations',
        toggle: 'Regels & afspraken tonen',
        warning:
            'Deze pagina is verborgen voor bezoekers. Zet hem aan via Instellingen.',
    },
];

const setFeature = async (page: Page, toggle: string, on: boolean) => {
    await page.goto('/');
    await openMenu(page);
    await page.getByRole('button', { name: 'Instellingen' }).click();

    const dialog = page.getByRole('dialog', { name: 'Instellingen' });
    const save = dialog.getByRole('button', { name: 'Opslaan' });
    await expect(save).toBeEnabled();
    await dialog.getByRole('switch', { name: toggle }).setChecked(on);
    await save.click();
    await expect(dialog).toBeHidden();
};

/** The seeded default: six players fill two cars. */
const PLAYERS_PER_CAR = 3;

const setPlayersPerCar = async (page: Page, count: number) => {
    await page.goto('/driving');
    await page.getByRole('button', { name: 'Meer opties' }).click();
    await page.getByRole('menuitem', { name: 'Spelers per auto' }).click();

    const dialog = page.getByRole('dialog', { name: 'Spelers per auto' });
    await dialog.getByLabel('Spelers per auto').fill(String(count));
    await dialog.getByRole('button', { name: 'Opslaan' }).click();
    await expect(dialog).toBeHidden();
};

const navLink = (page: Page, name: string) =>
    page.getByRole('link', { name, exact: true });

// The dialog saves every switch at once, so these take turns. playwright.config.ts
// also runs this file after all the others, which need the features on.
test.describe.configure({ mode: 'serial' });

test.describe('Instellingen', () => {
    test.beforeEach(async ({ page }) => {
        await login(page);
    });

    let matchUrl = '';

    // A failed run must not leave a feature off for the retry.
    test.afterEach(async ({ page }) => {
        if (matchUrl) await deleteMatch(page, matchUrl);
        matchUrl = '';
        for (const { toggle } of FEATURES) await setFeature(page, toggle, true);
        await setPlayersPerCar(page, PLAYERS_PER_CAR);
    });

    test('plans as many cars as the players per car need', async ({ page }) => {
        // Before the match exists: its drivers are stored on first view.
        await setPlayersPerCar(page, 2);

        const opponent = uniqueLabel('E2E per auto');
        matchUrl = await createMatch(page, opponent, {
            away: true,
            date: dayjs().add(3, 'day').format('YYYY-MM-DD'),
        });

        await page.goto('/driving');
        const card = page.getByRole('article').filter({ hasText: opponent });
        await expect(card.getByText('6 spelers')).toBeVisible();
        await expect(card.getByText('3 auto’s')).toBeVisible();
        await expect(card.getByRole('listitem')).toHaveText([
            /Anna/,
            /Bram/,
            /Cees/,
        ]);
    });

    for (const { link, path, toggle, warning } of FEATURES) {
        test(`switches ${link} off for visitors and back on`, async ({
            page,
            browser,
        }) => {
            await setFeature(page, toggle, false);

            const visitor = await visitorPage(browser);
            await visitor.goto(path);
            await expect(visitor).toHaveURL('/');
            await openMenu(visitor);
            await expect(navLink(visitor, 'Spelers')).toBeVisible();
            await expect(navLink(visitor, link)).toBeHidden();

            // Coaches keep the page, with a reminder that visitors can't see it.
            await page.goto(path);
            await expect(page.getByText(warning)).toBeVisible();
            await openMenu(page);
            await expect(navLink(page, link)).toBeVisible();

            await setFeature(page, toggle, true);

            await visitor.goto(path);
            await expect(visitor).toHaveURL(path);
            await openMenu(visitor);
            await expect(navLink(visitor, link)).toBeVisible();
            await visitor.context().close();

            await page.goto(path);
            await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
            await expect(page.getByText(warning)).toBeHidden();
        });
    }
});
