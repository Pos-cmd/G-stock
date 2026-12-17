import { MAX_IMPORT_PARTS } from "@G-stock/api/schemas/ai";
import { XLSX_MIME_TYPE, detectMimeType } from "@G-stock/core/files";
import type { PhotoPage } from "@G-stock/core/photo-matching";
import type { PDFPageProxy } from "pdfjs-dist";

/**
 * Prépare des documents pour l'IA : chaque page de PDF, photo ou feuille Excel devient un
 * « morceau » (image, texte, ou les deux). Tout se fait dans le navigateur.
 */
export interface DocumentPart {
  /** Ce que c'est, pour l'utilisateur comme pour l'IA (« devis.pdf, page 2 »). */
  label: string;
  text: string | null;
  image: File | null;
  /** Photos d'articles et textes situés : de quoi donner sa photo à chaque ligne. */
  page: PhotoPage<File> | null;
}

/** Assez fin pour lire un petit tableau imprimé, sans dépasser ce que les modèles exploitent. */
const MAX_SIDE = 2000;
const JPEG_QUALITY = 0.85;
const MAX_TEXT_LENGTH = 50_000;
/** Plus petite, une image de classeur est une puce ou une icône, pas une photo d'article. */
const MIN_PHOTO_SIDE = 24;

const toJpeg = (canvas: HTMLCanvasElement): Promise<File> =>
  // oxlint-disable-next-line promise/avoid-new -- toBlob n'a qu'une interface à rappel
  new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(new File([blob], "page.jpg", { type: "image/jpeg" }));
        } else {
          reject(new Error("Image impossible à préparer"));
        }
      },
      "image/jpeg",
      JPEG_QUALITY,
    );
  });

const createCanvas = (width: number, height: number) => {
  const canvas = window.document.createElement("canvas");
  canvas.width = Math.max(Math.round(width), 1);
  canvas.height = Math.max(Math.round(height), 1);
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Ce navigateur ne peut pas préparer les images");
  }
  // Fond blanc : une image transparente deviendrait noire en JPEG.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, context };
};

/** Photo redressée et réduite ; `null` si le navigateur ne sait pas la lire. */
const decodeImage = async (blob: Blob): Promise<ImageBitmap | null> => {
  try {
    return await createImageBitmap(blob);
  } catch {
    return null;
  }
};

const preparePhoto = async (file: File): Promise<DocumentPart> => {
  const bitmap = await decodeImage(file);
  if (!bitmap) {
    throw new Error(`« ${file.name} » est illisible`);
  }
  const scale = Math.min(MAX_SIDE / Math.max(bitmap.width, bitmap.height), 1);
  const { canvas, context } = createCanvas(bitmap.width * scale, bitmap.height * scale);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return { image: await toJpeg(canvas), label: file.name, page: null, text: null };
};

/** Une photo d'article n'occupe qu'un coin de la page : il faut la dessiner plus grande. */
const PHOTO_PAGE_SIDE = 3600;

const locatePagePhotos = async (page: PDFPageProxy): Promise<PhotoPage<File> | null> => {
  const areas = await locatePdfImages(page);
  if (areas.length === 0) {
    return null;
  }
  const canvas = await renderPdfPage(page, PHOTO_PAGE_SIDE);
  const scale = canvas.width / page.getViewport({ scale: 1 }).width;
  const photos = await Promise.all(
    areas.map(async (area) => ({
      bottom: area.top + area.height,
      file: await cropPhoto(canvas, {
        height: area.height * scale,
        left: area.left * scale,
        top: area.top * scale,
        width: area.width * scale,
      }),
      top: area.top,
    })),
  );
  return { photos, texts: await locatePdfTexts(page) };
};

/** Les photos sont un plus : si leur découpe échoue, le document se lit quand même. */
const orNoPhotos = async (
  search: Promise<PhotoPage<File> | null>,
): Promise<PhotoPage<File> | null> => {
  try {
    return await search;
  } catch {
    return null;
  }
};

const isPasswordError = (error: unknown): boolean =>
  error instanceof Error && error.name === "PasswordException";

