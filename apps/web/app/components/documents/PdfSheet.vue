<script setup lang="ts">
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";

/** Une page de PDF. Elle n'est dessinée qu'à l'approche de l'écran : un long document reste léger. */
const { number, pdf, ratio, scroller, width } = defineProps<{
  pdf: PDFDocumentProxy;
  number: number;
  /** Largeur affichée, en pixels. */
  width: number;
  /** Hauteur divisée par la largeur : la place est réservée avant le dessin. */
  ratio: number;
  /** Zone qui défile autour des pages. */
  scroller: HTMLElement | null;
}>();

const sheet = useTemplateRef<HTMLElement>("sheet");
const isNear = ref(false);
useIntersectionObserver(
  sheet,
  ([entry]) => {
    isNear.value = entry?.isIntersecting ?? false;
  },
  { root: () => scroller, rootMargin: "1200px 0px" },
);

let task: RenderTask | null = null;
let generation = 0;

const paint = async () => {
  generation += 1;
  const id = generation;
  task?.cancel();
  if (!isNear.value) {
    sheet.value?.replaceChildren();
    return;
  }
  try {
    const page = await pdf.getPage(number);
    if (id !== generation) {
      return;
    }
    const pixels = width * (window.devicePixelRatio || 1);
    const viewport = page.getViewport({ scale: pixels / page.getViewport({ scale: 1 }).width });
    const canvas = window.document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.className = "size-full";
    task = page.render({ canvas, viewport });
    await task.promise;
    // L'ancien dessin reste affiché jusqu'ici : le zoom ne clignote pas.
    if (id === generation) {
      sheet.value?.replaceChildren(canvas);
    }
  } catch {
    // Dessin interrompu par un zoom, un défilement ou la fermeture : le suivant le remplace.
  }
};
watch(isNear, paint);
watchDebounced(() => width, paint, { debounce: 150 });
onBeforeUnmount(() => {
  generation += 1;
  task?.cancel();
});
</script>

<template>
  <div
    ref="sheet"
    role="img"
    :aria-label="`Page ${number}`"
    class="shrink-0 overflow-hidden rounded-[3px] bg-white shadow-md ring-1 ring-black/10"
    :style="{ height: `${width * ratio}px`, width: `${width}px` }"
  />
</template>
