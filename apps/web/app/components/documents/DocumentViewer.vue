<script setup lang="ts">
import DocumentPages from "~/components/documents/DocumentPages.vue";

/**
 * Lecteur de documents de l'application : le PDF se lit ici, en grand, et ne se télécharge que si
 * on le demande. Ouvert par `useDocumentViewer().open(…)`.
 */
const { isOpen, viewed } = useDocumentViewer();
const icons = useIcons();
const notify = useNotify();
const desktop = useDesktop();

const ZOOM_LEVELS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3] as const;
const DEFAULT_ZOOM = ZOOM_LEVELS.indexOf(1);
const zoomIndex = ref(DEFAULT_ZOOM);
const zoom = computed(() => ZOOM_LEVELS[zoomIndex.value] ?? 1);

const file = shallowRef<Blob | null>(null);
const position = ref({ count: 0, current: 0 });
watch(
  () => viewed.value?.url,
  () => {
    file.value = null;
    position.value = { count: 0, current: 0 };
    zoomIndex.value = DEFAULT_ZOOM;
  },
);
const onPage = (current: number, count: number) => {
  position.value = { count, current };
};

const downloadUrl = computed(() => {
  const url = viewed.value?.url ?? "";
  return `${url}${url.includes("?") ? "&" : "?"}telecharger`;
});

const run = async (action: () => Promise<unknown>, failure: string) => {
  try {
    await action();
  } catch (error) {
    notify.error(failure, error);
  }
};
const menuItems = computed(() => {
  const path = viewed.value?.filePath;
  if (!path || !desktop.isDesktop) {
    return [];
  }
  return [
    {
      icon: icons.external,
      label: "Ouvrir avec le lecteur du PC",
      onSelect: () => run(() => desktop.openFile(path), "Ouverture impossible"),
    },
    {
      icon: icons.folderOpen,
      label: "Afficher dans son dossier",
      onSelect: () => run(() => desktop.revealFile(path), "Dossier introuvable"),
    },
  ];
});
</script>

<template>
  <USlideover
    v-model:open="isOpen"
    :title="viewed?.title ?? 'Document'"
    :description="viewed?.filePath"
    :ui="{
      body: 'p-0 sm:p-0 overflow-hidden',
      content: 'max-w-full sm:max-w-6xl',
      description: 'truncate text-xs',
      footer: 'flex-wrap justify-between gap-2',
      title: 'truncate pe-8',
      wrapper: 'min-w-0',
    }"
  >
    <template #body>
      <DocumentPages
        v-if="viewed && isOpen"
        :kind="viewed.kind"
        :title="viewed.title"
        :url="viewed.url"
        :zoom="zoom"
        @loaded="file = $event"
        @page="onPage"
      />
    </template>

    <template #footer>
      <div class="flex items-center gap-1">
        <UButton
          color="neutral"
          variant="ghost"
          :icon="icons.minus"
          aria-label="Réduire"
          :disabled="zoomIndex === 0"
          @click="zoomIndex -= 1"
        />
        <UButton
          color="neutral"
          variant="ghost"
          class="min-w-18 shrink-0 justify-center tabular-nums"
          :label="`${Math.round(zoom * 100)} %`"
          title="Revenir à la largeur de la page"
          @click="zoomIndex = DEFAULT_ZOOM"
        />
        <UButton
          color="neutral"
          variant="ghost"
          :icon="icons.plus"
          aria-label="Agrandir"
          :disabled="zoomIndex === ZOOM_LEVELS.length - 1"
          @click="zoomIndex += 1"
        />
        <span v-if="position.count > 1" class="text-muted ms-2 text-sm tabular-nums">
          Page {{ position.current }} / {{ position.count }}
        </span>
      </div>
      <div class="flex items-center gap-2">
        <UDropdownMenu v-if="menuItems.length > 0" :items="menuItems" :content="{ align: 'end' }">
          <UButton
            color="neutral"
            variant="ghost"
            :icon="icons.ellipsis"
            aria-label="Autres actions"
          />
        </UDropdownMenu>
        <UButton
          v-if="viewed?.kind === 'pdf'"
          color="neutral"
          variant="outline"
          :icon="icons.print"
          label="Imprimer"
          class="max-sm:hidden"
          :disabled="!file"
          @click="file && printPdf(file)"
        />
        <UButton :icon="icons.download" label="Télécharger" :to="downloadUrl" external />
      </div>
    </template>
  </USlideover>
</template>
