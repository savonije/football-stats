import { createPinia, setActivePinia } from 'pinia';
import { expect, test, vi } from 'vite-plus/test';

import { useMatchStore } from '@/stores/matchStore';
import type { Appearance, Match } from '@/types';

vi.mock('@/firebase', () => ({ db: {}, auth: {} }));

test('endedAppearances leaves out matches that have not ended', () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
    setActivePinia(createPinia());
    const store = useMatchStore();

    store.matches = [
        { id: 'played', ended: true },
        { id: 'upcoming', ended: false },
    ] as Match[];
    store.appearances = [
        { id: 'a', matchId: 'played' },
        { id: 'b', matchId: 'upcoming' },
    ] as Appearance[];

    expect(store.endedAppearances.map((a) => a.id)).toEqual(['a']);
});
