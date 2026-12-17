import { getProductImage } from "@G-stock/api/services/product-images";
import { isUuid } from "@G-stock/core/ids";

import { createContext } from "../../../../src/context";

/**
 * Sert la photo d'un produit. Son adresse porte sa version (`?v=`) : changer la photo change
 * l'adresse, le navigateur peut donc garder chaque version.
 */
export default defineEventHandler(async (event) => {
  await ensureDatabaseReady();
  const context = await createContext({ headers: toWebRequest(event).headers });
  if (!context.session) {
    throw createError({ statusCode: 401, statusMessage: "Connexion requise" });
  }
  const id = getRouterParam(event, "id");
  const image = isUuid(id) ? await getProductImage(context.db, id) : null;
  if (!image) {
    throw createError({ statusCode: 404, statusMessage: "Photo introuvable" });
  }
  setResponseHeaders(event, {
    "Cache-Control": "private, max-age=31536000, immutable",
    "Content-Type": image.mimeType,
    "X-Content-Type-Options": "nosniff",
  });
  return image.data;
});
