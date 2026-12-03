import { roundFcfa } from "@G-stock/core/currency";
import type { LotSource, MovementReferenceType } from "@G-stock/core/enums";
import { formatFcfa, formatQty } from "@G-stock/core/format";
import { uuidv7 } from "@G-stock/core/ids";
import {
  QTY_EPSILON,
  costAfterLoss,
  planFifo,
  roundQty,
} from "@G-stock/core/stock";
import type { Executor } from "@G-stock/db";
import { user } from "@G-stock/db/schema/auth";
import { products, suppliers } from "@G-stock/db/schema/catalog";
import {
  purchaseOrderItems,
  purchaseOrders,
} from "@G-stock/db/schema/purchasing";
import { customers, sales } from "@G-stock/db/schema/sales";
import { stockLots, stockMovements } from "@G-stock/db/schema/stock";
import { ORPCError } from "@orpc/server";
import {
  and,
  asc,
  count,
  desc,
  eq,
  getColumns,
  gt,
  gte,
  inArray,
  lte,
  or,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import type { MovementFilters, UnpackInput } from "../schemas/stock";

export interface CreateLotParams {
  productId: string;
  qty: number;
  unitCostFcfa: number;
  source: LotSource;
  receivedAt: Date;
  /** Date de l'opération ; par défaut celle de la réception du lot. */
  occurredAt?: Date | null;
  orderItemId?: string | null;
  notes?: string | null;
  userId?: string | null;
  referenceType?: MovementReferenceType;
  referenceId?: string | null;
}

export interface AdjustLotParams {
  lotId: string;
  newQty: number;
  reason: string;
  /** Date de l'inventaire ou de la casse ; aujourd'hui par défaut. */
  occurredAt?: Date | null;
  userId?: string | null;
}

export interface DeclareLotLossParams {
  lotId: string;
  qty: number;
  reason: string;
  /** Reporter la valeur perdue sur le coût des unités restantes du lot. */
  chargeToCost: boolean;
  /** Date de la casse ou du constat ; aujourd'hui par défaut. */
  occurredAt?: Date | null;
  userId?: string | null;
}

export interface ConsumeFifoParams {
  productId: string;
  qty: number;
  referenceType: MovementReferenceType;
  referenceId?: string | null;
  reason?: string | null;
  /** Date de l'opération (la date de la vente, pas celle de la saisie). */
  occurredAt?: Date | null;
  userId?: string | null;
}

export interface LotAllocation {
  lotId: string;
  qty: number;
  unitCostFcfa: number;
}

const pad = (value: number, length = 2): string =>
  String(value).padStart(length, "0");

const LOT_SUFFIX_LENGTH = 6;

/**
 * Ex. : LOT-20261026-3F9A2C. Le suffixe vient de la partie aléatoire de l'identifiant du lot :
 * aucun compteur, donc aucun risque de doublon.
 */
export const buildLotCode = (receivedAt: Date, lotId: string): string => {
  const day = `${receivedAt.getFullYear()}${pad(receivedAt.getMonth() + 1)}${pad(receivedAt.getDate())}`;
  return `LOT-${day}-${lotId.slice(-LOT_SUFFIX_LENGTH).toUpperCase()}`;
};

const getActiveProduct = async (executor: Executor, productId: string) => {
  const [product] = await executor
    .select()
    .from(products)
    .where(eq(products.id, productId));
  if (!product) {
    throw new ORPCError("NOT_FOUND", { message: "Produit introuvable" });
  }
  if (product.archivedAt) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Ce produit est archivé : restaurez-le avant de mouvementer son stock",
    });
  }
  return product;
};

/** Crée un lot et son mouvement d'entrée. À appeler dans une transaction. */
export const createLot = async (
  executor: Executor,
  params: CreateLotParams
) => {
  const qty = roundQty(params.qty);
  if (qty <= QTY_EPSILON) {
    throw new ORPCError("BAD_REQUEST", {
      message: "La quantité doit être supérieure à zéro",
    });
  }
  await getActiveProduct(executor, params.productId);

  const lotId = uuidv7();
  const [inserted] = await executor
    .insert(stockLots)
    .values({
      id: lotId,
      lotCode: buildLotCode(params.receivedAt, lotId),
      notes: params.notes ?? null,
      orderItemId: params.orderItemId ?? null,
      productId: params.productId,
      qtyInitial: qty,
      qtyRemaining: qty,
      receivedAt: params.receivedAt,
      source: params.source,
      unitCostFcfa: params.unitCostFcfa,
    })
    .returning();
  if (!inserted) {
    throw new Error("L'insertion du lot n'a renvoyé aucune ligne");
  }

  await executor.insert(stockMovements).values({
    createdBy: params.userId ?? null,
    lotId: inserted.id,
    occurredAt: params.occurredAt ?? params.receivedAt,
    productId: params.productId,
    qty,
    reason: params.notes ?? null,
    referenceId: params.referenceId ?? null,
    referenceType: params.referenceType ?? "manual",
    type: "in",
    unitCostFcfa: params.unitCostFcfa,
  });

  return inserted;
};

