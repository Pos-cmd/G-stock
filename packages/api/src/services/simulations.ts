import { unitPriceOfStockUnit } from "@G-stock/core/purchasing";
import { computeSimulation } from "@G-stock/core/simulation";
import type { SimulationInput, SimulationLineInput } from "@G-stock/core/simulation";
import type { Executor } from "@G-stock/db";
import { products } from "@G-stock/db/schema/catalog";
import { purchaseOrders } from "@G-stock/db/schema/purchasing";
import { simulations } from "@G-stock/db/schema/simulations";
import { ORPCError } from "@orpc/server";
import { desc, eq, inArray, sql } from "drizzle-orm";

import type { SimulationSaveInput } from "../schemas/simulations";
import {
  copySimulationAttachments,
  detachFromSimulation,
  linkSimulationAttachments,
} from "./attachments";
import { createProduct } from "./products";
import { createPurchaseOrder } from "./purchases";

type SimulationRow = typeof simulations.$inferSelect;

/** Les simulations enregistrées avant les devis en dollars n'ont qu'un prix en RMB par ligne. */
type StoredLine = Omit<SimulationLineInput, "unitPrice"> & {
  unitPrice?: number;
  unitPriceRmb?: number;
};

/** Remet une simulation enregistrée au format actuel : devise, et prix dans cette devise. */
export const upgradeSimulationData = (data: SimulationInput): SimulationInput => ({
  ...data,
  currency: data.currency ?? "rmb",
  lines: (data.lines as readonly StoredLine[]).map(({ unitPriceRmb, ...line }) => ({
    ...line,
    unitPrice: line.unitPrice ?? unitPriceRmb ?? 0,
  })),
});

const upgraded = (row: SimulationRow): SimulationRow => ({
  ...row,
  data: upgradeSimulationData(row.data),
});

const getRow = async (executor: Executor, id: string): Promise<SimulationRow> => {
  const [row] = await executor.select().from(simulations).where(eq(simulations.id, id));
  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "Simulation introuvable" });
  }
  return upgraded(row);
};

const orderReferences = async (executor: Executor, rows: readonly SimulationRow[]) => {
  const ids = rows.flatMap((row) => (row.purchaseOrderId ? [row.purchaseOrderId] : []));
  if (ids.length === 0) {
    return new Map<string, string>();
  }
  const orders = await executor
    .select({ id: purchaseOrders.id, reference: purchaseOrders.reference })
    .from(purchaseOrders)
    .where(inArray(purchaseOrders.id, ids));
  return new Map(orders.map((order) => [order.id, order.reference]));
};

export const listSimulations = async (executor: Executor) => {
  const stored = await executor
    .select()
    .from(simulations)
    .orderBy(desc(simulations.updatedAt), desc(simulations.id));
  const rows = stored.map(upgraded);
  const references = await orderReferences(executor, rows);
  return rows.map(({ data, ...row }) => {
    const result = computeSimulation(data);
    return {
      ...row,
      lineCount: data.lines.length,
      marginFcfa: result.marginFcfa,
      marginRate: result.marginRate,
      orderReference: row.purchaseOrderId ? (references.get(row.purchaseOrderId) ?? null) : null,
      revenueFcfa: result.revenueFcfa,
      totalCostFcfa: result.totalCostFcfa,
    };
  });
};

export const getSimulation = async (executor: Executor, id: string) => {
  const row = await getRow(executor, id);
  const references = await orderReferences(executor, [row]);
  return {
    ...row,
    orderReference: row.purchaseOrderId ? (references.get(row.purchaseOrderId) ?? null) : null,
    result: computeSimulation(row.data),
  };
};

export const createSimulation = async (
  executor: Executor,
  input: SimulationSaveInput,
  userId?: string | null,
) => {
  const [created] = await executor
    .insert(simulations)
    .values({ ...input, createdBy: userId ?? null })
    .returning();
  if (!created) {
    throw new Error("L'insertion de la simulation n'a renvoyé aucune ligne");
  }
  return created;
};

export const updateSimulation = async (
  executor: Executor,
  id: string,
  input: SimulationSaveInput,
) => {
  await getRow(executor, id);
  const [updated] = await executor
    .update(simulations)
    .set(input)
    .where(eq(simulations.id, id))
    .returning();
  return updated;
};

/** Copie une simulation, fichiers joints compris. À appeler dans une transaction. */
export const duplicateSimulation = async (
  executor: Executor,
  id: string,
  userId?: string | null,
) => {
  const source = await getRow(executor, id);
  const [copy] = await executor
    .insert(simulations)
    .values({
      createdBy: userId ?? null,
      data: source.data,
      name: `${source.name} (copie)`,
      notes: source.notes,
    })
    .returning();
  if (!copy) {
    throw new Error("La copie de la simulation n'a renvoyé aucune ligne");
  }
  await copySimulationAttachments(executor, source.id, copy.id);
  return copy;
};

/**
 * Supprime une simulation. Ses fichiers restent sur la commande qui en est née ; les autres sont
 * détachés, et leurs chemins rendus pour être effacés une fois la transaction validée.
 */
