<script setup lang="ts">
import type { AttachmentOwner } from "@G-stock/api/schemas/attachments";
import { ACCEPTED_FILES, formatFileSize } from "@G-stock/core/files";
import { formatDate } from "@G-stock/core/format";
import { useMutation, useQuery } from "@tanstack/vue-query";

import ConfirmDialog from "~/components/common/ConfirmDialog.vue";
import type { AttachmentRow } from "~/types/api";

/**
 * Fichiers joints à une simulation ou à une commande : devis, factures, photos. Tant que l'objet
 * n'est pas enregistré, les fichiers attendent dans `pending` et partent avec lui.
 */
const { owner = null } = defineProps<{ owner?: AttachmentOwner | null }>();
const pending = defineModel<File[]>("pending", { default: () => [] });

const icons = useIcons();
const notify = useNotify();
const desktop = useDesktop();
const { $orpc } = useNuxtApp();
const { upload, uploading } = useAttachments();

const attachments = useQuery(
  computed(() => ({
    ...$orpc.attachments.list.queryOptions({
      input: owner ?? { id: "", type: "simulation" as const },
    }),
    enabled: owner !== null,
  })),
);
const rows = computed(() => (owner ? (attachments.data.value ?? []) : []));

/** Un objet enregistré reçoit ses fichiers aussitôt ; sinon ils attendent l'enregistrement. */
const onFilesPicked = async (files: File[] | null | undefined) => {
  if (!files || files.length === 0) {
    return;
  }
  if (owner) {
    await upload(files, owner);
  } else {
    pending.value = [...pending.value, ...files];
  }
};
const onReject = (files: File[]) => {
  notify.error(
    "Type de fichier refusé",
    new Error(`${files.map((file) => file.name).join(", ")} : PDF, image ou Excel seulement.`),
  );
};
const removePending = (index: number) => {
  pending.value = pending.value.filter((_, position) => position !== index);
};

const iconOf = (mimeType: string) => {
  if (mimeType.startsWith("image/")) {
    return icons.image;
  }
  return mimeType === "application/pdf" ? icons.documents : icons.spreadsheet;
};
const viewer = useDocumentViewer();
const show = (row: AttachmentRow) => {
  const view = attachmentView(row);
  if (view) {
    viewer.open(view);
  }
};
const openOnDesktop = async (row: AttachmentRow) => {
  try {
    await desktop.openFile(row.filePath);
  } catch (error) {
    notify.error("Ouverture impossible", error);
  }
};

const removing = ref<AttachmentRow | null>(null);
const confirmOpen = computed({
  get: () => removing.value !== null,
  set: (open) => {
    if (!open) {
      removing.value = null;
    }
  },
});
const removeMutation = useMutation($orpc.attachments.remove.mutationOptions());
const remove = async () => {
  if (!removing.value || !owner) {
    return;
  }
  try {
    await removeMutation.mutateAsync({ id: removing.value.id, owner });
    removing.value = null;
    await attachments.refetch();
  } catch (error) {
    notify.error("Suppression impossible", error);
  }
};
</script>

<template>
  <UPageCard
    variant="subtle"
    title="Fichiers joints"
    description="Devis, factures, photos : gardés dans le dossier des documents, à portée de main."
    :ui="{ container: 'lg:grid-cols-[minmax(0,1fr)]', wrapper: 'min-w-0' }"
  >
    <ul
      v-if="rows.length > 0 || pending.length > 0"
      class="divide-default border-default divide-y rounded-lg border text-sm"
    >
      <li v-for="row in rows" :key="row.id" class="flex items-center gap-3 px-3 py-2">
        <UIcon :name="iconOf(row.mimeType)" class="text-muted size-5 shrink-0" />
        <div class="min-w-0 flex-1">
          <p class="text-highlighted truncate font-medium">{{ row.fileName }}</p>
          <p class="text-dimmed text-xs">
            {{ formatFileSize(row.sizeBytes) }} · {{ formatDate(row.createdAt) }}
            <span v-if="!row.exists" class="text-error">· fichier déplacé ou supprimé</span>
          </p>
        </div>
        <template v-if="row.exists">
          <UButton
            v-if="attachmentView(row)"
            color="neutral"
            variant="ghost"
            size="sm"
            :icon="icons.eye"
            label="Lire"
            :aria-label="`Lire ${row.fileName}`"
            @click="show(row)"
          />
          <UButton
            v-else-if="desktop.isDesktop"
            color="neutral"
            variant="ghost"
            size="sm"
            :icon="icons.external"
            label="Ouvrir"
            @click="openOnDesktop(row)"
          />
          <UButton
            v-else
            color="neutral"
            variant="ghost"
            size="sm"
            :icon="icons.download"
            label="Télécharger"
            :href="`/api/fichiers/${row.id}`"
            external
          />
        </template>
        <UButton
          color="neutral"
          variant="ghost"
          size="sm"
          :icon="icons.trash"
          :aria-label="`Retirer ${row.fileName}`"
          @click="removing = row"
        />
      </li>
      <li
        v-for="(file, index) in pending"
        :key="`${file.name}-${index}`"
        class="flex items-center gap-3 px-3 py-2"
      >
        <UIcon :name="iconOf(file.type)" class="text-muted size-5 shrink-0" />
        <div class="min-w-0 flex-1">
          <p class="text-highlighted truncate font-medium">{{ file.name }}</p>
          <p class="text-dimmed text-xs">
            {{ formatFileSize(file.size) }} · sera joint à l'enregistrement
          </p>
        </div>
        <UButton
          color="neutral"
          variant="ghost"
          size="sm"
          :icon="icons.trash"
          :aria-label="`Retirer ${file.name}`"
          @click="removePending(index)"
        />
      </li>
    </ul>

    <UFileUpload
      :model-value="[] as File[]"
      reset
      multiple
      :accept="ACCEPTED_FILES"
      :preview="false"
      :icon="icons.attachment"
      :disabled="uploading"
      :label="uploading ? 'Envoi en cours…' : 'Déposez un fichier, ou cliquez pour choisir'"
      description="PDF, image ou Excel, 25 Mo au plus."
      class="min-h-28 w-full"
      @update:model-value="onFilesPicked"
      @reject="onReject"
    />

    <ConfirmDialog
      v-model:open="confirmOpen"
      title="Retirer ce fichier ?"
      :description="`« ${removing?.fileName ?? ''} » ne sera plus joint ici. S'il n'est utilisé nulle part ailleurs, il est effacé du disque.`"
      confirm-label="Retirer"
      :loading="removeMutation.isPending.value"
      @confirm="remove"
    />
  </UPageCard>
</template>
