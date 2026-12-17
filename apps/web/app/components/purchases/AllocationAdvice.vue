<script setup lang="ts">
import type { MethodAdvice } from "@G-stock/core/allocation-advice";
import { ALLOCATION_METHOD_LABELS } from "@G-stock/core/labels";

/** Répartition des frais proposée d'après les articles, avec ses raisons. */
const { items } = defineProps<{
  items: readonly (MethodAdvice & {
    /** Ce que la méthode répartit (« Fret »). */
    label: string;
    /** La saisie suit déjà cette méthode. */
    followed: boolean;
  })[];
}>();
const emit = defineEmits<{ apply: [] }>();

const icons = useIcons();
const isFollowed = computed(() => items.every((item) => item.followed));
</script>

<template>
  <UAlert
    :color="isFollowed ? 'success' : 'info'"
    variant="subtle"
    :icon="isFollowed ? icons.success : icons.calculate"
    :title="isFollowed ? 'Répartition conseillée appliquée' : 'Répartition conseillée'"
    :actions="
      isFollowed
        ? []
        : [{ label: 'Appliquer', size: 'sm', variant: 'solid', onClick: () => emit('apply') }]
    "
  >
    <template #description>
      <ul class="space-y-1">
        <li v-for="item in items" :key="item.label">
          <span class="font-medium">
            {{ item.label }} : {{ ALLOCATION_METHOD_LABELS[item.method].toLowerCase() }}.
          </span>
          {{ item.reason }}
        </li>
      </ul>
    </template>
  </UAlert>
</template>
