import { protectedProcedure } from "../index";
import { byIdSchema } from "../schemas/common";
import {
  purchaseCorrectionSchema,
  purchaseOrderInputSchema,
  purchaseOrderListSchema,
  purchaseOrderUpdateSchema,
  purchaseReceiveSchema,
  purchaseReceptionSchema,
  purchaseStatusSchema,
  supplierPaymentCancelSchema,
  supplierPaymentInputSchema,
} from "../schemas/purchases";
import { deleteFiles } from "../services/attachments";
import {
  cancelSupplierPayment,
  correctPurchaseOrder,
  createSupplierPayment,
  createPurchaseOrder,
  getPurchaseOrder,
  listPurchaseOrders,
  receivePurchaseOrder,
  removePurchaseOrder,
  saveReception,
  setPurchaseStatus,
  updatePurchaseOrder,
} from "../services/purchases";

export const purchasesRouter = {
  addPayment: protectedProcedure
    .input(supplierPaymentInputSchema)
    .handler(({ context, input }) =>
      createSupplierPayment(context.db, input, context.session.user.id)
    ),

  cancel: protectedProcedure
    .input(byIdSchema)
    .handler(({ context, input }) =>
      setPurchaseStatus(context.db, input.id, "cancelled")
    ),

  cancelPayment: protectedProcedure
    .input(supplierPaymentCancelSchema)
    .handler(({ context, input }) => cancelSupplierPayment(context.db, input)),

  /** Corrige une commande réceptionnée : frais, quantités, date, avec motif et journal. */
  correct: protectedProcedure
    .input(purchaseCorrectionSchema)
    .handler(({ context, input }) =>
      context.db.transaction((tx) =>
        correctPurchaseOrder(tx, {
          ...input,
          userId: context.session.user.id,
        })
      )
    ),

  create: protectedProcedure
    .input(purchaseOrderInputSchema)
    .handler(({ context, input }) =>
      context.db.transaction((tx) => createPurchaseOrder(tx, input))
    ),

  get: protectedProcedure
    .input(byIdSchema)
    .handler(({ context, input }) => getPurchaseOrder(context.db, input.id)),

  list: protectedProcedure
    .input(purchaseOrderListSchema)
    .handler(({ context, input }) => listPurchaseOrders(context.db, input)),

  receive: protectedProcedure
    .input(purchaseReceiveSchema)
    .handler(({ context, input }) =>
      context.db.transaction((tx) =>
        receivePurchaseOrder(tx, { ...input, userId: context.session.user.id })
      )
    ),

  remove: protectedProcedure
    .input(byIdSchema)
    .handler(async ({ context, input }) => {
      const { id, orphanFiles } = await context.db.transaction((tx) =>
        removePurchaseOrder(tx, input.id)
      );
      await deleteFiles(orphanFiles);
      return { id };
    }),

  saveReception: protectedProcedure
    .input(purchaseReceptionSchema)
    .handler(({ context, input }) =>
      context.db.transaction((tx) => saveReception(tx, input))
    ),

  setStatus: protectedProcedure
    .input(purchaseStatusSchema)
    .handler(({ context, input }) =>
      setPurchaseStatus(context.db, input.id, input.status)
    ),

  update: protectedProcedure
    .input(purchaseOrderUpdateSchema)
    .handler(({ context, input: { id, ...data } }) =>
      context.db.transaction((tx) => updatePurchaseOrder(tx, id, data))
    ),
};
