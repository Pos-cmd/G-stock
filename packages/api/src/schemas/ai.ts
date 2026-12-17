import { AI_PROVIDERS } from "@G-stock/core/enums";
import { MAX_FILE_BYTES } from "@G-stock/core/files";
import { z } from "zod";

import { optionalText } from "./common";

export const aiSettingsSchema = z.object({
  /** Clé d'API ; vide : garder celle déjà enregistrée pour ce fournisseur. */
  apiKey: optionalText(500),
  baseUrl: z
    .union([z.literal(""), z.url("Adresse invalide (ex. http://localhost:11434/v1)")])
    .nullish()
    .transform((value) => value || null),
  model: z.string().trim().min(1, "Indiquez le modèle").max(120, "120 caractères maximum"),
  provider: z.enum(AI_PROVIDERS, "Fournisseur inconnu"),
});
export type AiSettingsInput = z.output<typeof aiSettingsSchema>;

/** Au-delà, le fournisseur refuse souvent la demande : mieux vaut importer en deux fois. */
export const MAX_IMPORT_PARTS = 60;
const MAX_PART_TEXT = 60_000;

/**
 * Un morceau de document préparé par le navigateur : une page (image et texte), une feuille de
 * calcul (texte), ou une photo d'article.
 */
export const documentPartSchema = z.object({
  image: z
    .file()
    .max(MAX_FILE_BYTES, "Image trop lourde")
    .mime(["image/jpeg", "image/png", "image/webp"], "Image non prise en charge")
    .nullish(),
  /** Ce que c'est, pour situer le morceau (« devis.pdf, page 2 », « Photo, ligne 5 »). */
  label: z.string().trim().min(1).max(250),
  text: z.string().max(MAX_PART_TEXT).nullish(),
});

export const documentReadSchema = z.object({
  /** Précision de l'utilisateur (« prix par carton de 12 », « ignorer la page 3 »). */
  instructions: optionalText(1000),
  parts: z
    .array(documentPartSchema)
    .min(1, "Ajoutez au moins un document")
    .max(
      MAX_IMPORT_PARTS,
      `Trop de pages ou de photos (${MAX_IMPORT_PARTS} au plus) : importez en plusieurs fois`,
    ),
});
export type DocumentReadInput = z.output<typeof documentReadSchema>;
