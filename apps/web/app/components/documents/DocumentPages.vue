<script setup lang="ts">
import type { PDFDocumentProxy } from "pdfjs-dist";

import PdfSheet from "~/components/documents/PdfSheet.vue";

/** Les pages d'un PDF, ou une image, posées l'une sous l'autre dans une zone qui défile. */
const { kind, title, url, zoom } = defineProps<{
  url: string;
  kind: "image" | "pdf";
  title: string;
  /** 1 : le document prend toute la largeur. */
  zoom: number;
}>();
const emit = defineEmits<{
  /** Le fichier affiché, pour l'imprimer tel quel. */
  loaded: [file: Blob];
  /** Page en cours de lecture et nombre de pages. */
  page: [current: number, count: number];
}>();

const icons = useIcons();
const frame = useTemplateRef<HTMLElement>("frame");
const { width: frameWidth } = useElementSize(frame);

const FRAME_PADDING = 32;
const MAX_WIDTH = 1100;
const MIN_WIDTH = 240;
const width = computed(() =>
  Math.round(Math.max(Math.min(frameWidth.value - FRAME_PADDING, MAX_WIDTH), MIN_WIDTH) * zoom),
);

const pdf = shallowRef<PDFDocumentProxy | null>(null);
const ratios = ref<number[]>([]);
const image = shallowRef<Blob>();
const imageUrl = useObjectUrl(image);
const failure = ref<string | null>(null);
let generation = 0;

const download = async (): Promise<Blob> => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error("Le fichier est introuvable : il a été déplacé ou supprimé.");
  }
  return response.blob();
};

const readRatios = async (document: PDFDocumentProxy): Promise<number[]> => {
  const pages = await Promise.all(
    Array.from({ length: document.numPages }, (_, index) => document.getPage(index + 1)),
  );
  return pages.map((page) => {
    const viewport = page.getViewport({ scale: 1 });
    return viewport.height / viewport.width;
  });
};

const close = () => {
  generation += 1;
  void pdf.value?.loadingTask.destroy();
  pdf.value = null;
  ratios.value = [];
  image.value = undefined;
};

const load = async () => {
  close();
  const id = generation;
  failure.value = null;
  try {
    const file = await download();
    if (id !== generation) {
      return;
    }
    if (kind === "image") {
      image.value = file;
    } else {
      const document = await openPdf(await file.arrayBuffer());
      const sizes = await readRatios(document);
      if (id !== generation) {
        await document.loadingTask.destroy();
        return;
      }
      pdf.value = document;
      ratios.value = sizes;
    }
    emit("loaded", file);
    emit("page", 1, Math.max(ratios.value.length, 1));
  } catch (error) {
    if (id === generation) {
      failure.value = error instanceof Error ? error.message : "Ce fichier est illisible.";
    }
  }
};
watch(() => url, load);
onMounted(load);
onBeforeUnmount(close);

/** La page en cours est celle qui occupe le milieu de la zone. */
const onScroll = () => {
  const sheets = [...(frame.value?.querySelectorAll<HTMLElement>("[data-page]") ?? [])];
  if (!frame.value || sheets.length === 0) {
    return;
  }
  const { height, top } = frame.value.getBoundingClientRect();
  const middle = top + height / 2;
  const current = sheets.findLastIndex((sheet) => sheet.getBoundingClientRect().top <= middle);
  emit("page", Math.max(current, 0) + 1, sheets.length);
};
useEventListener(frame, "scroll", useThrottleFn(onScroll, 100, true), { passive: true });

// Changer le zoom garde sous les yeux le passage qu'on lisait.
watch(width, async (next, previous) => {
  const scrollTop = frame.value?.scrollTop ?? 0;
  await nextTick();
  if (frame.value && previous > 0) {
    frame.value.scrollTop = (scrollTop * next) / previous;
  }
});

const isLoading = computed(() => !failure.value && !pdf.value && !image.value);
</script>

<template>
  <div
    ref="frame"
    class="bg-elevated/60 relative h-full overflow-auto"
    role="region"
    tabindex="0"
    :aria-label="title"
    :aria-busy="isLoading"
  >
    <UProgress
      v-if="isLoading"
      animation="carousel"
      size="2xs"
      class="sticky inset-x-0 top-0 z-10"
    />
    <div v-if="failure" class="flex h-full flex-col items-center justify-center gap-2 p-8">
      <UIcon :name="icons.warning" class="text-warning size-8" />
      <p class="text-muted text-center text-sm">{{ failure }}</p>
    </div>
    <div v-else class="flex w-max min-w-full flex-col items-center gap-4 p-4">
      <img
        v-if="imageUrl"
        :src="imageUrl"
        :alt="title"
        class="max-w-none rounded-[3px] bg-white shadow-md"
        :style="{ width: `${width}px` }"
      />
      <template v-if="pdf">
        <PdfSheet
          v-for="(ratio, index) in ratios"
          :key="index"
          data-page
          :pdf="pdf"
          :number="index + 1"
          :ratio="ratio"
          :scroller="frame"
          :width="width"
        />
      </template>
    </div>
  </div>
</template>
