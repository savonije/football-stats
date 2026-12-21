import { expect, test } from '@playwright/test';
import dayjs from 'dayjs';

import {
    acceptConfirm,
    createMatch,
    deleteMatch,
    login,
    openMenu,
    uniqueLabel,
} from './helpers/app';

const CLUB_NAME = process.env.VITE_CLUBNAME ?? '';

test.describe('Match timer lifecycle', () => {
    let matchUrl = '';

    test.beforeEach(async ({ page }) => {
        await login(page);
    });

    test.afterEach(async ({ page }) => {
        if (matchUrl) await deleteMatch(page, matchUrl);
        matchUrl = '';
    });

    test('sets and clears the kickoff time', async ({ page }) => {
        matchUrl = await createMatch(page, uniqueLabel('E2E aftrap'));

        const setKickoff = async (time: string) => {
            await page.getByRole('button', { name: 'Meer opties' }).click();
            await page
                .getByRole('menuitem', { name: 'Wedstrijd bewerken' })
                .click();

            const dialog = page.getByRole('dialog', {
                name: 'Wedstrijd bewerken',
            });
            await dialog.getByLabel('Aftrap').fill(time);
            await dialog.getByRole('button', { name: 'Opslaan' }).click();
            await expect(dialog).toBeHidden();
        };

        // A second tab renders what came back from the server.
        const serverInfo = async () => {
            const other = await page.context().newPage();
            await other.goto(matchUrl);
            const info = other.getByTestId('match-hero');
            await expect(info).toBeVisible();
            return { other, info };
        };

        await setKickoff('10:15');
        const first = await serverInfo();
        await expect(first.info).toContainText('10:15');
        await first.other.close();

        await setKickoff('');
        const second = await serverInfo();
        await expect(second.info).not.toContainText('Aftrap');
        await second.other.close();
    });

    test('asks before editing a match played over two weeks ago', async ({
        page,
    }) => {
        // A day of its own, and a home match so the driving rota ignores it.
        matchUrl = await createMatch(page, uniqueLabel('E2E oud'), {
            date: dayjs().subtract(20, 'day').format('YYYY-MM-DD'),
        });

        const confirmation = page.getByRole('alertdialog');
        const editDialog = page.getByRole('dialog', {
            name: 'Wedstrijd bewerken',
        });
        const openEdit = async () => {
            await page.getByRole('button', { name: 'Meer opties' }).click();
            await page
                .getByRole('menuitem', { name: 'Wedstrijd bewerken' })
                .click();
            await expect(confirmation).toContainText(
                'langer dan 2 weken geleden gespeeld',
            );
        };

        await openEdit();
        await confirmation.getByRole('button', { name: 'Annuleren' }).click();
        await expect(confirmation).toBeHidden();
        await expect(editDialog).toBeHidden();

        await openEdit();
        await acceptConfirm(page, 'Bewerken');
        await expect(editDialog).toBeVisible();
        await editDialog.getByRole('button', { name: 'Annuleren' }).click();
        await expect(editDialog).toBeHidden();

        // A player's statistics are guarded the same way.
        await page
            .getByRole('button', { name: 'Statistieken bewerken' })
            .first()
            .click();
        await expect(confirmation).toContainText(
            'langer dan 2 weken geleden gespeeld',
        );
    });

    test('pauses and resumes the clock for every viewer', async ({ page }) => {
        // Jumps time instead of waiting minutes; createMatch's goto loads it.
        await page.clock.install();
        matchUrl = await createMatch(page, uniqueLabel('E2E pauze'));

        const hero = page.getByTestId('match-hero');
        const clock = page.getByTestId('match-clock');
        const seconds = async () => {
            const [minutes = 0, secs = 0] = (await clock.innerText())
                .split(':')
                .map(Number);
            return minutes * 60 + secs;
        };

        await page.getByRole('button', { name: 'Start wedstrijd' }).click();
        await page.clock.fastForward(60_000);
        await expect(clock).toHaveText(/^1:0\d$/);

        await page.getByRole('button', { name: 'Pauzeren' }).click();
        await expect(hero).toContainText('Gepauzeerd');
        await expect(hero).toContainText('klok staat stil');
        const frozen = await clock.innerText();

        await test.step('a second viewer sees the same stopped clock', async () => {
            // Its own Firestore client and its own, unjumped clock: a paused
            // match reads only the stored timestamps.
            const viewer = await page.context().newPage();
            await viewer.goto(matchUrl);
            await expect(viewer.getByTestId('match-hero')).toContainText(
                'Gepauzeerd',
            );
            await expect(viewer.getByTestId('match-clock')).toHaveText(frozen);
            await viewer.close();
        });

        // Two paused minutes must not count once the clock runs again.
        await page.clock.fastForward(120_000);
        await expect(clock).toHaveText(frozen);

        const before = await seconds();
        await page.getByRole('button', { name: 'Hervatten' }).click();
        await expect(hero).not.toContainText('Gepauzeerd');
        await page.clock.fastForward(60_000);
        await expect
            .poll(async () => (await seconds()) - before)
            .toBeGreaterThanOrEqual(60);
        expect((await seconds()) - before).toBeLessThan(70);
    });

    test('resets a match started by mistake', async ({ page }) => {
        matchUrl = await createMatch(page, uniqueLabel('E2E reset'));

        await page.getByRole('button', { name: 'Start wedstrijd' }).click();
        await expect(page.getByTestId('match-status')).toHaveText('1e helft');

        await page
            .getByRole('button', { name: 'Doelpunt voor toevoegen' })
            .click();
        const dialog = page.getByRole('dialog', { name: 'Doelpuntenmaker' });
        await dialog.getByTestId('goal-scorer').click();
        await page.getByRole('option').first().click();
        await dialog.getByRole('button', { name: 'Opslaan' }).click();
        await expect(page.getByTestId('appearance-goals')).toHaveText('1');

        await page.getByRole('button', { name: 'Meer opties' }).click();
        await page
            .getByRole('menuitem', { name: 'Wedstrijd resetten' })
            .click();
        await acceptConfirm(page, 'Wedstrijd resetten');

        // A second tab renders what came back from the server.
        const viewer = await page.context().newPage();
        await viewer.goto(matchUrl);
        await expect(
            viewer.getByRole('button', { name: 'Start wedstrijd' }),
        ).toBeVisible();
        await expect(viewer.getByTestId('match-clock')).toHaveText('0:00');
        await expect(viewer.getByTestId('goal-timeline-item')).toHaveCount(0);
        await expect(viewer.getByTestId('appearance').first()).toBeVisible();
        await expect(viewer.getByTestId('appearance-goals')).toHaveCount(0);
        await viewer.close();

        // Before kick-off the board reads 0 whatever is stored, so only a
        // restart shows the old score is really gone.
        await page.getByRole('button', { name: 'Start wedstrijd' }).click();
        await expect(page.getByTestId('match-status')).toHaveText('1e helft');
        await expect(page.getByTestId('score-for')).toHaveText('0');
    });

    test('runs a match from kick-off to full time', async ({ page }) => {
        matchUrl = await createMatch(page, uniqueLabel('E2E timer'));

        const clock = page.getByTestId('match-clock');
        const status = page.getByTestId('match-status');
        await expect(clock).toHaveText('0:00');

        await test.step('kick off the first half', async () => {
            await page.getByRole('button', { name: 'Start wedstrijd' }).click();

            await expect(status).toHaveText('1e helft');
            await expect(clock).not.toHaveText('0:00', { timeout: 5000 });
        });

        await test.step('record goals and revert them', async () => {
            const squad = page.getByTestId('appearance');
            await expect(squad.first()).toBeVisible({ timeout: 15_000 });

            const timeline = page.getByTestId('goal-timeline-item');
            const scoreFor = page.getByTestId('score-for');
            const scoreAgainst = page.getByTestId('score-against');

            /** Score for us, returning the scorer picked. */
            const scoreForUs = async ({ ownGoal = false } = {}) => {
                const logged = await timeline.count();
                const score = await scoreFor.innerText();

                await page
                    .getByRole('button', { name: 'Doelpunt voor toevoegen' })
                    .click();

                const dialog = page.getByRole('dialog', {
                    name: 'Doelpuntenmaker',
                });

                // Board and timeline both wait for a scorer.
                await expect(dialog).toBeVisible();
                await expect(scoreFor).toHaveText(score);
                await expect(timeline).toHaveCount(logged);

                if (ownGoal) {
                    await dialog
                        .getByRole('button', {
                            name: 'Eigen doelpunt tegenstander',
                        })
                        .click();
                    await expect(dialog).toBeHidden();
                    return '';
                }

                await dialog.locator('[data-testid="goal-scorer"]').click();

                const choice = page.getByRole('option').first();
                const label = (await choice.innerText()).trim();
                await choice.click();

                await dialog.getByRole('button', { name: 'Opslaan' }).click();
                await expect(dialog).toBeHidden();

                return label;
            };

            const revert = async (side: 'voor' | 'tegen') => {
                await page
                    .getByRole('button', {
                        name: `Doelpunt ${side} verwijderen`,
                    })
                    .click();

                // Our own goals carry a minute that cannot be restored, so
                // removing one asks first.
                if (side === 'voor') await acceptConfirm(page, 'Verwijderen');

                await expect(
                    side === 'voor' ? scoreFor : scoreAgainst,
                ).toHaveText('0');
                await expect(timeline).toHaveCount(0);
            };

            await test.step('a goal by one of ours', async () => {
                const scorer = await scoreForUs();

                await expect(scoreFor).toHaveText('1');
                await expect(timeline).toHaveCount(1);
                await expect(timeline.first()).toContainText(scorer);
                await expect(timeline.first()).toContainText("'");

                await test.step('backing out of the removal', async () => {
                    await page
                        .getByRole('button', {
                            name: 'Doelpunt voor verwijderen',
                        })
                        .click();
                    const confirmation = page.getByRole('alertdialog');
                    await confirmation
                        .getByRole('button', { name: 'Annuleren' })
                        .click();
                    await expect(confirmation).toBeHidden();

                    await expect(scoreFor).toHaveText('1');
                    await expect(timeline).toHaveCount(1);
                });

                await revert('voor');
            });

            await test.step('cancelling the scorer leaves the score alone', async () => {
                const scorer = await scoreForUs();

                await page
                    .getByRole('button', { name: 'Doelpunt voor toevoegen' })
                    .click();
                const dialog = page.getByRole('dialog', {
                    name: 'Doelpuntenmaker',
                });
                await dialog.getByRole('button', { name: 'Annuleren' }).click();
                await expect(dialog).toBeHidden();

                await expect(scoreFor).toHaveText('1');
                await expect(timeline).toHaveCount(1);
                await expect(timeline.first()).toContainText(scorer);

                await revert('voor');
            });

            await test.step('an own goal by the opponent', async () => {
                await scoreForUs({ ownGoal: true });

                await expect(scoreFor).toHaveText('1');
                await expect(timeline).toHaveCount(1);
                await expect(timeline.first()).toContainText('Eigen doelpunt');

                await revert('voor');
            });

            await test.step('lowering the score in the edit dialog', async () => {
                const first = await scoreForUs();
                await scoreForUs();

                await expect(scoreFor).toHaveText('2');
                await expect(timeline).toHaveCount(2);

                await page.getByRole('button', { name: 'Meer opties' }).click();
                await page
                    .getByRole('menuitem', { name: 'Wedstrijd bewerken' })
                    .click();

                const dialog = page.getByRole('dialog', {
                    name: 'Wedstrijd bewerken',
                });
                const goals = dialog.getByLabel(CLUB_NAME);

                await goals.click();
                await goals.press('ArrowDown');

                await dialog.getByRole('button', { name: 'Opslaan' }).click();
                await expect(dialog).toBeHidden();

                // The later goal is dropped, the first one survives.
                await expect(scoreFor).toHaveText('1');
                await expect(timeline).toHaveCount(1);
                await expect(timeline.first()).toContainText(first);

                await revert('voor');
            });
        });

        await test.step('end the first half', async () => {
            await page.getByRole('button', { name: 'Einde 1e helft' }).click();
            await acceptConfirm(page, 'Eerste helft beëindigen');

            await expect(status).toHaveText('1e helft gespeeld');
            await expect(
                page.getByRole('button', { name: 'Start 2e helft' }),
            ).toBeVisible();
        });

        await test.step('start the second half', async () => {
            await page.getByRole('button', { name: 'Start 2e helft' }).click();

            await expect(status).toHaveText('2e helft');
            // The clock resumes at the half-duration offset, not at zero.
            await expect(clock).not.toHaveText('0:00');
        });

        await test.step('end the match', async () => {
            await page.getByRole('button', { name: 'Einde wedstrijd' }).click();
            await acceptConfirm(page, 'Wedstrijd beëindigen');

            await expect(page.getByText('Wedstrijd beëindigd')).toBeVisible();

            // The running clock is replaced by the time it finished on, so the
            // live clock is gone rather than frozen in place.
            await expect(clock).toBeHidden();
            await expect(page.getByTestId('match-final-time')).toBeVisible();
        });

        await test.step('a second viewer sees the ended match', async () => {
            // A second tab has its own Firestore client, so what it renders
            // came from the server. A reload cannot tell that apart from the
            // acting page's local cache.
            const viewer = await page.context().newPage();
            await viewer.goto(matchUrl);

            await expect(viewer.getByText('Wedstrijd beëindigd')).toBeVisible();
            await viewer.close();
        });
    });
});

test('adding a match asks for an opponent', async ({ page }) => {
    await login(page);
    await openMenu(page);
    await page.getByRole('button', { name: 'Wedstrijd toevoegen' }).click();

    const dialog = page.getByRole('dialog', { name: 'Wedstrijd toevoegen' });
    await expect(dialog.getByLabel('Tegenstander')).toHaveValue('');
    await dialog.getByRole('button', { name: 'Toevoegen' }).click();

    // Not by role: an open modal marks the toast region aria-hidden. A toast
    // briefly has a live-region copy as well, hence first().
    await expect(
        page
            .getByText('Vul alle verplichte velden in')
            .filter({ visible: true })
            .first(),
    ).toBeVisible();
    await expect(dialog).toBeVisible();
});