/** Corrige la quantité restante d'un lot (inventaire, casse…) et trace l'écart. */
export const adjustLot = async (
  executor: Executor,
  params: AdjustLotParams
) => {
  const reason = params.reason.trim();
  if (!reason) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Le motif de l'ajustement est obligatoire",
    });
  }
  const newQty = roundQty(params.newQty);
  if (newQty < 0) {
    throw new ORPCError("BAD_REQUEST", {
      message: "La quantité ne peut pas être négative",
    });
  }

  const [lot] = await executor
    .select()
    .from(stockLots)
    .where(eq(stockLots.id, params.lotId));
  if (!lot) {
    throw new ORPCError("NOT_FOUND", { message: "Lot introuvable" });
  }
  await getActiveProduct(executor, lot.productId);

  const delta = roundQty(newQty - lot.qtyRemaining);
  if (Math.abs(delta) <= QTY_EPSILON) {
    throw new ORPCError("BAD_REQUEST", {
      message: "La nouvelle quantité est identique",
    });
  }

  await executor
    .update(stockLots)
    .set({ qtyRemaining: newQty })
    .where(eq(stockLots.id, lot.id));
  await executor.insert(stockMovements).values({
    createdBy: params.userId ?? null,
    lotId: lot.id,
    occurredAt: params.occurredAt ?? new Date(),
    productId: lot.productId,
    qty: delta,
    reason,
    referenceType: "manual",
    type: "adjustment",
    unitCostFcfa: lot.unitCostFcfa,
  });

  return { delta, lotId: lot.id, qtyRemaining: newQty };
};

/**
 * Perte constatée après coup sur un lot (casse, avarie, vol, manquant découvert au déballage) :
 * la quantité sort du stock avec son motif, en mouvement « perte ». Reportée sur le coût, sa
 * valeur se répartit sur les unités restantes du lot : la valeur du lot ne change pas et les
 * prochaines ventes portent la perte dans leur coût. Sinon elle sort du stock à son coût, comme
 * une perte sèche. Les ventes déjà passées gardent le coût qu'elles ont figé.
 * À appeler dans une transaction.
 */