export const removeSimulation = async (executor: Executor, id: string) => {
  await getRow(executor, id);
  const orphanFiles = await detachFromSimulation(executor, id);
  await executor.delete(simulations).where(eq(simulations.id, id));
  return { id, orphanFiles };
};

type CatalogPrice = Pick<typeof products.$inferSelect, "id" | "suggestedSalePriceFcfa" | "unit">;

/** Un produit créé dès l'import n'a pas encore de prix : il prend le prix simulé, jamais l'inverse. */
const fillSuggestedPrice = async (
  executor: Executor,
  product: CatalogPrice,
  unit: string,
  salePriceFcfa: number | undefined,
): Promise<void> => {
  if (product.suggestedSalePriceFcfa === null && product.unit === unit && salePriceFcfa) {
    await executor
      .update(products)
      .set({ suggestedSalePriceFcfa: salePriceFcfa })
      .where(eq(products.id, product.id));
  }
};

const resolveProduct = async (
  executor: Executor,
  line: SimulationRow["data"]["lines"][number],
  salePriceFcfa: number | undefined,
  currency: SimulationInput["currency"],
): Promise<{ id: string; created: boolean }> => {
  const columns = {
    id: products.id,
    suggestedSalePriceFcfa: products.suggestedSalePriceFcfa,
    unit: products.unit,
  };
  if (line.productId) {
    const [product] = await executor
      .select(columns)
      .from(products)
      .where(eq(products.id, line.productId));
    if (!product) {
      throw new ORPCError("NOT_FOUND", {
        message: `Produit introuvable pour « ${line.label} »`,
      });
    }
    await fillSuggestedPrice(executor, product, line.unit, salePriceFcfa);
    return { created: false, id: product.id };
  }
  const [existing] = await executor
    .select(columns)
    .from(products)
    .where(sql`lower(${products.name}) = lower(${line.label})`);
  if (existing) {
    await fillSuggestedPrice(executor, existing, line.unit, salePriceFcfa);
    return { created: false, id: existing.id };
  }
  const created = await createProduct(executor, {
    alertThreshold: 0,
    category: line.category?.trim() || null,
    name: line.label,
    notes: null,
    piecesPerUnit: line.piecesPerUnit ?? null,
    reference: line.supplierCode?.trim() || null,
    // Le prix de référence d'un produit est en RMB : un devis en dollars ne le renseigne pas.
    referencePriceRmb: currency === "rmb" ? unitPriceOfStockUnit(line) : null,
    suggestedSalePriceFcfa: salePriceFcfa ?? null,
    unit: line.unit,
  });
  return { created: true, id: created.id };
};

/**
 * Transforme une simulation en commande fournisseur (brouillon). Une ligne sans produit est
 * rattachée au produit de même nom, ou crée ce produit avec le prix de vente simulé comme prix
 * conseillé ; un produit existant sans prix conseillé prend aussi ce prix. Les frais libres deviennent des « autres frais » de l'estimation.
 * À appeler dans une transaction.
 */
export const convertSimulationToOrder = async (executor: Executor, id: string) => {
  const simulation = await getRow(executor, id);
  if (simulation.purchaseOrderId) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Cette simulation a déjà été transformée en commande",
    });
  }
  const { data } = simulation;
  const result = computeSimulation(data);

  const createdProducts: string[] = [];
  const productIds: string[] = [];
  for (const [index, line] of data.lines.entries()) {
    // Séquentiel : deux lignes du même libellé doivent retrouver le même produit.
    // oxlint-disable-next-line no-await-in-loop
    const productId = await resolveProduct(
      executor,
      line,
      result.lines[index]?.salePriceFcfa,
      data.currency,
    );
    if (productId.created) {
      createdProducts.push(line.label);
    }
    productIds.push(productId.id);
  }

  const order = await createPurchaseOrder(executor, {
    allocationMethod: data.freightAllocation,
    currency: data.currency,
    fcfaPerRmb: data.rates.fcfaPerRmb ?? null,
    fcfaPerUsd: data.rates.fcfaPerUsd,
    freightCbm: data.freightCbm,
    freightRatePerCbmFcfa: data.freightRatePerCbmFcfa,
    items: data.lines.map((line, index) => ({
      piecesPerUnit: line.piecesPerUnit ?? null,
      pricingBasis: line.pricingBasis ?? "unit",
      productId: productIds[index] ?? "",
      qty: line.qty,
      trips: line.trips,
      unitPrice: line.unitPrice,
      weightTons: line.weightTons ?? null,
    })),
    localTransportFcfa: 0,
    notes: `Créée depuis la simulation « ${simulation.name} »`,
    orderDate: new Date(),
    otherFeesFcfa: result.fees.reduce((sum, fee) => sum + fee.amountFcfa, 0),
    rmbPerUsd: data.rates.rmbPerUsd,
    supplierId: null,
  });
  await executor
    .update(simulations)
    .set({ purchaseOrderId: order.id })
    .where(eq(simulations.id, simulation.id));
  // Le devis du fournisseur suit la commande.
  await linkSimulationAttachments(executor, simulation.id, order.id);

  return { createdProducts, orderId: order.id, reference: order.reference };
};
