import { test, expect } from '@playwright/test';

import { openMenu } from './helpers/app';

test.describe('Navigation', () => {
    test('header shows club name and team', async ({ page }) => {
        await page.goto('/');
        await expect(
            page.getByRole('heading', { name: process.env.VITE_CLUBNAME }),
        ).toBeVisible();
    });

    // Every feature is switched on until the settings project runs.
    test('the menu lists every page for visitors', async ({ page }) => {
        await page.goto('/');
        await openMenu(page);
        await expect(
            page.getByRole('navigation').first().getByRole('link'),
        ).toHaveText([
            'Wedstrijden',
            'Toplijst',
            'Spelers',
            'Wasschema',
            'Rijschema',
            'Trainingen',
            'Regels & afspraken',
        ]);
    });

    test('navigates to players page', async ({ page }) => {
        await page.goto('/');
        await openMenu(page);
        await page.getByRole('link', { name: 'Spelers' }).click();
        await expect(page).toHaveURL('/players');
        await expect(
            page.getByRole('heading', { name: 'Spelers', exact: true }),
        ).toBeVisible();
    });

    test('navigates to topscorers page', async ({ page }) => {
        await page.goto('/');
        await openMenu(page);
        await page.getByRole('link', { name: 'Toplijst' }).click();
        await expect(page).toHaveURL('/topscorers');
        await expect(
            page.getByRole('heading', { name: 'Topscoorders' }),
        ).toBeVisible();
    });

    test('navigates to home page via header logo link', async ({ page }) => {
        await page.goto('/players');
        await page.getByRole('link', { name: /logo/ }).click();
        await expect(page).toHaveURL('/');
    });
});
