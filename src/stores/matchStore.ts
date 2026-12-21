import {
    collection,
    collectionGroup,
    deleteDoc,
    doc,
    getDocs,
    increment,
    onSnapshot,
    query,
    setDoc,
    updateDoc,
    where,
} from 'firebase/firestore';
import { defineStore } from 'pinia';

import { db } from '@/firebase';
import { usePlayerStore } from '@/stores/playerStore';
import { useSeasonStore } from '@/stores/seasonStore';
import type {
    Appearance,
    Match,
    MatchDriving,
    MatchGoal,
    MatchVenue,
} from '@/types';
import { isInPeriod } from '@/utils/date';

const resultField = (side: MatchGoal['side']) =>
    side === 'for' ? ('goalsFor' as const) : ('goalsAgainst' as const);

let _unsubscribeMatches: (() => void) | null = null;
let _unsubscribeMatchDetails: (() => void) | null = null;
let _unsubscribeAppearances: (() => void) | null = null;

export const useMatchStore = defineStore('matchStore', {
    state: (): {
        matches: Match[];
        matchesLoaded: boolean;
        selectedMatch: Match | null;
        appearances: Appearance[];
        appearancesLoaded: boolean;
    } => ({
        matches: [],
        matchesLoaded: false,
        selectedMatch: null,
        appearances: [],
        appearancesLoaded: false,
    }),

    actions: {
        /** -----------------------------
         *  MATCHES
         * ----------------------------- */
        fetchMatches(seasonId: string) {
            _unsubscribeMatches?.();
            this.matchesLoaded = false;
            const matchesRef = collection(db, `seasons/${seasonId}/matches`);
            _unsubscribeMatches = onSnapshot(matchesRef, (snapshot) => {
                this.matches = snapshot.docs.map(
                    (doc) => ({ id: doc.id, ...doc.data() }) as Match,
                );
                this.matchesLoaded = true;
            });
        },

        fetchMatchDetails(seasonId: string, matchId: string) {
            _unsubscribeMatchDetails?.();
            const matchRef = doc(db, `seasons/${seasonId}/matches/${matchId}`);
            _unsubscribeMatchDetails = onSnapshot(matchRef, (snap) => {
                const match = snap.exists()
                    ? ({ id: snap.id, ...snap.data() } as Match)
                    : null;
                this.selectedMatch = match;
            });
            this.fetchAppearances(seasonId, matchId);
        },

        updateMatch(
            seasonId: string,
            matchId: string,
            data: MatchVenue & {
                opponent: string;
                date: Date;
                home: boolean;
                referee: string;
                friendly: boolean;
                meetingTime: string;
                goalsFor: number;
                goalsAgainst: number;
            },
        ) {
            const { goalsFor, goalsAgainst, meetingTime, ...match } = data;
            const limit = { for: goalsFor, against: goalsAgainst };
            const seen = { for: 0, against: 0 };
            const goals: MatchGoal[] = [];
            const tallies = [];

            for (const goal of this.selectedMatch?.goals ?? []) {
                seen[goal.side] += 1;

                if (seen[goal.side] <= limit[goal.side]) goals.push(goal);
                else if (goal.playerId)
                    tallies.push(
                        this.updatePlayerGoals(
                            seasonId,
                            matchId,
                            goal.playerId,
                            -1,
                        ),
                    );
            }

            return Promise.all([
                updateDoc(doc(db, `seasons/${seasonId}/matches/${matchId}`), {
                    ...match,
                    'driving.meetingTime': meetingTime,
                    result: { goalsFor, goalsAgainst },
                    goals,
                }),
                ...tallies,
            ]);
        },

        async deleteMatch(seasonId: string, matchId: string) {
            const appearancesRef = collection(
                db,
                `seasons/${seasonId}/matches/${matchId}/appearances`,
            );
            const snapshot = await getDocs(appearancesRef);

            const deletePromises = snapshot.docs.map((doc) =>
                deleteDoc(doc.ref),
            );
            await Promise.all(deletePromises);

            await deleteDoc(doc(db, `seasons/${seasonId}/matches/${matchId}`));
        },

        /** -----------------------------
         *  MATCH TIMER CONTROL
         * ----------------------------- */

        startMatch(seasonId: string, matchId: string) {
            const matchRef = doc(db, `seasons/${seasonId}/matches/${matchId}`);
            const now = Date.now();

            return updateDoc(matchRef, {
                ended: false,
                paused: false,
                startTime: now,
                pausedDuration: 0,
                pausedAt: null,
                half: 1,
                halfTime: false,
            });
        },

        endFirstHalf(seasonId: string, matchId: string) {
            const matchRef = doc(db, `seasons/${seasonId}/matches/${matchId}`);
            const now = Date.now();

            return updateDoc(matchRef, {
                paused: true,
                pausedAt: now,
                halfTime: true,
            });
        },

        startSecondHalf(seasonId: string, matchId: string) {
            const matchRef = doc(db, `seasons/${seasonId}/matches/${matchId}`);
            const now = Date.now();

            return updateDoc(matchRef, {
                half: 2,
                paused: false,
                halfTime: false,
                startTime: now,
                pausedDuration: 0,
                pausedAt: null,
            });
        },

        pauseMatch(seasonId: string, matchId: string) {
            const matchRef = doc(db, `seasons/${seasonId}/matches/${matchId}`);
            const now = Date.now();

            return updateDoc(matchRef, {
                paused: true,
                pausedAt: now,
            });
        },

        resumeMatch(seasonId: string, matchId: string) {
            const matchRef = doc(db, `seasons/${seasonId}/matches/${matchId}`);
            const now = Date.now();
            const match = this.selectedMatch;
            const pausedDuration = match?.pausedDuration ?? 0;
            const pausedAt = match?.pausedAt ?? now;

            return updateDoc(matchRef, {
                paused: false,
                pausedDuration: pausedDuration + (now - pausedAt),
                pausedAt: null,
            });
        },

        setMatchWashing(
            seasonId: string,
            matchId: string,
            washing: string | null,
        ) {
            const matchRef = doc(db, `seasons/${seasonId}/matches/${matchId}`);
            return updateDoc(matchRef, { washing: washing || null });
        },

        updateMatchDriving(
            seasonId: string,
            matchId: string,
            driving: MatchDriving,
        ) {
            const matchRef = doc(db, `seasons/${seasonId}/matches/${matchId}`);
            return setDoc(matchRef, { driving }, { merge: true });
        },

        endMatch(seasonId: string, matchId: string) {
            const matchRef = doc(db, `seasons/${seasonId}/matches/${matchId}`);

            // Pausing on the final whistle freezes the clock, so the match
            // detail can show what it finished on instead of counting forever.
            // Incrementing by 0 fills a missing side with 0 and leaves an
            // existing score alone, so a goalless import still ends at 0-0.
            return updateDoc(matchRef, {
                'result.goalsFor': increment(0),
                'result.goalsAgainst': increment(0),
                ended: true,
                paused: true,
                pausedAt: Date.now(),
                halfTime: false,
            });
        },

        /**
         * Undo a match started by mistake: back to not started, no score, and
         * the goals come off the scorers' tallies too.
         */
        resetMatch(seasonId: string, matchId: string) {
            return Promise.all([
                updateDoc(doc(db, `seasons/${seasonId}/matches/${matchId}`), {
                    ended: false,
                    paused: false,
                    startTime: null,
                    pausedAt: null,
                    pausedDuration: 0,
                    half: null,
                    halfTime: false,
                    result: null,
                    goals: [],
                }),
                ...this.appearances
                    .filter((a) => a.goals > 0)
                    .map((a) =>
                        this.updateAppearance(seasonId, matchId, a.id, {
                            goals: 0,
                        }),
                    ),
            ]);
        },

        /** -----------------------------
         *  APPEARANCES
         * ----------------------------- */
        fetchAppearances(seasonId: string, matchId?: string) {
            _unsubscribeAppearances?.();
            this.appearancesLoaded = false;
            const q = matchId
                ? collection(
                      db,
                      `seasons/${seasonId}/matches/${matchId}/appearances`,
                  )
                : query(
                      collectionGroup(db, 'appearances'),
                      where('seasonId', '==', seasonId),
                  );

            _unsubscribeAppearances = onSnapshot(q, (snapshot) => {
                this.appearances = snapshot.docs.map((doc) => {
                    const data = doc.data() as Appearance;
                    return {
                        id: doc.id,
                        playerId: data.playerId,
                        seasonId: data.seasonId,
                        matchId:
                            matchId ??
                            doc.ref.parent.parent?.id ??
                            data.matchId,
                        present: data.present ?? false,
                        goals: data.goals ?? 0,
                        isGoalkeeper: data.isGoalkeeper ?? false,
                    };
                });
                this.appearancesLoaded = true;
            });
        },

        addAppearance(
            seasonId: string,
            matchId: string,
            appearance: Appearance,
        ) {
            return setDoc(
                doc(
                    db,
                    `seasons/${seasonId}/matches/${matchId}/appearances`,
                    appearance.id,
                ),
                appearance,
            );
        },

        updateAppearance(
            seasonId: string,
            matchId: string,
            appearanceId: string,
            data: Partial<Appearance>,
        ) {
            return updateDoc(
                doc(
                    db,
                    `seasons/${seasonId}/matches/${matchId}/appearances/${appearanceId}`,
                ),
                data,
            );
        },

        deleteAppearance(
            seasonId: string,
            matchId: string,
            appearanceId: string,
        ) {
            return deleteDoc(
                doc(
                    db,
                    `seasons/${seasonId}/matches/${matchId}/appearances/${appearanceId}`,
                ),
            );
        },

        /** -----------------------------
         *  GOALS
         * ----------------------------- */

        /**
         * Put a goal on the board, on the timeline and on its scorer's tally
         * in one go, so the score never runs ahead of the timeline.
         */
        logGoal(seasonId: string, matchId: string, goal: MatchGoal) {
            return Promise.all([
                updateDoc(doc(db, `seasons/${seasonId}/matches/${matchId}`), {
                    'result.goalsFor': increment(goal.side === 'for' ? 1 : 0),
                    'result.goalsAgainst': increment(
                        goal.side === 'against' ? 1 : 0,
                    ),
                    goals: [...(this.selectedMatch?.goals ?? []), goal],
                }),
                goal.playerId
                    ? this.updatePlayerGoals(
                          seasonId,
                          matchId,
                          goal.playerId,
                          1,
                      )
                    : null,
            ]);
        },

        /**
         * Undo the last goal for one side: the score, the timeline entry and
         * the scorer's tally all step back together.
         */
        removeLastGoal(
            seasonId: string,
            matchId: string,
            side: MatchGoal['side'],
        ) {
            const field = resultField(side);
            const score = this.selectedMatch?.result?.[field] ?? 0;

            if (score <= 0) return;

            // A score ahead of its timeline has untracked goals; take one of
            // those first rather than a logged goal.
            const goals = [...(this.selectedMatch?.goals ?? [])];
            const sides = goals.map((goal) => goal.side);
            const logged = sides.filter((s) => s === side).length;
            const removed =
                logged >= score
                    ? goals.splice(sides.lastIndexOf(side), 1)[0]
                    : null;

            return Promise.all([
                updateDoc(doc(db, `seasons/${seasonId}/matches/${matchId}`), {
                    [`result.${field}`]: increment(-1),
                    goals,
                }),
                removed?.playerId
                    ? this.updatePlayerGoals(
                          seasonId,
                          matchId,
                          removed.playerId,
                          -1,
                      )
                    : null,
            ]);
        },

        updatePlayerGoals(
            seasonId: string,
            matchId: string,
            playerId: string,
            delta: 1 | -1,
        ) {
            const appearance = this.appearances.find(
                (a) => a.playerId === playerId,
            );

            if (!appearance) return;
            if (delta < 0 && appearance.goals <= 0) return;

            return updateDoc(
                doc(
                    db,
                    `seasons/${seasonId}/matches/${matchId}/appearances/${appearance.id}`,
                ),
                { goals: increment(delta) },
            );
        },
    },

    getters: {
        periodMatches(state): Match[] {
            const period = useSeasonStore().selectedPeriod;
            return period
                ? state.matches.filter(
                      (m) => !m.friendly && isInPeriod(m.date.toDate(), period),
                  )
                : state.matches;
        },
        /** Player statistics only count matches that have ended. */
        endedAppearances(state): Appearance[] {
            const ids = new Set(
                this.periodMatches.filter((m) => m.ended).map((m) => m.id),
            );
            return state.appearances.filter((a) => ids.has(a.matchId));
        },
        presentPlayersWithNames: (state) => {
            const playerStore = usePlayerStore();
            return state.appearances
                .filter((a) => a.present)
                .map((a) => ({
                    ...a,
                    playerName:
                        playerStore.getPlayerById(a.playerId)?.name ?? '',
                }));
        },
    },
});
