<script setup lang="ts">
import type { DocumentPart } from "~/utils/documentParts";

/** Pages et photos du document lu, à côté des lignes à vérifier. */
const { parts } = defineProps<{ parts: readonly DocumentPart[] }>();
const active = defineModel<number>("active", { required: true });

const icons = useIcons();

const current = computed(() => parts[active.value]);
const imageUrl = useObjectUrl(computed(() => current.value?.image ?? undefined));
const zoomed = ref(false);

const show = (index: number) => {
  active.value = Math.min(Math.max(index, 0), parts.length - 1);
};
</script>

<template>
  <div class="flex min-h-0 flex-col gap-2">
    <div class="flex items-center gap-1">
      <UButton
        color="neutral"
        variant="ghost"
        size="sm"
        :icon="icons.chevronLeft"
        aria-label="Page précédente"
        :disabled="active === 0"
        @click="show(active - 1)"
      />
      <p class="text-muted min-w-0 flex-1 truncate text-center text-xs" :title="current?.label">
        {{ active + 1 }} / {{ parts.length }} · {{ current?.label }}
      </p>
      <UButton
        color="neutral"
        variant="ghost"
        size="sm"
        :icon="icons.chevronRight"
        aria-label="Page suivante"
        :disabled="active >= parts.length - 1"
        @click="show(active + 1)"
      />
    </div>
    <div class="border-default bg-elevated/50 min-h-0 flex-1 overflow-auto rounded-lg border">
      <button
        v-if="imageUrl"
        type="button"
        class="block min-w-full"
        :class="zoomed ? 'w-max cursor-zoom-out' : 'w-full cursor-zoom-in'"
        :aria-label="zoomed ? 'Réduire la page' : 'Agrandir la page'"
        @click="zoomed = !zoomed"
      >
        <img
          :src="imageUrl"
          :alt="current?.label ?? 'Document'"
          :class="zoomed ? 'max-w-none' : 'w-full'"
        />
      </button>
      <pre v-else class="p-3 text-xs whitespace-pre-wrap">{{ current?.text }}</pre>
    </div>
  </div>
</template>
