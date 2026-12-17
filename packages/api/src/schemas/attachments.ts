import { MAX_FILE_BYTES } from "@G-stock/core/files";
import { z } from "zod";

import { idSchema } from "./common";

/** Objet auquel le fichier est joint. */
export const attachmentOwnerSchema = z.object({
  id: idSchema,
  type: z.enum(["simulation", "purchase_order"]),
});
export type AttachmentOwner = z.output<typeof attachmentOwnerSchema>;

export const attachmentUploadSchema = z.object({
  file: z
    .file("Choisissez un fichier")
    .min(1, "Ce fichier est vide")
    .max(MAX_FILE_BYTES, "25 Mo au plus par fichier"),
  owner: attachmentOwnerSchema,
});
export type AttachmentUpload = z.output<typeof attachmentUploadSchema>;