const preparePdf = async (
  file: File,
  data: ArrayBuffer,
  onStep: (label: string) => void,
): Promise<DocumentPart[]> => {
  let document;
  try {
    document = await openPdf(data);
  } catch (error) {
    throw new Error(
      isPasswordError(error)
        ? `« ${file.name} » est protégé par un mot de passe`
        : `« ${file.name} » est un PDF illisible`,
      { cause: error },
    );
  }
  try {
    if (document.numPages > MAX_IMPORT_PARTS) {
      throw new Error(
        `« ${file.name} » a ${document.numPages} pages : ${MAX_IMPORT_PARTS} au plus par import`,
      );
    }
    const parts: DocumentPart[] = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      const label = `${file.name}, page ${number}`;
      onStep(`${label} sur ${document.numPages}`);
      // Une page après l'autre : toutes ensemble satureraient la mémoire d'un petit PC.
      /* oxlint-disable no-await-in-loop */
      const page = await document.getPage(number);
      const text = await readPdfText(page);
      const canvas = await renderPdfPage(page, MAX_SIDE);
      parts.push({
        image: await toJpeg(canvas),
        label,
        page: await orNoPhotos(locatePagePhotos(page)),
        text: text.slice(0, MAX_TEXT_LENGTH) || null,
      });
      page.cleanup();
      /* oxlint-enable no-await-in-loop */
    }
    return parts;
  } finally {
    await document.loadingTask.destroy();
  }
};

// Les photos d'un classeur sont regroupées en planches légendées : une par article ferait vite
// trop d'images, et coûterait plus cher à l'utilisateur.
const SHEET_COLUMNS = 4;
const SHEET_ROWS = 3;
const PHOTOS_PER_SHEET = SHEET_COLUMNS * SHEET_ROWS;
const PHOTO_BOX = 460;
const CAPTION_HEIGHT = 40;
const GAP = 16;

interface Photo {
  row: number;
  bitmap: ImageBitmap;
}

/** Photo d'un classeur ; `null` pour une puce, une icône ou une image illisible. */
const decodeSheetImage = async (image: SheetImage): Promise<ImageBitmap | null> => {
  const bitmap = await decodeImage(
    new Blob([image.bytes as Uint8Array<ArrayBuffer>], { type: image.mimeType }),
  );
  if (bitmap && Math.min(bitmap.width, bitmap.height) < MIN_PHOTO_SIDE) {
    bitmap.close();
    return null;
  }
  return bitmap;
};

const drawContactSheet = async (photos: readonly Photo[]): Promise<File> => {
  const columns = Math.min(photos.length, SHEET_COLUMNS);
  const { canvas, context } = createCanvas(
    columns * (PHOTO_BOX + GAP) + GAP,
    Math.ceil(photos.length / columns) * (PHOTO_BOX + CAPTION_HEIGHT + GAP) + GAP,
  );
  context.font = "bold 28px sans-serif";
  context.textBaseline = "middle";
  for (const [index, { bitmap, row }] of photos.entries()) {
    const left = GAP + (index % columns) * (PHOTO_BOX + GAP);
    const top = GAP + Math.floor(index / columns) * (PHOTO_BOX + CAPTION_HEIGHT + GAP);
    context.fillStyle = "#000000";
    context.fillText(`Ligne ${row}`, left, top + CAPTION_HEIGHT / 2);
    const scale = Math.min(PHOTO_BOX / bitmap.width, PHOTO_BOX / bitmap.height);
    context.drawImage(
      bitmap,
      left,
      top + CAPTION_HEIGHT,
      bitmap.width * scale,
      bitmap.height * scale,
    );
    bitmap.close();
  }
  return toJpeg(canvas);
};

/** Texte d'une feuille, coupé entre deux lignes s'il est trop long pour un seul morceau. */
const splitSheetText = (rows: readonly SheetRow[]): string[] => {
  const chunks: string[] = [];
  let current = "";
  for (const row of rows) {
    const line = `Ligne ${row.number} | ${row.cells.join(" | ")}\n`.slice(0, MAX_TEXT_LENGTH);
    if (current.length + line.length > MAX_TEXT_LENGTH) {
      chunks.push(current);
      current = "";
    }
    current += line;
  }
  return current ? [...chunks, current] : chunks;
};

