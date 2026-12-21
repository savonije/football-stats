import { expect, test, type Page } from '@playwright/test';
import dayjs, { type Dayjs } from 'dayjs';
import { deleteApp } from 'firebase/app';
import { signInWithEmailAndPassword } from 'firebase/auth';
import {
    collection,
    deleteDoc,
    getDocs,
    query,
    where,
} from 'firebase/firestore';

import {
    ACTIVE_SEASON,
    deleteTraining,
    E2E_EMAIL,
    E2E_PASSWORD,
    emulatorClient,
    login,
    pickDate,
    unlockTraining,
} from './helpers/app';

/** The add/generate/settings actions live behind the overflow menu. */
const openTrainingActions = (page: Page) =>
    page.getByRole('button', { name: 'Meer opties' }).click();

/** Makes /training open its calendar on `month`, in every tab of the context. */
const viewTrainingMonth = (page: Page, month: Dayjs) =>
    page
        .context()
        .addInitScript(
            (value) => sessionStorage.setItem('trainingViewMonth', value),
            month.format('YYYY-MM'),
        );

const daysOf = (month: Dayjs) =>
    Array.from({ length: month.daysInMonth() }, (_, i) =>
        month.date(i + 1).format('YYYY-MM-DD'),
    );

/** The first of `dates` with no training yet: those cells are disabled. */
const firstFreeDate = async (page: Page, dates: string[]) => {
    for (const date of dates) {
        if (await page.locator(`[data-date="${date}"]`).isDisabled()) {
            return date;
        }
    }

    return null;
};

const addTraining = async (page: Page, date: string) => {
    await openTrainingActions(page);
    await page.getByRole('menuitem', { name: 'Training toevoegen' }).click();

    const dialog = page.getByRole('dialog', { name: 'Training toevoegen' });
    const picker = dialog.getByTestId('date-input');
    await pickDate(page, picker, date);
    await expect(picker).toContainText(dayjs(date).format('DD-MM-YYYY'));

    await dialog.getByRole('button', { name: 'Training toevoegen' }).click();
    await expect(dialog).toBeHidden();
};

/** The attendance table sits in its own labelled region on /training. */
const attendanceRegion = (page: Page) =>
    page.getByRole('region', { name: 'Trainingsopkomst per speler' });

