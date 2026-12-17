import type { Database } from "@G-stock/db";
import { products } from "@G-stock/db/schema/catalog";
import { asc } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { simulationInputSchema } from "../schemas/simulations";
import type { SimulationSaveInput } from "../schemas/simulations";
import { useTestDatabase } from "../testing/database";
import { createProduct } from "./products";
import { getPurchaseOrder } from "./purchases";
import {
  convertSimulationToOrder,
  createSimulation,
  duplicateSimulation,
  getSimulation,
  listSimulations,
} from "./simulations";

let db: Database;
const getDb = useTestDatabase();
beforeEach(() => {
  db = getDb();
});

const simulation = (productId: string | null = null): SimulationSaveInput => ({
  data: {
    currency: "rmb",
    fees: [
      {
        allocationMethod: "value",
        amount: 1000,
        currency: "usd",
        label: "Douane",
      },
    ],
    freightAllocation: "weight",
    freightCbm: 10,
    freightRatePerCbmFcfa: 100_000,
    lines: [
      {
        label: "Fil galva",
        pricing: { mode: "markup", value: 25 },
        pricingBasis: "weight",
        productId,
        qty: 800,
        trips: 1,
        unit: "carton",
        unitPrice: 4450,
        weightTons: 8,
      },
      {
        label: "Pointes de toiture",
        pricing: { mode: "price", value: 16_000 },
        pricingBasis: "weight",
        productId: null,
        qty: 80,
        trips: 1,
        unit: "carton",
        unitPrice: 5100,
        weightTons: 2,
      },
    ],
    rates: { fcfaPerUsd: 598, rmbPerUsd: 7.2 },
  },
  name: "Conteneur Yiwu novembre",
  notes: null,
});

describe("simulations", () => {
  it("enregistre une simulation et en recalcule les résultats", async () => {
    const created = await createSimulation(db, simulation());
    const detail = await getSimulation(db, created.id);
    // 1 000 000 de fret + 598 000 de douane (1 000 $).
    expect(detail.result.feesFcfa).toBe(1_598_000);
    expect(detail.result.lines[1]?.revenueFcfa).toBe(1_280_000);

    const [listed] = await listSimulations(db);
    expect(listed).toMatchObject({
      lineCount: 2,
      name: "Conteneur Yiwu novembre",
      revenueFcfa: detail.result.revenueFcfa,
    });
  });

  it("duplique une simulation pour comparer", async () => {
    const created = await createSimulation(db, simulation());
    const copy = await duplicateSimulation(db, created.id);
    expect(copy.name).toBe("Conteneur Yiwu novembre (copie)");
    expect(copy.data).toEqual(created.data);
  });

  it("exige le poids quand le fret est réparti au poids", () => {
    const input = simulation();
    const [first, second] = input.data.lines;
    if (!first || !second) {
      throw new Error("Jeu de données incomplet");
    }
    const parsed = simulationInputSchema.safeParse({
      ...input,
      data: {
        ...input.data,
        lines: [{ ...first, pricingBasis: "unit", weightTons: null }, second],
      },
    });
    expect(parsed.error?.issues[0]?.path).toEqual(["data", "lines", 0, "weightTons"]);
  });
});

