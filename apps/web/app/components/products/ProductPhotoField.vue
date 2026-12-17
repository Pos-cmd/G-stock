<script setup lang="ts">
import { ACCEPTED_PHOTOS } from "@G-stock/core/files";

/** Choix de la photo d'un produit : fichier, appareil photo du téléphone, ou Ctrl+V. */
const { savedUrl = null } = defineProps<{
  /** Photo déjà enregistrée. */
  savedUrl?: string | null;
}>();
/** Nouvelle photo ; `null` : retirer celle qui existe ; `undefined` : ne rien changer. */
const photo = defineModel<File | null | undefined>({ required: true });

const icons = useIcons();
const notify = useNotify();
const input = useTemplateRef<HTMLInputElement>("input");
const localUrl = useObjectUrl(() => photo.value ?? undefined);
const url = computed(() => (photo.value === undefined ? savedUrl : (localUrl.value ?? null)));

const choose = async (file: File | undefined) => {
  if (!file) {
    return;
  }
  try {
    photo.value = await toProductPhoto(file);
  } catch (error) {
    notify.error("Photo refusée", error);
  }
};
const onPicked = async (event: Event) => {
  const target = event.target as HTMLInputElement;
  await choose(target.files?.[0]);
  // Vidé, pour pouvoir choisir deux fois de suite le même fichier.
  target.value = "";
};
useEventListener("paste", async (event: ClipboardEvent) => {
  const image = [...(event.clipboardData?.files ?? [])].find((file) =>
    file.type.startsWith("image/"),
  );
  if (image) {
    event.preventDefault();
    await choose(image);
  }
});
</script>

<template>
  <div class="flex items-center gap-4">
    <div
      class="border-default bg-elevated flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border"
      :class="url ? 'bg-white' : ''"
    >
      <img v-if="url" :src="url" alt="Photo du produit" class="size-full object-contain" />
      <UIcon v-else :name="icons.image" class="text-dimmed size-8" />
    </div>
    <div class="space-y-2">
      <div class="flex flex-wrap gap-2">
        <UButton
          color="neutral"
          variant="outline"
          :icon="icons.image"
          :label="url ? 'Changer la photo' : 'Choisir une photo'"
          @click="input?.click()"
        />
        <UButton
          v-if="url"
          color="neutral"
          variant="ghost"
          :icon="icons.trash"
          label="Retirer"
          @click="photo = null"
        />
      </div>
      <p class="text-muted text-xs">PNG, JPG ou WebP. Ctrl+V colle une image copiée.</p>
      <input
        ref="input"
        type="file"
        class="sr-only"
        tabindex="-1"
        aria-label="Photo du produit"
        :accept="ACCEPTED_PHOTOS"
        @change="onPicked"
      />
    </div>
  </div>
</template>