test.describe('Trainings', () => {
    let trainingUrl = '';

    test.beforeEach(async ({ page }) => {
        await login(page);
    });

    test.afterEach(async ({ page }) => {
        if (trainingUrl) await deleteTraining(page, trainingUrl);
        trainingUrl = '';
    });

    test('adds a training and marks a player present, then absent', async ({
        page,
    }) => {
        await page.goto('/training');
        await expect(page.locator('[data-date]').first()).toBeVisible({
            timeout: 15_000,
        });

        // From the end of this month, clear of the previous month the
        // attendance test below works in.
        const free = await firstFreeDate(page, daysOf(dayjs()).reverse());
        expect(free, 'a day without a training this month').not.toBeNull();

        const dayCell = page.locator(`[data-date="${free}"]`);

        await test.step('add a training for a free date', async () => {
            await addTraining(page, free!);
            await expect(dayCell).toBeEnabled();
        });

        await dayCell.click();
        await expect(page).toHaveURL(/\/training\/.+/);
        trainingUrl = page.url();

        const switches = page.getByRole('switch');
        await expect(switches.first()).toBeVisible({ timeout: 15_000 });

        const total = await switches.count();
        const playerName =
            (await switches.first().getAttribute('aria-label')) ?? '';
        const playerSwitch = page.getByRole('switch', { name: playerName });

        await expect(page.getByText(`0 / ${total} aanwezig`)).toBeVisible();

        // A second tab has its own Firestore client, so what it shows came
        // from the server. A reload cannot tell that apart from the acting
        // page's local cache.
        const viewer = await page.context().newPage();
        await viewer.goto(trainingUrl);
        await expect(viewer.getByText(`0 / ${total} aanwezig`)).toBeVisible();

        await test.step('mark the player present', async () => {
            await playerSwitch.click();

            await expect(page.getByText(`1 / ${total} aanwezig`)).toBeVisible();
            await expect(
                viewer.getByText(`1 / ${total} aanwezig`),
            ).toBeVisible();
            await expect(
                viewer.getByRole('switch', { name: playerName }),
            ).toBeChecked();
        });

        await test.step('mark the player absent again', async () => {
            await playerSwitch.click();

            await expect(page.getByText(`0 / ${total} aanwezig`)).toBeVisible();
            await expect(
                viewer.getByText(`0 / ${total} aanwezig`),
            ).toBeVisible();
            await expect(
                viewer.getByRole('switch', { name: playerName }),
            ).not.toBeChecked();
        });

        await test.step('mark everyone present, the absent player included', async () => {
            const markAll = page.getByTestId('mark-all-present');
            await markAll.click();

            await expect(
                viewer.getByText(`${total} / ${total} aanwezig`),
            ).toBeVisible();
            await expect(markAll).toBeDisabled();
        });

        await viewer.close();
    });

    test('counts a player marked present in the attendance table', async ({
        page,
    }) => {
        // Last month has only days that have passed, and only trainings that
        // were actually held count towards attendance.
        const lastMonth = dayjs().subtract(1, 'month');
        await viewTrainingMonth(page, lastMonth);
        await page.goto('/training');
        await expect(page.locator('[data-date]').first()).toBeVisible({
            timeout: 15_000,
        });

        const free = await firstFreeDate(page, daysOf(lastMonth));
        expect(free, 'a day without a training last month').not.toBeNull();

        const dayCell = page.locator(`[data-date="${free}"]`);
        await addTraining(page, free!);
        await expect(dayCell).toBeEnabled();

        await dayCell.click();
        await expect(page).toHaveURL(/\/training\/.+/);
        trainingUrl = page.url();
        await unlockTraining(page);

        const switches = page.getByRole('switch');
        await expect(switches.first()).toBeVisible({ timeout: 15_000 });

        const playerName =
            (await switches.first().getAttribute('aria-label')) ?? '';

        // A second tab runs its own Firestore client, so the figures it shows
        // came back from the server rather than the acting page's cache.
        const viewer = await page.context().newPage();
        await viewer.goto('/training');

        const region = attendanceRegion(viewer);
        await expect(region).toBeVisible({ timeout: 15_000 });
        await region.getByRole('tab', { name: 'Maand', exact: true }).click();
        await region.getByRole('button', { name: 'Vorige maand' }).click();

        const playerRow = region
            .locator('tbody tr')
            .filter({ has: viewer.getByRole('cell', { name: playerName }) });
        const attended = playerRow.getByRole('cell').nth(1);

        // The training just created is in the past, so it already counts
        // towards the month's total: only the player's own tally may move.
        await expect(attended).toHaveText(/^\d+ \/ [1-9]\d*$/);
        const [before = 0, held = 0] = (await attended.textContent())!
            .split('/')
            .map((part) => Number(part.trim()));

        await page.getByRole('switch', { name: playerName }).click();

        await expect(attended).toHaveText(`${before + 1} / ${held}`);
        await expect(playerRow.getByRole('cell').nth(2)).toHaveText(
            `${Math.round(((before + 1) / held) * 100)}%`,
        );

        await viewer.close();
    });

    test('opens an old training read-only, cancels it and takes that back', async ({
        page,
    }) => {
        // Two months back: older than a week, and a month of its own.
        const month = dayjs().subtract(2, 'month');
        await viewTrainingMonth(page, month);
        await page.goto('/training');

        const free = await firstFreeDate(page, daysOf(month));
        expect(free, 'a day without a training then').not.toBeNull();
        await addTraining(page, free!);

        await page.locator(`[data-date="${free}"]`).click();
        await expect(page).toHaveURL(/\/training\/.+/);
        trainingUrl = page.url();

        const toggle = page.getByTestId('read-only-toggle');
        const switches = page.getByRole('switch');
        const menu = page.getByRole('button', { name: 'Meer opties' });
        const cancelled = page.getByText('Afgelast', { exact: true });

        await test.step('read-only until unlocked', async () => {
            await expect(toggle).toHaveAttribute('aria-pressed', 'true');
            await expect(switches).toHaveCount(0);
            await expect(menu).toHaveCount(0);

            await toggle.click();
            await expect(toggle).toHaveAttribute('aria-pressed', 'false');
            await expect(switches).toHaveCount(6);
        });

        // A second tab renders what came back from the server.
        const calendarDay = async () => {
            const other = await page.context().newPage();
            await other.goto('/training');
            return { other, day: other.locator(`[data-date="${free}"]`) };
        };

        await test.step('cancel the training', async () => {
            await menu.click();
            await page
                .getByRole('menuitem', { name: 'Training afgelasten' })
                .click();
            await expect(cancelled).toBeVisible();
            await expect(switches).toHaveCount(0);

            const { other, day } = await calendarDay();
            await expect(day).toContainText('Afgelast');
            await other.close();
        });

        await test.step('take the cancellation back', async () => {
            await menu.click();
            await page
                .getByRole('menuitem', { name: 'Afgelasting ongedaan maken' })
                .click();
            await expect(cancelled).toBeHidden();
            await expect(switches).toHaveCount(6);

            const { other, day } = await calendarDay();
            await expect(day).toBeEnabled();
            await expect(day).not.toContainText('Afgelast');
            await other.close();
        });

        await test.step('a second training on that day is refused', async () => {
            await page.goto('/training');
            await openTrainingActions(page);
            await page
                .getByRole('menuitem', { name: 'Training toevoegen' })
                .click();

            const dialog = page.getByRole('dialog', {
                name: 'Training toevoegen',
            });
            await pickDate(page, dialog.getByTestId('date-input'), free!);
            await expect(dialog).toContainText(
                'Op deze datum bestaat al een training.',
            );
            await expect(
                dialog.getByRole('button', { name: 'Training toevoegen' }),
            ).toBeDisabled();
        });
    });
});

