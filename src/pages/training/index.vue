<script setup lang="ts">
    import { useSessionStorage } from '@vueuse/core';
    import dayjs from 'dayjs';
    import { computed, onMounted, watch } from 'vue';

    import AdminOnlyNote from '@/components/ui/AdminOnlyNote.vue';
    import ProgressSpinner from '@/components/ui/ProgressSpinner.vue';
    import TrainingActionsMenu from '@/pages/training/_components/TrainingActionsMenu.vue';
    import TrainingAttendanceTable from '@/pages/training/_components/TrainingAttendanceTable.vue';
    import TrainingMonthCalendar from '@/pages/training/_components/TrainingMonthCalendar.vue';

    import { useIsAdmin } from '@/composables/useIsAdmin';
    import { usePlayerStore } from '@/stores/playerStore';
    import { useSeasonStore } from '@/stores/seasonStore';
    import { useTrainingStore } from '@/stores/trainingStore';
    import { isGuestInSeason } from '@/utils/playerSeason';
    import { attendanceStatus } from '@/utils/training';

    const trainingStore = useTrainingStore();
    const isAdmin = useIsAdmin();
    const seasonStore = useSeasonStore();
    const playerStore = usePlayerStore();

    const VIEW_MONTH_KEY = 'trainingViewMonth';

    // The month currently shown in the calendar; the generator targets it.
    // Kept for the session only: navigating into a training and back restores
    // the month, a new visit starts at the current one.
    const storedMonth = useSessionStorage(
        VIEW_MONTH_KEY,
        dayjs().format('YYYY-MM'),
    );
    const viewMonth = computed<Date>({
        get: () => dayjs(storedMonth.value).toDate(),
        set: (month) => (storedMonth.value = dayjs(month).format('YYYY-MM')),
    });

    const attendeeIds = computed(() =>
        playerStore
            .playersInSeason(seasonStore.currentSeason)
            .filter((p) => !isGuestInSeason(p, seasonStore.currentSeason))
            .map((p) => p.id),
    );

    const rows = computed(() =>
        trainingStore.trainings.map((training) => ({
            id: training.id,
            date: training.date,
            cancelled: training.cancelled ?? false,
            presentCount: training.presentPlayerIds?.length ?? 0,
            unmarkedCount: attendeeIds.value.filter(
                (id) => attendanceStatus(id, training) === 'unmarked',
            ).length,
        })),
    );

    onMounted(() => {
        trainingStore.fetchTrainings(seasonStore.currentSeason);
        playerStore.fetchPlayers();
    });

    watch(
        () => seasonStore.currentSeason,
        (seasonId) => trainingStore.fetchTrainings(seasonId),
    );
</script>

<template>
    <div class="mb-6 flex items-start justify-between gap-4">
        <p class="text-primary-800 mb-0 max-w-2xl text-sm">
            {{ $t('training.intro') }}
        </p>
        <TrainingActionsMenu :month="viewMonth" />
    </div>

    <div
        v-if="!trainingStore.trainingsLoaded"
        class="justify-content-center flex"
    >
        <ProgressSpinner />
    </div>

    <TrainingMonthCalendar v-else v-model:month="viewMonth" :trainings="rows" />

    <section v-if="isAdmin" class="mt-20" aria-labelledby="attendance-overview">
        <h2
            id="attendance-overview"
            class="text-primary-900 mb-1 text-lg font-bold"
        >
            {{ $t('training.attendanceOverview') }}
        </h2>
        <AdminOnlyNote class="mb-3" />
        <TrainingAttendanceTable />
    </section>
</template>
