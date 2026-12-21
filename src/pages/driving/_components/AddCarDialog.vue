<script setup lang="ts">
    import { computed, ref } from 'vue';
    import { useI18n } from 'vue-i18n';

    import DialogFooter from '@/components/dialogs/DialogFooter.vue';

    import { useAppToast } from '@/composables/useAppToast';
    import { useMatchStore } from '@/stores/matchStore';
    import { usePlayerStore } from '@/stores/playerStore';
    import { useSeasonStore } from '@/stores/seasonStore';
    import type { DrivingPlan } from '@/utils/driving';
    import { isNeverDriverInSeason } from '@/utils/playerSeason';

    const open = defineModel<boolean>('open');
    const { plan, replacing } = defineProps<{
        plan: DrivingPlan;
        replacing?: { index: number; playerId: string };
    }>();

    const matchStore = useMatchStore();
    const playerStore = usePlayerStore();
    const seasonStore = useSeasonStore();
    const toast = useAppToast();
    const { t } = useI18n();

    const mode = ref<'auto' | 'manual'>('auto');
    const pick = ref<string | null>(null);
    const loading = ref(false);

    const modeOptions = computed(() => [
        { label: t('driving.addExtraCar.auto'), value: 'auto' },
        { label: t('driving.addExtraCar.manual'), value: 'manual' },
    ]);

    const nameOf = (playerId: string) =>
        playerStore.getPlayerById(playerId)?.name ?? '?';

    const nextName = computed(() =>
        plan.next
            ? t('driving.addExtraCar.nextParent', { name: nameOf(plan.next) })
            : t('driving.addExtraCar.nobody'),
    );

    const parentOptions = computed(() => {
        const driving = new Set(plan.drivers);
        return playerStore
            .playersInSeason(seasonStore.currentSeason)
            .filter(
                (player) =>
                    !driving.has(player.id) &&
                    !isNeverDriverInSeason(player, seasonStore.currentSeason),
            )
            .map((player) => ({
                label: `${t('driving.parentOf')} ${player.name}`,
                value: player.id,
            }));
    });

    const canSave = computed(() =>
        mode.value === 'manual' ? !!pick.value : !!plan.next || !!replacing,
    );

    // Replacing with nobody left still marks the parent as unable to drive
    // and leaves the place empty.
    const save = async () => {
        const playerId = mode.value === 'manual' ? pick.value : plan.next;

        const excluded = (plan.match.driving?.excluded ?? []).filter(
            (id) => id !== playerId,
        );

        loading.value = true;
        try {
            await matchStore.updateMatchDriving(
                seasonStore.currentSeason,
                plan.match.id,
                replacing
                    ? {
                          drivers: plan.drivers
                              .map((id, i) =>
                                  i === replacing.index ? playerId : id,
                              )
                              .filter((id) => id !== null),
                          excluded: [...excluded, replacing.playerId],
                      }
                    : { drivers: [...plan.drivers, playerId!], excluded },
            );
            toast.success(t('common.changesSaved'));
            open.value = false;
        } finally {
            loading.value = false;
        }
    };
</script>

<template>
    <UModal
        v-model:open="open"
        :description="
            replacing
                ? t('driving.cannotDriveLabel', {
                      name: nameOf(replacing.playerId),
                  })
                : plan.match.opponent
        "
        :title="
            replacing
                ? t('driving.addExtraCar.replaceTitle')
                : t('driving.addExtraCar.title')
        "
        :ui="{ content: 'w-md' }"
    >
        <template #body>
            <UTabs
                v-model="mode"
                class="mb-3"
                :content="false"
                :items="modeOptions"
                size="sm"
                :ui="{ list: 'w-full', trigger: 'flex-1' }"
                variant="pill"
                data-testid="car-mode"
            />

            <USelectMenu
                v-if="mode === 'manual'"
                v-model="pick"
                class="w-full"
                :aria-label="t('driving.addExtraCar.pickPlaceholder')"
                :items="parentOptions"
                :placeholder="t('driving.addExtraCar.pickPlaceholder')"
                size="lg"
                value-key="value"
                data-testid="car-parent"
            />

            <UAlert
                v-else
                color="info"
                :description="
                    t('driving.addExtraCar.autoHelp', { name: nextName })
                "
                icon="i-lucide-info"
                variant="subtle"
            />
        </template>

        <template #footer>
            <DialogFooter
                :confirm-label="t('common.add')"
                confirm-icon="i-lucide-plus"
                :disabled="!canSave"
                :loading="loading"
                @cancel="open = false"
                @confirm="save"
            />
        </template>
    </UModal>
</template>