test.describe('Training generator', () => {
    // A year ahead: no other spec has trainings there.
    const month = dayjs().add(1, 'year').startOf('month');
    const days = daysOf(month).filter((date) =>
        // The seeded trainingDays: Tuesday and Thursday.
        [2, 4].includes(dayjs(date).day()),
    );

    test.beforeEach(async ({ page }) => {
        await login(page);
    });

    // Through the SDK: deleting a whole month in the UI takes a visit each.
    test.afterEach(async () => {
        const { app, auth, db } = emulatorClient(`generator-${Date.now()}`);
        await signInWithEmailAndPassword(auth, E2E_EMAIL, E2E_PASSWORD);
        const generated = await getDocs(
            query(
                collection(db, 'seasons', ACTIVE_SEASON, 'trainings'),
                where('date', '>=', month.toDate()),
                where('date', '<', month.add(1, 'month').toDate()),
            ),
        );
        await Promise.all(generated.docs.map((d) => deleteDoc(d.ref)));
        await deleteApp(app);
    });

    test("creates the month's training days once", async ({ page }) => {
        await viewTrainingMonth(page, month);
        await page.goto('/training');

        const open = async () => {
            await openTrainingActions(page);
            await page
                .getByRole('menuitem', { name: 'Bulk genereren' })
                .click();
            return page.getByRole('dialog', {
                name: 'Trainingen voor een maand genereren',
            });
        };

        const dialog = await open();
        await expect(dialog).toContainText(`${days.length} nieuwe trainingen`);
        await dialog.getByRole('button', { name: 'Bulk genereren' }).click();
        await expect(dialog).toBeHidden();

        // A second tab renders what came back from the server.
        const other = await page.context().newPage();
        await other.goto('/training');
        for (const date of daysOf(month)) {
            const cell = other.locator(`[data-date="${date}"]`);
            if (days.includes(date)) await expect(cell).toBeEnabled();
            else await expect(cell).toBeDisabled();
        }
        await other.close();

        const again = await open();
        await expect(again).toContainText(
            'Alle trainingsdagen voor deze maand bestaan al.',
        );
        await again.getByRole('button', { name: 'Annuleren' }).click();
        await expect(again).toBeHidden();
    });
});