describe("devises", () => {
  it("relit une simulation enregistrée quand les prix étaient toujours en RMB", async () => {
    const current = simulation();
    const legacyData = {
      ...current.data,
      currency: undefined,
      lines: current.data.lines.map(({ unitPrice, ...line }) => ({
        ...line,
        unitPriceRmb: unitPrice,
      })),
    };
    const created = await createSimulation(db, {
      ...current,
      data: legacyData as unknown as SimulationSaveInput["data"],
    });
    const reference = await createSimulation(db, current);
    const legacy = await getSimulation(db, created.id);
    expect(legacy.data.currency).toBe("rmb");
    expect(legacy.data.lines[0]).not.toHaveProperty("unitPriceRmb");
    expect(legacy.result).toEqual((await getSimulation(db, reference.id)).result);
    const [listed] = await listSimulations(db);
    expect(listed?.totalCostFcfa).toBe(legacy.result.totalCostFcfa);
  });

  it("transforme une simulation en dollars en commande en dollars", async () => {
    const input = simulation();
    const [first] = input.data.lines;
    if (!first) {
      throw new Error("Jeu de données incomplet");
    }
    const created = await createSimulation(db, {
      ...input,
      data: {
        ...input.data,
        currency: "usd",
        fees: [],
        lines: [{ ...first, pricingBasis: "unit", supplierCode: "A-12", unitPrice: 20 }],
      },
    });
    const { result } = await getSimulation(db, created.id);
    const { orderId } = await convertSimulationToOrder(db, created.id);
    const order = await getPurchaseOrder(db, orderId);
    expect(order.currency).toBe("usd");
    expect(order.costs.goodsAmount).toBe(16_000);
    expect(order.costs.totalFcfa).toBe(result.totalCostFcfa);
    // Le code du fournisseur devient la référence ; un prix en dollars n'est pas un prix en RMB.
    const [product] = await db.select().from(products);
    expect(product).toMatchObject({ reference: "A-12", referencePriceRmb: null });
  });

  it("garde le taux direct en passant à la commande", async () => {
    const input = simulation();
    const created = await createSimulation(db, {
      ...input,
      data: { ...input.data, fees: [], rates: { ...input.data.rates, fcfaPerRmb: 85.5 } },
    });
    const { result } = await getSimulation(db, created.id);
    // 8 T × 4 450 + 2 T × 5 100 = 45 800 RMB.
    expect(result.goodsFcfa).toBe(45_800 * 85.5);
    const { orderId } = await convertSimulationToOrder(db, created.id);
    const order = await getPurchaseOrder(db, orderId);
    expect(order.fcfaPerRmb).toBe(85.5);
    expect(order.costs.totalFcfa).toBe(result.totalCostFcfa);
    expect(order.payment.orderFcfaRate).toBe(85.5);
    expect(order.costs.goodsUsd).toBeNull();
  });
});

describe("convertSimulationToOrder", () => {
  it("ne touche pas au prix conseillé déjà fixé, ni à un produit compté autrement", async () => {
    const base = {
      alertThreshold: 0,
      category: null,
      notes: null,
      reference: null,
      referencePriceRmb: null,
    };
    await createProduct(db, {
      ...base,
      name: "fil GALVA",
      suggestedSalePriceFcfa: 9000,
      unit: "carton",
    });
    await createProduct(db, {
      ...base,
      name: "Pointes de toiture",
      suggestedSalePriceFcfa: null,
      unit: "pièce",
    });
    const created = await createSimulation(db, simulation());
    await db.transaction((tx) => convertSimulationToOrder(tx, created.id));
    const catalog = await db.select().from(products).orderBy(asc(products.id));
    expect(catalog.map((product) => product.suggestedSalePriceFcfa)).toEqual([9000, null]);
  });

  it("crée la commande, rattache les produits existants et crée les autres", async () => {
    await createProduct(db, {
      alertThreshold: 0,
      category: null,
      name: "fil GALVA",
      notes: null,
      reference: null,
      referencePriceRmb: null,
      suggestedSalePriceFcfa: null,
      unit: "carton",
    });
    const created = await createSimulation(db, simulation());
    const result = await db.transaction((tx) => convertSimulationToOrder(tx, created.id));
    expect(result.reference).toBe("CF-2026-0001");
    expect(result.createdProducts).toEqual(["Pointes de toiture"]);

    const catalog = await db.select().from(products).orderBy(asc(products.id));
    expect(catalog.map((product) => product.name)).toEqual(["fil GALVA", "Pointes de toiture"]);
    // Le prix de vente simulé devient le prix conseillé du produit créé.
    expect(catalog[1]?.suggestedSalePriceFcfa).toBe(16_000);
    // Un produit du catalogue sans prix conseillé le prend aussi.
    expect(catalog[0]?.suggestedSalePriceFcfa).toBeGreaterThan(0);

    const order = await getPurchaseOrder(db, result.orderId);
    expect(order.status).toBe("draft");
    expect(order.otherFeesFcfa).toBe(598_000);
    expect(order.items.map((item) => [item.productName, item.qty, item.weightTons])).toEqual([
      ["fil GALVA", 800, 8],
      ["Pointes de toiture", 80, 2],
    ]);

    const detail = await getSimulation(db, created.id);
    expect(detail.orderReference).toBe("CF-2026-0001");
    await expect(db.transaction((tx) => convertSimulationToOrder(tx, created.id))).rejects.toThrow(
      "déjà été transformée",
    );
  });
});