/** Photos d'une feuille, chacune sur les lignes qu'elle couvre jusqu'à la photo suivante. */
const locateSheetPhotos = async (sheet: WorkbookSheet): Promise<PhotoPage<File> | null> => {
  const photos = [];
  for (const image of sheet.images) {
    // oxlint-disable-next-line no-await-in-loop -- toutes ensemble satureraient la mémoire
    const bitmap = await decodeSheetImage(image);
    if (!bitmap) {
      continue;
    }
    const nextRow = sheet.images.find((other) => other.row > image.row)?.row ?? Infinity;
    const { height, width } = bitmap;
    photos.push({
      bottom: Math.max(Math.min(image.lastRow, nextRow - 1), image.row),
      // oxlint-disable-next-line no-await-in-loop
      file: await cropPhoto(bitmap, { height, left: 0, top: 0, width }),
      top: image.row,
    });
    bitmap.close();
  }
  const texts = sheet.rows.flatMap((row) => row.values.map((text) => ({ text, y: row.number })));
  return photos.length > 0 ? { photos, texts } : null;
};

const prepareWorkbook = async (
  file: File,
  data: ArrayBuffer,
  onStep: (label: string) => void,
): Promise<DocumentPart[]> => {
  const parts: DocumentPart[] = [];
  for (const sheet of await readWorkbook(data)) {
    const label = `${file.name}, feuille « ${sheet.name} »`;
    onStep(label);
    // oxlint-disable-next-line no-await-in-loop
    const page = await orNoPhotos(locateSheetPhotos(sheet));
    parts.push(...splitSheetText(sheet.rows).map((text) => ({ image: null, label, page, text })));
    for (let start = 0; start < sheet.images.length; start += PHOTOS_PER_SHEET) {
      const photos: Photo[] = [];
      for (const image of sheet.images.slice(start, start + PHOTOS_PER_SHEET)) {
        // oxlint-disable-next-line no-await-in-loop
        const bitmap = await decodeSheetImage(image);
        if (bitmap) {
          photos.push({ bitmap, row: image.row });
        }
      }
      if (photos.length > 0) {
        parts.push({
          // oxlint-disable-next-line no-await-in-loop
          image: await drawContactSheet(photos),
          label: `${label}, photos des lignes ${photos[0]?.row} à ${photos.at(-1)?.row} (numéro de ligne écrit au-dessus de chaque photo)`,
          page,
          text: null,
        });
      }
    }
  }
  if (parts.length === 0) {
    throw new Error(`« ${file.name} » est vide`);
  }
  return parts;
};

const prepareFile = async (
  file: File,
  onStep: (label: string) => void,
): Promise<DocumentPart[]> => {
  onStep(file.name);
  const data = await file.arrayBuffer();
  const mimeType = detectMimeType(file.name, new Uint8Array(data));
  if (mimeType === "application/pdf") {
    return preparePdf(file, data, onStep);
  }
  if (mimeType === XLSX_MIME_TYPE) {
    return prepareWorkbook(file, data, onStep);
  }
  if (mimeType) {
    return [await preparePhoto(file)];
  }
  throw new Error(`« ${file.name} » n'est ni un PDF, ni une image, ni un classeur Excel (.xlsx)`);
};

/** Découpe les fichiers en morceaux, dans l'ordre ; s'arrête si `signal` est annulé. */
export const prepareDocuments = async (
  files: readonly File[],
  onStep: (label: string) => void,
  signal: AbortSignal,
): Promise<DocumentPart[]> => {
  const parts: DocumentPart[] = [];
  for (const file of files) {
    signal.throwIfAborted();
    // oxlint-disable-next-line no-await-in-loop
    parts.push(...(await prepareFile(file, onStep)));
  }
  signal.throwIfAborted();
  if (parts.length > MAX_IMPORT_PARTS) {
    throw new Error(
      `${parts.length} pages ou photos : ${MAX_IMPORT_PARTS} au plus, importez en plusieurs fois`,
    );
  }
  return parts;
};