test.describe('Training attendance table', () => {
    test.beforeEach(async ({ page }) => {
        await login(page);
        await page.goto('/training');
        await expect(attendanceRegion(page)).toBeVisible({ timeout: 15_000 });
    });

    test('shows a period navigator for week and month, but not for the total', async ({
        page,
    }) => {
        const region = attendanceRegion(page);
        const previous = region.getByRole('button', { name: 'Vorige maand' });

        await expect(
            region.getByRole('tab', { name: 'Totaal', exact: true }),
        ).toHaveAttribute('aria-selected', 'true');
        await expect(previous).toBeHidden();

        await region.getByRole('tab', { name: 'Maand', exact: true }).click();
        await expect(previous).toBeVisible();
        await expect(
            region.getByRole('button', { name: 'Vandaag' }),
        ).toBeVisible();

        await region.getByRole('tab', { name: 'Week', exact: true }).click();
        await expect(previous).toBeHidden();
        await expect(
            region.getByRole('button', { name: 'Vorige week' }),
        ).toBeVisible();

        await region.getByRole('tab', { name: 'Totaal', exact: true }).click();
        await expect(
            region.getByRole('button', { name: 'Vorige week' }),
        ).toBeHidden();
    });

    test('does not navigate beyond the current week or month', async ({
        page,
    }) => {
        const region = attendanceRegion(page);
        const nextWeek = region.getByRole('button', {
            name: 'Volgende week',
        });

        // Anything ahead of today has no attendance to report on yet.
        await region.getByRole('tab', { name: 'Week', exact: true }).click();
        await expect(nextWeek).toBeDisabled();

        await region.getByRole('button', { name: 'Vorige week' }).click();
        await expect(nextWeek).toBeEnabled();

        await nextWeek.click();
        await expect(nextWeek).toBeDisabled();

        await region.getByRole('tab', { name: 'Maand', exact: true }).click();
        // A week can straddle two months, so return to today before asserting.
        await region.getByRole('button', { name: 'Vandaag' }).click();
        await expect(
            region.getByRole('button', { name: 'Volgende maand' }),
        ).toBeDisabled();
    });
});

// The only spec here that does not sign in: the table is for coaches alone.
test.describe('Training attendance table, signed out', () => {
    test('stays hidden', async ({ page }) => {
        await page.goto('/training');

        await expect(page.locator('[data-date]').first()).toBeVisible({
            timeout: 15_000,
        });
        await expect(attendanceRegion(page)).toBeHidden();
    });
});

test.describe('Training calendar month', () => {
    test('is kept within a visit, but a new visit opens on this month', async ({
        page,
    }) => {
        const today = `[data-date="${dayjs().format('YYYY-MM-DD')}"]`;
        // Mid-month, so it never shows as a leading or trailing day.
        const past = `[data-date="${dayjs().subtract(2, 'month').format('YYYY-MM')}-15"]`;

        await page.goto('/training');
        await expect(page.locator(today)).toBeVisible({ timeout: 15_000 });

        const previous = page.getByTestId('calendar-previous-month');
        await previous.click();
        await previous.click();
        await expect(page.locator(past)).toBeVisible();

        await page.goto('/matches');
        await page.goBack();
        await expect(page.locator(past)).toBeVisible({ timeout: 15_000 });

        const newVisit = await page.context().newPage();
        await newVisit.goto('/training');
        await expect(newVisit.locator(today)).toBeVisible({ timeout: 15_000 });
        await newVisit.close();
    });
});
