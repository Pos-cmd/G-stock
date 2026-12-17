import type * as PdfJs from "pdfjs-dist";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";

import type { PhotoArea } from "~/utils/productPhotos";

/**
 * pdf.js n'est chargé que pour montrer ou lire un document : la bibliothèque et son worker pèsent lourd, le
 * reste de l'application n'en a pas besoin.
 */
const importLibrary = async (): Promise<typeof PdfJs> => {
  const [pdfjs, worker] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs;
};

let library: Promise<typeof PdfJs> | null = null;
const loadLibrary = (): Promise<typeof PdfJs> => {
  library ??= importLibrary();
  return library;
};

/** Ouvre un PDF, choisi par l'utilisateur ou servi par G-stock. */
export const openPdf = async (data: ArrayBuffer): Promise<PDFDocumentProxy> => {
  const pdfjs = await loadLibrary();
  // Un devis chinois n'embarque souvent pas ses polices : sans ces tables (servies par G-stock,
  // voir `publicAssets` dans nuxt.config.ts), ses caractères manqueraient au texte et à l'image.
  return pdfjs.getDocument({
    cMapPacked: true,
    cMapUrl: "/pdfjs/cmaps/",
    data: new Uint8Array(data),
    iccUrl: "/pdfjs/iccs/",
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    wasmUrl: "/pdfjs/wasm/",
  }).promise;
};

/** Le temps de laisser la fenêtre d'impression lire le fichier avant de l'effacer. */
const PRINT_CLEANUP_MS = 60_000;

/** Imprime un PDF sans quitter l'écran, par un cadre caché. */
export const printPdf = (file: Blob): void => {
  const url = URL.createObjectURL(file);
  const focused = window.document.activeElement;
  const frame = window.document.createElement("iframe");
  frame.style.cssText = "position:fixed;inset:0;width:0;height:0;border:0";
  frame.title = "Impression";
  frame.src = url;
  frame.addEventListener("load", () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    // Sans cela le clavier resterait dans le cadre : Échap ne fermerait plus le lecteur.
    window.focus();
    if (focused instanceof HTMLElement) {
      focused.focus();
    }
    setTimeout(() => {
      frame.remove();
      URL.revokeObjectURL(url);
    }, PRINT_CLEANUP_MS);
  });
  window.document.body.append(frame);
};

/** Dessine une page entière, son plus grand côté ramené à `maxSide` pixels. */
export const renderPdfPage = async (
  page: PDFPageProxy,
  maxSide: number,
): Promise<HTMLCanvasElement> => {
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: maxSide / Math.max(base.width, base.height) });
  const canvas = window.document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  await page.render({ canvas, viewport }).promise;
  return canvas;
};

/** Textes d'une page et hauteur de leur milieu, en points depuis le haut. */
export const locatePdfTexts = async (
  page: PDFPageProxy,
): Promise<{ text: string; y: number }[]> => {
  const { Util } = await loadLibrary();
  const { transform } = page.getViewport({ scale: 1 });
  const { items } = await page.getTextContent();
  return items.flatMap((item) => {
    if (!("str" in item) || !item.str.trim()) {
      return [];
    }
    const [, , , , , baseline = 0] = Util.transform(transform, item.transform) as number[];
    return [{ text: item.str, y: baseline - item.height / 2 }];
  });
};

/** Plus petite, une image est un logo ou un filet, pas une photo d'article. */
const MIN_IMAGE_SIDE = 14;
/** Une image qui couvre la page est un scan : elle ne montre pas un seul article. */
const MAX_IMAGE_SHARE = 0.4;
const UNIT_SQUARE = [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
] as const;

/** Place des images posées sur une page, en points depuis le coin haut gauche. */
export const locatePdfImages = async (page: PDFPageProxy): Promise<PhotoArea[]> => {
  const { OPS, Util } = await loadLibrary();
  const viewport = page.getViewport({ scale: 1 });
  const { argsArray, fnArray } = await page.getOperatorList();
  const areas: PhotoArea[] = [];
  const saved: number[][] = [];
  let matrix: number[] = [1, 0, 0, 1, 0, 0];
  const enter = () => saved.push(matrix);
  const leave = () => {
    matrix = saved.pop() ?? matrix;
  };
  // Le PDF place chaque image en déformant un carré de côté 1 : on suit ces déformations.
  for (const [index, operation] of fnArray.entries()) {
    const args = argsArray[index] as unknown[] | null;
    if (operation === OPS.save) {
      enter();
    } else if (operation === OPS.restore || operation === OPS.paintFormXObjectEnd) {
      leave();
    } else if (operation === OPS.transform) {
      matrix = Util.transform(matrix, args as number[]);
    } else if (operation === OPS.paintFormXObjectBegin) {
      enter();
      if (args?.[0]) {
        matrix = Util.transform(matrix, Array.from(args[0] as ArrayLike<number>));
      }
    } else if (operation === OPS.paintImageXObject || operation === OPS.paintInlineImageXObject) {
      const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = Util.transform(
        viewport.transform,
        matrix,
      ) as number[];
      const xs = UNIT_SQUARE.map(([x, y]) => a * x + c * y + e);
      const ys = UNIT_SQUARE.map(([x, y]) => b * x + d * y + f);
      const left = Math.max(Math.min(...xs), 0);
      const top = Math.max(Math.min(...ys), 0);
      const width = Math.min(Math.max(...xs), viewport.width) - left;
      const height = Math.min(Math.max(...ys), viewport.height) - top;
      const share = (width * height) / (viewport.width * viewport.height);
      if (Math.min(width, height) >= MIN_IMAGE_SIDE && share <= MAX_IMAGE_SHARE) {
        areas.push({ height, left, top, width });
      }
    }
  }
  return areas;
};

/** Texte d'une page, ligne par ligne ; vide pour un document numérisé. */
export const readPdfText = async (page: PDFPageProxy): Promise<string> => {
  const { items } = await page.getTextContent();
  return items
    .map((item) => ("str" in item ? `${item.str}${item.hasEOL ? "\n" : " "}` : ""))
    .join("")
    .trim();
};
