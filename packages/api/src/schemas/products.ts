import { STOCK_STATUSES } from "@G-stock/core/enums";
import { MAX_PRODUCT_PHOTO_BYTES, PRODUCT_PHOTO_TYPES } from "@G-stock/core/files";
import { z } from "zod";

import { idSchema, optionalText } from "./common";

export const productInputSchema = z.object({
  alertThreshold: z.number().min(0, "Le seuil ne peut pas être négatif"),
  category: optionalText(60),
  name: z.string().trim().min(1, "Le nom est obligatoire").max(120, "120 caractères maximum"),
  notes: optionalText(1000),
  /** Pièces dans une unité de stock (ex. 5 fils par carton) : permet d'ouvrir un carton. */
  piecesPerUnit: z
    .number()
    .int("Nombre entier de pièces")
    .min(2, "Au moins 2 pièces")
    .max(10_000, "10 000 pièces maximum")
    .nullish(),
  reference: optionalText(60),
  referencePriceRmb: z.number().min(0, "Le prix ne peut pas être négatif").nullish(),
  suggestedSalePriceFcfa: z
    .number()
    .int("Montant entier en FCFA")
    .min(0, "Le prix ne peut pas être négatif")
    .nullish(),
  unit: z.string().trim().min(1, "L'unité est obligatoire").max(30, "30 caractères maximum"),
});
export type ProductInput = z.input<typeof productInputSchema>;

/** Articles d'un document importé : ceux qui manquent au catalogue sont créés. */
export const productImportSchema = z.object({
  items: z
    .array(
      productInputSchema.pick({
        category: true,
        name: true,
        piecesPerUnit: true,
        reference: true,
        referencePriceRmb: true,
        unit: true,
      }),
    )
    .min(1)
    .max(200, "200 articles maximum"),
});

const productPhotoSchema = z
  .file("Choisissez une photo")
  .min(1, "Cette photo est vide")
  .max(MAX_PRODUCT_PHOTO_BYTES, "Photo trop lourde : 1 Mo au plus")
  .mime([...PRODUCT_PHOTO_TYPES], "Photo non prise en charge : PNG, JPG ou WebP");

export const productPhotoInputSchema = z.object({ id: idSchema, photo: productPhotoSchema });

/** Catégories proposées à l'import ; un produit qui a déjà la sienne la garde. */
export const productCategoriesImportSchema = z.object({
  items: z
    .array(
      z.object({
        category: z.string().trim().min(1).max(60, "60 caractères maximum"),
        id: idSchema,
      }),
    )
    .min(1)
    .max(200, "200 articles maximum"),
});

/** Photos tirées d'un document importé ; un produit qui a déjà la sienne la garde. */
export const productPhotosImportSchema = z.object({
  items: z.array(productPhotoInputSchema).min(1).max(200, "200 photos maximum"),
});

export const productUpdateSchema = productInputSchema.extend({ id: idSchema });

export const productListSchema = z.object({
  category: z.string().nullish(),
  includeArchived: z.boolean().default(false),
  search: z.string().trim().nullish(),
  status: z.enum(STOCK_STATUSES).nullish(),
});
export type ProductListInput = z.input<typeof productListSchema>;