export const declareLotLoss = async (
  executor: Executor,
  params: DeclareLotLossParams
) => {
  const reason = params.reason.trim();
  if (!reason) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Le motif de la perte est obligatoire",
    });
  }
  const qty = roundQty(params.qty);
  if (qty <= QTY_EPSILON) {
    throw new ORPCError("BAD_REQUEST", {
      message: "La quantité perdue doit être supérieure à zéro",
    });
  }

  const [lot] = await executor
    .select()
    .from(stockLots)
    .where(eq(stockLots.id, params.lotId));
  if (!lot) {
    throw new ORPCError("NOT_FOUND", { message: "Lot introuvable" });
  }
  await getActiveProduct(executor, lot.productId);
  if (qty > lot.qtyRemaining + QTY_EPSILON) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Il ne reste que ${formatQty(lot.qtyRemaining)} dans ce lot : la perte ne peut pas dépasser ce reste`,
    });
  }

  const qtyRemaining = Math.max(roundQty(lot.qtyRemaining - qty), 0);
  const unitCostFcfa = params.chargeToCost
    ? costAfterLoss(lot.unitCostFcfa, lot.qtyRemaining, qty)
    : lot.unitCostFcfa;
  const chargedToCost = unitCostFcfa !== lot.unitCostFcfa;

  await executor
    .update(stockLots)
    .set({ qtyRemaining, unitCostFcfa })
    .where(eq(stockLots.id, lot.id));
  // Le mouvement garde le coût d'avant la perte : sa valeur est celle de la marchandise perdue.
  await executor.insert(stockMovements).values({
    createdBy: params.userId ?? null,
    lotId: lot.id,
    occurredAt: params.occurredAt ?? new Date(),
    productId: lot.productId,
    qty: -qty,
    reason: chargedToCost
      ? `${reason} (reportée sur le coût du lot : ${formatFcfa(lot.unitCostFcfa)} → ${formatFcfa(unitCostFcfa)})`
      : reason,
    referenceType: "loss",
    type: "adjustment",
    unitCostFcfa: lot.unitCostFcfa,
  });

  return {
    chargedToCost,
    lossFcfa: roundFcfa(qty * lot.unitCostFcfa),
    lostQty: qty,
    lotId: lot.id,
    previousUnitCostFcfa: lot.unitCostFcfa,
    qtyRemaining,
    unitCostFcfa,
  };
};

/** Lots d'un produit qui ont encore du stock, du plus ancien au plus récent (ordre FIFO). */
export const listAvailableLots = (executor: Executor, productId: string) =>
  executor
    .select()
    .from(stockLots)
    .where(
      and(
        eq(stockLots.productId, productId),
        gt(stockLots.qtyRemaining, QTY_EPSILON)
      )
    )
    .orderBy(asc(stockLots.receivedAt), asc(stockLots.id));

export interface ReturnToLotsParams {
  productId: string;
  allocations: readonly { lotId: string; qty: number; unitCostFcfa: number }[];
  referenceType: MovementReferenceType;
  referenceId?: string | null;
  reason: string;
  /** Date de l'opération (l'annulation, la reprise) ; aujourd'hui par défaut. */
  occurredAt?: Date | null;
  userId?: string | null;
}

/** Remet des quantités dans les lots d'où elles étaient sorties (annulation d'une vente). */
export const returnToLots = async (
  executor: Executor,
  params: ReturnToLotsParams
) => {
  if (params.allocations.length === 0) {
    return;
  }
  await Promise.all(
    params.allocations.map((allocation) =>
      executor
        .update(stockLots)
        .set({
          qtyRemaining: sql`round(${stockLots.qtyRemaining} + ${allocation.qty}, 3)`,
        })
        .where(eq(stockLots.id, allocation.lotId))
    )
  );
  await executor.insert(stockMovements).values(
    params.allocations.map((allocation) => ({
      createdBy: params.userId ?? null,
      lotId: allocation.lotId,
      occurredAt: params.occurredAt ?? new Date(),
      productId: params.productId,
      qty: allocation.qty,
      reason: params.reason,
      referenceId: params.referenceId ?? null,
      referenceType: params.referenceType,
      type: "in" as const,
      unitCostFcfa: allocation.unitCostFcfa,
    }))
  );
};

/**
 * Prélève une quantité sur les lots les plus anciens (FIFO) et trace chaque sortie.
 * Rien n'est écrit si le stock est insuffisant.
 */
export const consumeFifo = async (
  executor: Executor,
  params: ConsumeFifoParams
): Promise<LotAllocation[]> => {
  const requested = roundQty(params.qty);
  if (requested <= QTY_EPSILON) {
    throw new ORPCError("BAD_REQUEST", {
      message: "La quantité doit être supérieure à zéro",
    });
  }

  const lots = await listAvailableLots(executor, params.productId);
  const { allocations, missingQty } = planFifo(lots, requested);

  if (missingQty > QTY_EPSILON) {
    const available = roundQty(requested - missingQty);
    throw new ORPCError("BAD_REQUEST", {
      message: `Stock insuffisant : ${available} disponible(s) pour ${requested} demandé(s)`,
    });
  }

  await Promise.all(
    allocations.map((allocation) =>
      executor
        .update(stockLots)
        .set({ qtyRemaining: allocation.qtyLeft })
        .where(eq(stockLots.id, allocation.lotId))
    )
  );
  await executor.insert(stockMovements).values(
    allocations.map((allocation) => ({
      createdBy: params.userId ?? null,
      lotId: allocation.lotId,
      occurredAt: params.occurredAt ?? new Date(),
      productId: params.productId,
      qty: -allocation.qty,
      reason: params.reason ?? null,
      referenceId: params.referenceId ?? null,
      referenceType: params.referenceType,
      type: "out" as const,
      unitCostFcfa: allocation.unitCostFcfa,
    }))
  );

  return allocations.map(({ lotId, qty, unitCostFcfa }) => ({
    lotId,
    qty,
    unitCostFcfa,
  }));
};

export const listLots = (
  executor: Executor,
  productId: string,
  includeEmpty: boolean
) => {
  const conditions: SQL[] = [eq(stockLots.productId, productId)];
  if (!includeEmpty) {
    conditions.push(gt(stockLots.qtyRemaining, QTY_EPSILON));
  }
  return executor
    .select({
      ...getColumns(stockLots),
      orderId: purchaseOrders.id,
      orderReference: purchaseOrders.reference,
    })
    .from(stockLots)
    .leftJoin(
      purchaseOrderItems,
      eq(purchaseOrderItems.id, stockLots.orderItemId)
    )
    .leftJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderItems.orderId))
    .where(and(...conditions))
    .orderBy(desc(stockLots.receivedAt), desc(stockLots.id));
};

export interface MovementParty {
  id: string;
  kind: "customer" | "supplier";
  name: string;
}

/** Clé d'un tiers dans la page : la référence d'origine et son type. */
const partyKey = (
  referenceType: MovementReferenceType,
  referenceId: string | null
): string | null => {
  if (!referenceId) {
    return null;
  }
  if (referenceType === "sale" || referenceType === "purchase_order") {
    return `${referenceType}:${referenceId}`;
  }
  return null;
};

/**
 * Tiers d'une page de mouvements : le client de la vente, le fournisseur de la commande.
 * Une requête par type de référence, jamais une par ligne.
 */
const resolveParties = async (
  executor: Executor,
  rows: readonly {
    referenceId: string | null;
    referenceType: MovementReferenceType;
  }[]
): Promise<Map<string, MovementParty>> => {
  const idsOf = (type: MovementReferenceType) => [
    ...new Set(
      rows
        .filter((row) => row.referenceType === type && row.referenceId)
        .map((row) => row.referenceId as string)
    ),
  ];
  const saleIds = idsOf("sale");
  const orderIds = idsOf("purchase_order");
  const [saleRows, orderRows] = await Promise.all([
    saleIds.length > 0
      ? executor
          .select({ id: sales.id, name: customers.name })
          .from(sales)
          .innerJoin(customers, eq(customers.id, sales.customerId))
          .where(inArray(sales.id, saleIds))
      : [],
    orderIds.length > 0
      ? executor
          .select({ id: purchaseOrders.id, name: suppliers.name })
          .from(purchaseOrders)
          .leftJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
          .where(inArray(purchaseOrders.id, orderIds))
      : [],
  ]);
  const parties = new Map<string, MovementParty>();
  for (const row of saleRows) {
    parties.set(`sale:${row.id}`, {
      id: row.id,
      kind: "customer",
      name: row.name,
    });
  }
  for (const row of orderRows) {
    if (row.name) {
      parties.set(`purchase_order:${row.id}`, {
        id: row.id,
        kind: "supplier",
        name: row.name,
      });
    }
  }
  return parties;
};

/**
 * Mouvement neutralisé par une annulation de vente : la sortie de la vente (et ses modifications)
 * et le retour en stock de l'annulation elle-même, qui s'annulent l'un l'autre. Tout mouvement
 * d'une vente enregistré jusqu'à sa dernière annulation compte pour rien ; après une restauration,
 * seuls les mouvements de la restauration restent. Les identifiants (UUID v7) suivent l'ordre
 * d'enregistrement.
 */
const voidedBySaleCancellation = (
  referenceType: SQL,
  referenceId: SQL,
  movementId: SQL
) => sql`(${referenceType} = 'sale' and exists (
  select 1 from ${stockMovements} as cancellation
  where cancellation.reference_type = 'sale'
    and cancellation.reference_id = ${referenceId}
    and cancellation.type = 'in'
    and cancellation.reason like 'Annulation %'
    and cancellation.id >= ${movementId}
))`;

const voidedSql = voidedBySaleCancellation(
  sql`${stockMovements.referenceType}`,
  sql`${stockMovements.referenceId}`,
  sql`${stockMovements.id}`
);

/**
 * Stock du produit juste après un mouvement : somme de tous ses mouvements jusqu'à celui-ci.
 * Calculé sur tout l'historique du produit, donc juste même quand la page est filtrée par date.
 * À date égale (deux mouvements le même jour), l'identifiant départage, dans l'ordre
 * d'enregistrement : le tableau trie les mouvements de la même façon.
 * Sans les annulations, le stock se lit comme si les ventes annulées n'avaient jamais eu lieu.
 */
const stockAfterSql = (withVoided: boolean) => sql<number>`coalesce((
  select sum(m2.qty) from ${stockMovements} as m2
  where m2.product_id = ${stockMovements.productId}
    and (
      m2.occurred_at < ${stockMovements.occurredAt}
      or (
        m2.occurred_at = ${stockMovements.occurredAt}
        and m2.id <= ${stockMovements.id}
      )
    )
    ${withVoided ? sql`` : sql`and not ${voidedBySaleCancellation(sql`m2.reference_type`, sql`m2.reference_id`, sql`m2.id`)}`}
), 0)`;

export const listMovements = async (
  executor: Executor,
  filters: MovementFilters
) => {
  const conditions: SQL[] = [];
  if (filters.productId) {
    conditions.push(eq(stockMovements.productId, filters.productId));
  }
  if (filters.type) {
    conditions.push(eq(stockMovements.type, filters.type));
  }
  // Ventes annulées : leur sortie et leur retour en stock sont masqués, sauf à la demande.
  if (!filters.showCancelled) {
    conditions.push(sql`not ${voidedSql}`);
  }
  // Bornes sur la date de l'opération : c'est elle que l'on cherche, pas la date de saisie.
  if (filters.from) {
    conditions.push(gte(stockMovements.occurredAt, filters.from));
  }
  if (filters.to) {
    conditions.push(lte(stockMovements.occurredAt, filters.to));
  }
  if (filters.search) {
    const needle = filters.search.toLowerCase();
    conditions.push(
      or(
        sql`instr(lower(${products.name}), ${needle}) > 0`,
        sql`instr(lower(${stockLots.lotCode}), ${needle}) > 0`,
        sql`instr(lower(coalesce(${stockMovements.reason}, '')), ${needle}) > 0`,
        // Nom du client de la vente, ou du fournisseur de la commande, via la référence.
        sql`exists (select 1 from ${sales} join ${customers} on ${customers.id} = ${sales.customerId} where ${sales.id} = ${stockMovements.referenceId} and instr(lower(${customers.name}), ${needle}) > 0)`,
        sql`exists (select 1 from ${purchaseOrders} left join ${suppliers} on ${suppliers.id} = ${purchaseOrders.supplierId} where ${purchaseOrders.id} = ${stockMovements.referenceId} and instr(lower(coalesce(${suppliers.name}, '')), ${needle}) > 0)`
      ) as SQL
    );
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;
  // Valeur d'un mouvement : quantité (sans signe) × coût unitaire.
  const sortColumns = {
    createdAt: stockMovements.createdAt,
    occurredAt: stockMovements.occurredAt,
    productName: products.name,
    qty: stockMovements.qty,
    unitCostFcfa: sql`abs(${stockMovements.qty}) * ${stockMovements.unitCostFcfa}`,
  };
  const sortColumn = sortColumns[filters.sort?.id ?? "occurredAt"];
  const descending = filters.sort ? filters.sort.desc : true;

  const [items, [totals]] = await Promise.all([
    executor
      .select({
        authorName: user.name,
        createdAt: stockMovements.createdAt,
        id: stockMovements.id,
        lotCode: stockLots.lotCode,
        lotId: stockMovements.lotId,
        occurredAt: stockMovements.occurredAt,
        productId: stockMovements.productId,
        productName: products.name,
        productUnit: products.unit,
        qty: stockMovements.qty,
        reason: stockMovements.reason,
        referenceId: stockMovements.referenceId,
        referenceType: stockMovements.referenceType,
        stockAfter: stockAfterSql(filters.showCancelled === true),
        type: stockMovements.type,
        unitCostFcfa: stockMovements.unitCostFcfa,
        voided: sql<number>`${voidedSql}`,
      })
      .from(stockMovements)
      .innerJoin(products, eq(products.id, stockMovements.productId))
      .innerJoin(stockLots, eq(stockLots.id, stockMovements.lotId))
      .leftJoin(user, eq(user.id, stockMovements.createdBy))
      .where(where)
      // Même sens pour le départage : à date égale, l'ordre d'enregistrement, comme le stock après.
      .orderBy(
        descending ? desc(sortColumn) : asc(sortColumn),
        descending ? desc(stockMovements.id) : asc(stockMovements.id)
      )
      .limit(filters.pageSize)
      .offset((filters.page - 1) * filters.pageSize),
    executor
      .select({ total: count() })
      .from(stockMovements)
      .innerJoin(products, eq(products.id, stockMovements.productId))
      .innerJoin(stockLots, eq(stockLots.id, stockMovements.lotId))
      .where(where),
  ]);

  const parties = await resolveParties(executor, items);
  return {
    items: items.map((item) => {
      const key = partyKey(item.referenceType, item.referenceId);
      return {
        ...item,
        party: key ? (parties.get(key) ?? null) : null,
        voided: Boolean(item.voided),
      };
    }),
    total: totals?.total ?? 0,
  };
};

/** Produit « pièce » d'un carton : celui déjà lié, sinon « <nom> (pièce) », créé au besoin. */
const ensurePieceProduct = async (
  executor: Executor,
  pack: typeof products.$inferSelect,
  piecesPerUnit: number
) => {
  if (pack.pieceProductId) {
    return getActiveProduct(executor, pack.pieceProductId);
  }
  const name = `${pack.name} (pièce)`;
  const [existing] = await executor
    .select()
    .from(products)
    .where(sql`lower(${products.name}) = lower(${name})`);
  const piece =
    existing ??
    (
      await executor
        .insert(products)
        .values({
          alertThreshold: 0,
          category: pack.category,
          name,
          notes: `Pièces issues de « ${pack.name} » (${piecesPerUnit} par ${pack.unit}).`,
          suggestedSalePriceFcfa:
            pack.suggestedSalePriceFcfa === null
              ? null
              : Math.round(pack.suggestedSalePriceFcfa / piecesPerUnit),
          unit: "pièce",
        })
        .returning()
    )[0];
  if (!piece) {
    throw new Error("La création du produit pièce n'a renvoyé aucune ligne");
  }
  if (piece.archivedAt) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Le produit « ${piece.name} » est archivé : restaurez-le avant d'ouvrir un carton`,
    });
  }
  await executor
    .update(products)
    .set({ pieceProductId: piece.id })
    .where(eq(products.id, pack.id));
  return piece;
};

