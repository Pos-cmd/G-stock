import { createReadStream } from "node:fs";

import { getAttachmentFile } from "@G-stock/api/services/attachments";
import { isInlineViewable } from "@G-stock/core/files";
import { isUuid } from "@G-stock/core/ids";
import { ORPCError } from "@orpc/server";

import { createContext } from "../../../src/context";

/**
 * Sert un fichier joint : PDF et images s'affichent dans le navigateur, le reste se télécharge,
 * comme tout fichier demandé avec ?telecharger.
 */
export default defineEventHandler(async (event) => {
  await ensureDatabaseReady();
  const context = await createContext({ headers: toWebRequest(event).headers });
  if (!context.session) {
    throw createError({ statusCode: 401, statusMessage: "Connexion requise" });
  }

  const id = getRouterParam(event, "id");
  if (!isUuid(id)) {
    throw createError({ statusCode: 400, statusMessage: "Fichier invalide" });
  }

  let file;
  try {
    file = await getAttachmentFile(context.db, id);
  } catch (error) {
    if (error instanceof ORPCError) {
      throw createError({ statusCode: 404, statusMessage: "Fichier introuvable" });
    }
    throw error;
  }

  const inline = getQuery(event).telecharger === undefined && isInlineViewable(file.mimeType);
  setResponseHeaders(event, {
    "Cache-Control": "no-store",
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    "Content-Type": file.mimeType,
    "X-Content-Type-Options": "nosniff",
  });
  return sendStream(event, createReadStream(file.filePath));
});
