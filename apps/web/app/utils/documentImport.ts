import { convertPurchaseAmount } from "@G-stock/core/currency";
import type { ExchangeRates } from "@G-stock/core/currency";
import type { ImportedFee, ImportedLine, PhotoBox } from "@G-stock/core/document-import";
import type { PurchaseCurrency } from "@G-stock/core/enums";
import { matchPhotos } from "@G-stock/core/photo-matching";

import type { DocumentPart } from "~/utils/documentParts";

/** Formulaire que l'import remplit. */
export type ImportTarget = "purchase" | "simulation";

/** Ce que l'utilisateur a validé dans la fenêtre d'import. */
export interface DocumentImport {
  currency: PurchaseCurrency;
  lines: (ImportedLine & { photo: File | null })[];
  fees: ImportedFee[];
  freightCbm: number | null;
  supplierName: string | null;
  documentNumber: string | null;
  /** Documents lus, à joindre à la simulation ou à la commande. */
  files: File[];
}

/** Que faire d'un article qui existe déjà au catalogue. */
export type ExistingProductMode = "ask" | "use";

const PHOTO_BOX_SCALE = 1000;

/** Photo découpée à l'endroit indiqué par l'IA : approximative, pour un document numérisé. */
const cropFromPage = async (image: File, box: PhotoBox): Promise<File | null> => {
  try {
    const bitmap = await createImageBitmap(image);
    const photo = await cropPhoto(bitmap, {
      height: ((box.bottom - box.top) / PHOTO_BOX_SCALE) * bitmap.height,
      left: (box.left / PHOTO_BOX_SCALE) * bitmap.width,
      top: (box.top / PHOTO_BOX_SCALE) * bitmap.height,
      width: ((box.right - box.left) / PHOTO_BOX_SCALE) * bitmap.width,
    });
    bitmap.close();
    return photo;
  } catch {
    // Une photo manquante ne doit jamais empêcher de relire les lignes.
    return null;
  }
};

/**
 * Photo de chaque ligne : celle posée à la hauteur de son code dans le PDF ou le classeur, sinon
 * l'endroit que l'IA a repéré sur la page.
 */
export const findLinePhotos = (
  lines: readonly ImportedLine[],
  parts: readonly DocumentPart[],
): Promise<(File | null)[]> => {
  const pages = [...new Set(parts.flatMap(({ page }) => page ?? []))];
  const matched = matchPhotos(
    lines.map((line) => ({ code: line.supplierCode, printedName: line.printedName })),
    pages,
  );
  return Promise.all(
    lines.map((line, index) => {
      const image = line.sourceIndex === null ? null : parts[line.sourceIndex]?.image;
      return matched[index] ?? (image && line.photoBox ? cropFromPage(image, line.photoBox) : null);
    }),
  );
};

const PRICE_DECIMALS = 10_000;

/** Prix repris dans la devise du formulaire, au dix-millième. */
export const importedPrice = (
  price: number | null,
  from: PurchaseCurrency,
  to: PurchaseCurrency,
  rates: ExchangeRates,
): number =>
  Math.round(convertPurchaseAmount(price ?? 0, from, to, rates) * PRICE_DECIMALS) / PRICE_DECIMALS;

const MAX_NOTES_LENGTH = 1000;

/** Ajoute une mention aux notes, une seule fois. */
export const appendNote = (notes: string, mention: string): string =>
  !mention || notes.includes(mention)
    ? notes
    : [notes.trim(), mention].filter(Boolean).join("\n").slice(0, MAX_NOTES_LENGTH);

/** Ligne ou frais en cours de relecture, repris ou laissé de côté. */
export type ReviewLine = ImportedLine & {
  key: string;
  included: boolean;
  /** L'utilisateur a choisi lui-même entre le produit du catalogue et un nouveau. */
  decided: boolean;
  /** Photo de l'article trouvée dans le document. */
  photo: File | null;
};
export type ReviewFee = ImportedFee & { key: string; included: boolean };
