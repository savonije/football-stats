import { expect, test, type Page } from '@playwright/test';
import dayjs from 'dayjs';
import { deleteApp } from 'firebase/app';
import { signInWithEmailAndPassword } from 'firebase/auth';
import { doc, updateDoc } from 'firebase/firestore';

import {
    ACTIVE_SEASON,
    createMatch,
    deleteMatch,
    E2E_EMAIL,
    E2E_PASSWORD,
    emulatorClient,
    login,
    uniqueLabel,
    visitorPage,
} from './helpers/app';

// Not tomorrow: knvb-import claims that day's hand-entered match.
const createAwayMatch = (page: Page, opponent: string) =>
    createMatch(page, opponent, {
        away: true,
        date: dayjs().add(2, 'day').format('YYYY-MM-DD'),
    });

const matchCard = (page: Page, opponent: string) =>
    page.getByRole('article').filter({ hasText: opponent });

/** Clears the vaste rijder / rijdt niet switches, even after a failure. */
const resetDrivers = async (playerIds: string[]) => {
    const { app, auth, db } = emulatorClient(`driving-${Date.now()}`);
    await signInWithEmailAndPassword(auth, E2E_EMAIL, E2E_PASSWORD);
    await Promise.all(
        playerIds.map((id) =>
            updateDoc(doc(db, 'players', id), {
                [`seasons.${ACTIVE_SEASON}.alwaysDrives`]: false,
                [`seasons.${ACTIVE_SEASON}.neverDrives`]: false,
            }),
        ),
    );
    await deleteApp(app);
};

test.describe('Driving schedule', () => {
    // Every away match counts towards the rota of the others, so these
    // expect to be the only one and take turns.
    test.describe.configure({ mode: 'serial' });

    let matchUrl = '';

    test.beforeEach(async ({ page }) => {
        await login(page);
    });

    test.afterEach(async ({ page }) => {
        if (matchUrl) await deleteMatch(page, matchUrl);
        matchUrl = '';
    });

    test('plans drivers for an away match and passes a car on', async ({
        page,
        browser,
    }) => {
        const opponent = uniqueLabel('E2E rijden');
        matchUrl = await createAwayMatch(page, opponent);

        await page.goto('/driving');
        const card = matchCard(page, opponent);
        const cars = card.getByRole('listitem');

        // Six players at three per car. Nobody has driven yet and there are
        // no vaste rijders, so the rotation runs by name.
        await expect(card.getByText('6 spelers')).toBeVisible();
        await expect(card.getByText('2 auto’s')).toBeVisible();
        await expect(cars).toHaveText([/Anna.*Ingepland/, /Bram/]);

        // Automatisch: the next parent in the rota takes over.
        await card
            .getByRole('button', { name: 'Ouder van Anna kan niet rijden' })
            .click();
        const dialog = page.getByRole('dialog', { name: 'Auto toevoegen' });
        await expect(dialog).toContainText(
            'Automatische suggestie: ouder van Cees',
        );
        await dialog
            .getByRole('button', { name: 'Toevoegen', exact: true })
            .click();
        await expect(dialog).toBeHidden();
        await expect(cars).toHaveText([/Cees/, /Bram/]);

        // Handmatig: any parent can take the car instead.
        await card
            .getByRole('button', { name: 'Ouder van Bram kan niet rijden' })
            .click();
        await dialog
            .getByTestId('car-mode')
            .getByRole('tab')
            .filter({ hasText: 'Handmatig kiezen' })
            .click();
        await dialog.getByTestId('car-parent').click();
        await page
            .getByRole('option', { name: 'Ouder van Fenna', exact: true })
            .click();
        await dialog
            .getByRole('button', { name: 'Toevoegen', exact: true })
            .click();
        await expect(dialog).toBeHidden();
        await expect(cars).toHaveText([/Cees/, /Fenna/]);
        await expect(
            card.getByRole('button', {
                name: 'Ouder van Anna kan toch weer rijden',
            }),
        ).toBeVisible();

        const visitor = await visitorPage(browser);
        await visitor.goto('/driving');
        await expect(
            visitor
                .getByRole('article')
                .filter({ hasText: opponent })
                .getByRole('listitem'),
        ).toHaveText([/Cees/, /Fenna/]);
        await visitor.context().close();
    });

    test('adds and removes an extra car', async ({ page, browser }) => {
        const opponent = uniqueLabel('E2E extra auto');
        matchUrl = await createAwayMatch(page, opponent);

        await page.goto('/driving');
        const card = matchCard(page, opponent);
        const cars = card.getByRole('listitem');
        await expect(cars).toHaveText([/Anna/, /Bram/]);

        await card.getByRole('button', { name: 'Extra auto' }).click();
        const dialog = page.getByRole('dialog', {
            name: 'Extra auto toevoegen',
        });
        // Nobody picked: the next parent in the rota is suggested.
        await expect(dialog).toContainText(
            'Automatische suggestie: ouder van Cees',
        );
        await dialog
            .getByRole('button', { name: 'Toevoegen', exact: true })
            .click();
        await expect(dialog).toBeHidden();

        await expect(card.getByText('3 auto’s')).toBeVisible();
        await expect(cars).toHaveText([/Anna/, /Bram/, /Cees/]);

        const visitor = await visitorPage(browser);
        await visitor.goto('/driving');
        await expect(
            matchCard(visitor, opponent).getByRole('listitem'),
        ).toHaveText([/Anna/, /Bram/, /Cees/]);
        await visitor.context().close();

        await card
            .getByRole('button', { name: 'Extra auto verwijderen' })
            .click();
        await expect(card.getByText('2 auto’s')).toBeVisible();
        await expect(cars).toHaveText([/Anna/, /Bram/]);
    });

    test.describe('regular drivers', () => {
        test.afterEach(async () => {
            await resetDrivers(['anna', 'fenna']);
        });

        test('put a vaste rijder first and skip who never drives', async ({
            page,
        }) => {
            const vasteRijder = page.getByRole('switch', {
                name: 'Ouder van Fenna is vaste rijder',
            });
            const rijdtNiet = page.getByRole('switch', {
                name: 'Ouder van Anna rijdt niet',
            });

            // Before the match exists: opening /driving stores the proposal
            // for every unplanned match, and stored drivers are the plan.
            await page.goto('/driving');
            await vasteRijder.click();
            await rijdtNiet.click();
            await expect(vasteRijder).toBeChecked();
            await expect(rijdtNiet).toBeChecked();

            const opponent = uniqueLabel('E2E vaste rijder');
            matchUrl = await createAwayMatch(page, opponent);

            await page.goto('/driving');
            const cars = matchCard(page, opponent).getByRole('listitem');
            await expect(cars).toHaveText([/Fenna/, /Bram/]);

            // A planned match keeps its drivers when the switches change.
            await vasteRijder.click();
            await rijdtNiet.click();
            await expect(vasteRijder).not.toBeChecked();
            await expect(cars).toHaveText([/Fenna/, /Bram/]);
        });
    });
});
