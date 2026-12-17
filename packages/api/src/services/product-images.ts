import { PRODUCT_PHOTO_TYPES, detectMimeType } from "@G-stock/core/files";
import type { Executor } from "@G-stock/db";
import { productImages, products } from "@G-stock/db/schema/catalog";
import { ORPCError } from "@orpc/server";
import { eq, inArray } from "drizzle-orm";

const ALLOWED_TYPES: ReadonlySet<string> = new Set(PRODUCT_PHOTO_TYPES);

/** Le type est lu dans le fichier, pas dans son nom : ce qui n'est pas une image est refusé. */
const readPhoto = async (photo: File): Promise<{ data: Buffer; mimeType: string }> => {
  const data = Buffer.from(await photo.arrayBuffer());
  const mimeType = detectMimeType(photo.name, data);
  if (!mimeType || !ALLOWED_TYPES.has(mimeType)) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Photo refusée : PNG, JPG ou WebP seulement",
    });
  }
  return { data, mimeType };
};

const assertProductExists = async (executor: Executor, id: string): Promise<void> => {
  const [product] = await executor
    .select({ id: products.id })
    .from(products)
    .where(eq(products.id, id));
  if (!product) {
    throw new ORPCError("NOT_FOUND", { message: "Produit introuvable" });
  }
};

/** Donne sa photo à un produit, ou la remplace. */
export const setProductImage = async (
  executor: Executor,
  input: { id: string; photo: File },
): Promise<{ id: string }> => {
  const image = await readPhoto(input.photo);
  await assertProductExists(executor, input.id);
  await executor
    .insert(productImages)
    .values({ ...image, productId: input.id })
    .onConflictDoUpdate({
      set: { ...image, updatedAt: new Date() },
      target: productImages.productId,
    });
  return { id: input.id };
};

export const removeProductImage = async (
  executor: Executor,
  id: string,
): Promise<{ id: string }> => {
  await executor.delete(productImages).where(eq(productImages.productId, id));
  return { id };
};

/**
 * Photos tirées d'un document importé : seuls les produits sans photo en reçoivent une, pour ne
 * jamais remplacer celle que l'utilisateur a choisie. À appeler dans une transaction.
 */
export const addMissingProductImages = async (
  executor: Executor,
  items: readonly { id: string; photo: File }[],
): Promise<{ added: number }> => {
  const existing = await executor
    .select({ id: productImages.productId })
    .from(productImages)
    .where(
      inArray(
        productImages.productId,
        items.map((item) => item.id),
      ),
    );
  const illustrated = new Set(existing.map((row) => row.id));
  let added = 0;
  for (const item of items) {
    if (illustrated.has(item.id)) {
      continue;
    }
    illustrated.add(item.id);
    // oxlint-disable-next-line no-await-in-loop -- une seule connexion dans la transaction
    await setProductImage(executor, item);
    added += 1;
  }
  return { added };
};

/** Image d'un produit, pour l'afficher ; `null` s'il n'en a pas. */
export const getProductImage = async (
  executor: Executor,
  id: string,
): Promise<{ data: Buffer; mimeType: string } | null> => {
  const [image] = await executor
    .select({ data: productImages.data, mimeType: productImages.mimeType })
    .from(productImages)
    .where(eq(productImages.productId, id));
  return image ?? null;
};
