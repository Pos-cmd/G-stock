import { protectedProcedure } from "../index";
import { byIdSchema } from "../schemas/common";
import {
  productCategoriesImportSchema,
  productImportSchema,
  productInputSchema,
  productListSchema,
  productPhotoInputSchema,
  productPhotosImportSchema,
  productUpdateSchema,
} from "../schemas/products";
import {
  addMissingProductImages,
  removeProductImage,
  setProductImage,
} from "../services/product-images";
import {
  createProduct,
  ensureProducts,
  fillMissingCategories,
  getProduct,
  listCategories,
  listProducts,
  removeProduct,
  setProductArchived,
  updateProduct,
} from "../services/products";

export const productsRouter = {
  /** Photos d'un document importé, pour les produits qui n'en ont pas encore. */
  addMissingPhotos: protectedProcedure
    .input(productPhotosImportSchema)
    .handler(({ context, input }) =>
      context.db.transaction((tx) => addMissingProductImages(tx, input.items)),
    ),

  archive: protectedProcedure
    .input(byIdSchema)
    .handler(({ context, input }) => setProductArchived(context.db, input.id, true)),

  categories: protectedProcedure.handler(({ context }) => listCategories(context.db)),

  create: protectedProcedure
    .input(productInputSchema)
    .handler(({ context, input }) => createProduct(context.db, input)),

  /** Produits d'un document importé : retrouvés par leur nom, ou créés, tous ou aucun. */
  ensure: protectedProcedure
    .input(productImportSchema)
    .handler(({ context, input }) =>
      context.db.transaction((tx) => ensureProducts(tx, input.items)),
    ),

  /** Catégories proposées à l'import, pour les produits qui n'en ont pas encore. */
  fillMissingCategories: protectedProcedure
    .input(productCategoriesImportSchema)
    .handler(({ context, input }) =>
      context.db.transaction((tx) => fillMissingCategories(tx, input.items)),
    ),

  get: protectedProcedure
    .input(byIdSchema)
    .handler(({ context, input }) => getProduct(context.db, input.id)),

  list: protectedProcedure
    .input(productListSchema)
    .handler(({ context, input }) => listProducts(context.db, input)),

  remove: protectedProcedure
    .input(byIdSchema)
    .handler(({ context, input }) => removeProduct(context.db, input.id)),

  removePhoto: protectedProcedure
    .input(byIdSchema)
    .handler(({ context, input }) => removeProductImage(context.db, input.id)),

  restore: protectedProcedure
    .input(byIdSchema)
    .handler(({ context, input }) => setProductArchived(context.db, input.id, false)),

  setPhoto: protectedProcedure
    .input(productPhotoInputSchema)
    .handler(({ context, input }) => setProductImage(context.db, input)),

  update: protectedProcedure
    .input(productUpdateSchema)
    .handler(({ context, input: { id, ...data } }) => updateProduct(context.db, id, data)),
};