/**
 * Ouvre des cartons (cas exceptionnels de vente au détail) : les cartons sortent du stock en
 * FIFO et leurs pièces entrent dans le produit « pièce », chaque lot de pièces gardant le coût
 * de revient de son carton divisé par le nombre de pièces. À appeler dans une transaction.
 */
export const unpackProduct = async (
  executor: Executor,
  params: UnpackInput & { userId?: string | null }
) => {
  const pack = await getActiveProduct(executor, params.productId);
  const { piecesPerUnit } = pack;
  if (!piecesPerUnit || piecesPerUnit < 2) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Indiquez d'abord le nombre de pièces par ${pack.unit} dans la fiche du produit`,
    });
  }
  const piece = await ensurePieceProduct(executor, pack, piecesPerUnit);
  const pieceCount = params.qty * piecesPerUnit;
  const occurredAt = params.occurredAt ?? new Date();
  const allocations = await consumeFifo(executor, {
    occurredAt,
    productId: pack.id,
    qty: params.qty,
    reason: `Ouverture : ${pieceCount} pièces vers « ${piece.name} »`,
    referenceId: piece.id,
    referenceType: "unpack",
    userId: params.userId,
  });

  const lots = [];
  for (const allocation of allocations) {
    // Séquentiel : un lot de pièces par lot de cartons ouvert, dans l'ordre FIFO.
    // oxlint-disable-next-line no-await-in-loop
    const lot = await createLot(executor, {
      notes: `Ouverture de ${allocation.qty} ${pack.unit} de « ${pack.name} »`,
      occurredAt,
      productId: piece.id,
      qty: allocation.qty * piecesPerUnit,
      receivedAt: occurredAt,
      referenceId: pack.id,
      referenceType: "unpack",
      source: "unpack",
      unitCostFcfa: Math.round(allocation.unitCostFcfa / piecesPerUnit),
      userId: params.userId,
    });
    lots.push(lot);
  }

  return {
    lotCount: lots.length,
    pieceCount,
    pieceProductId: piece.id,
    pieceProductName: piece.name,
  };
};
