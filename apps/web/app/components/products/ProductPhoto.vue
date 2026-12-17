<script setup lang="ts">
/** Photo d'un produit, en vignette ; survolée, elle s'affiche en grand. */
const {
  file = null,
  name,
  productId = null,
  version = null,
} = defineProps<{
  /** Nom du produit, lu à la place de l'image. */
  name: string;
  productId?: string | null;
  version?: number | null;
  /** Photo pas encore enregistrée ; elle passe avant celle du produit. */
  file?: File | null;
}>();

const icons = useIcons();
const localUrl = useObjectUrl(() => file ?? undefined);
const url = computed(() => localUrl.value ?? productPhotoUrl(productId, version));
</script>

<template>
  <UPopover v-if="url" mode="hover" :open-delay="250" :content="{ side: 'right' }">
    <span class="border-default block size-10 shrink-0 overflow-hidden rounded-md border bg-white">
      <img :src="url" :alt="name" loading="lazy" class="size-full object-contain" />
    </span>
    <template #content>
      <img :src="url" :alt="name" class="max-h-72 max-w-72 rounded-md bg-white object-contain" />
    </template>
  </UPopover>
  <span
    v-else
    class="bg-elevated text-dimmed flex size-10 shrink-0 items-center justify-center rounded-md"
    aria-hidden="true"
  >
    <UIcon :name="icons.image" class="size-5" />
  </span>
</template>
