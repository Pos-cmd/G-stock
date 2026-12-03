import { protectedProcedure } from "../index";
import {
  lotAdjustSchema,
  lotEntrySchema,
  lotListSchema,
  lotLossSchema,
  movementListSchema,
  unpackSchema,
} from "../schemas/stock";
import { getStockSummary } from "../services/products";
import {
  adjustLot,
  createLot,
  declareLotLoss,
  listLots,
  listMovements,
  unpackProduct,
} from "../services/stock";

export const stockRouter = {
  lots: {
    adjust: protectedProcedure
      .input(lotAdjustSchema)
      .handler(({ context, input }) =>
        context.db.transaction((tx) =>
          adjustLot(tx, { ...input, userId: context.session.user.id }),
        ),
      ),

    create: protectedProcedure.input(lotEntrySchema).handler(({ context, input }) =>
      context.db.transaction((tx) =>
        createLot(tx, {
          ...input,
          source: "initial",
          userId: context.session.user.id,
        }),
      ),
    ),

    declareLoss: protectedProcedure
      .input(lotLossSchema)
      .handler(({ context, input }) =>
        context.db.transaction((tx) =>
          declareLotLoss(tx, { ...input, userId: context.session.user.id }),
        ),
      ),

    list: protectedProcedure
      .input(lotListSchema)
      .handler(({ context, input }) => listLots(context.db, input.productId, input.includeEmpty)),
  },

  movements: {
    list: protectedProcedure
      .input(movementListSchema)
      .handler(({ context, input }) => listMovements(context.db, input)),
  },

  summary: protectedProcedure.handler(({ context }) => getStockSummary(context.db)),

  unpack: protectedProcedure
    .input(unpackSchema)
    .handler(({ context, input }) =>
      context.db.transaction((tx) =>
        unpackProduct(tx, { ...input, userId: context.session.user.id }),
      ),
    ),
};
