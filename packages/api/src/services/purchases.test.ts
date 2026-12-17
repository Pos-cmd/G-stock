import { computeLandedCostsFromFees } from "@G-stock/core/purchasing";
import type { Database } from "@G-stock/db";
import { stockLots, stockMovements } from "@G-stock/db/schema/stock";
import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { purchaseOrderInputSchema } from "../schemas/purchases";
import type {
  PurchaseFeeInput,
  PurchaseOrderInput,
} from "../schemas/purchases";
import { useTestDatabase } from "../testing/database";
import { createCustomer } from "./customers";
import { createProduct, getProduct, setProductArchived } from "./products";
import {
  cancelSupplierPayment,
  correctPurchaseOrder,
  createPurchaseOrder,
  createSupplierPayment,
  getPurchaseOrder,
  listPurchaseOrders,
  receivePurchaseOrder,
  removePurchaseOrder,
  saveReception,
  setPurchaseStatus,
  updatePurchaseOrder,
} from "./purchases";
import { createSale, getSale } from "./sales";
import {
  listLots,
  listMovements,
  consumeFifo,
  createLot,
  declareLotLoss,
} from "./stock";
import {
  createSupplier,
  getSupplier,
  listSuppliers,
  removeSupplier,
} from "./suppliers";

let db: Database;
const getDb = useTestDatabase();
beforeEach(() => {
  db = getDb();
});

const MARCH_1 = new Date(2026, 2, 1);
const APRIL_15 = new Date(2026, 3, 15);

const newProduct = (name: string) =>
  createProduct(db, {
    alertThreshold: 0,
    category: null,
    name,
    notes: null,
    reference: null,
    referencePriceRmb: null,
    suggestedSalePriceFcfa: null,
    unit: "rouleau",
  });

// Même jeu de données que les tests de @G-stock/core/purchasing :
// 400 000 FCFA de frais, répartis 3:1 → coûts unitaires 8 980 et 4 990 FCFA.
const orderInput = async (overrides: Partial<PurchaseOrderInput> = {}) => {
  const wax = await newProduct("Wax");
  const bazin = await newProduct("Bazin");
  const input: PurchaseOrderInput = {
    allocationMethod: "proportional",
    currency: "rmb",
    fcfaPerUsd: 598,
    freightCbm: 2,
    freightRatePerCbmFcfa: 150_000,
    items: [
      { productId: wax.id, qty: 100, trips: 3, unitPrice: 72 },
      { productId: bazin.id, qty: 50, trips: 1, unitPrice: 36 },
    ],
    localTransportFcfa: 100_000,
    notes: null,
    orderDate: MARCH_1,
    otherFeesFcfa: 0,
    rmbPerUsd: 7.2,
    supplierId: null,
    ...overrides,
  };
  return { bazin, input, wax };
};

const create = (input: PurchaseOrderInput) =>
  db.transaction((tx) => createPurchaseOrder(tx, input));

interface ReceptionOptions {
  fees?: PurchaseFeeInput[];
  qtyReceived?: (qty: number, index: number) => number;
}

/** Par défaut, réception « comme prévu » : frais réels = estimation, tout est reçu. */
const receptionInput = async (id: number, options: ReceptionOptions = {}) => {
  const detail = await getPurchaseOrder(db, id);
  return {
    arrivedAt: null,
    billOfLading: null,
    containerNumber: null,
    fees: options.fees ?? [
      {
        allocationMethod: detail.allocationMethod,
        amount: detail.estimate.feesFcfa,
        currency: "fcfa" as const,
        label: "Frais",
      },
    ],
    forwarder: null,
    id,
    items: detail.items.map((item, index) => ({
      id: item.id,
      qtyReceived: options.qtyReceived?.(item.qty, index) ?? item.qty,
    })),
  };
};

const receive = async (id: number, options?: ReceptionOptions) => {
  const input = await receptionInput(id, options);
  return db.transaction((tx) =>
    receivePurchaseOrder(tx, { ...input, receivedAt: APRIL_15 })
  );
};

describe("createPurchaseOrder", () => {
  it("numérote les commandes par année et calcule le coût de revient de chaque ligne", async () => {
    const { input } = await orderInput();
    const first = await create(input);
    const second = await create(input);
    expect(first.reference).toBe("CF-2026-0001");
    expect(second.reference).toBe("CF-2026-0002");
    expect(first.status).toBe("draft");

    const detail = await getPurchaseOrder(db, first.id);
    expect(detail.items.map((item) => item.unitCostFcfa)).toEqual([8980, 4990]);
    expect(detail.items.map((item) => item.transportShareFcfa)).toEqual([
      300_000, 100_000,
    ]);
    expect(detail.costs.totalFcfa).toBe(1_147_500);
    expect(detail.isLocked).toBe(false);
  });

  it("convertit au taux direct FCFA pour 1 RMB, jusqu'aux lots en stock", async () => {
    const { input } = await orderInput({ fcfaPerRmb: 100 });
    const order = await create(input);
    const detail = await getPurchaseOrder(db, order.id);
    expect(detail.items.map((item) => item.unitCostFcfa)).toEqual([
      10_200, 5600,
    ]);

    await receive(order.id);
    const lots = await db.select().from(stockLots).orderBy(asc(stockLots.id));
    expect(lots.map((lot) => lot.unitCostFcfa).toSorted((a, b) => b - a)).toEqual(
      [10_200, 5600]
    );
  });

  it("refuse un produit archivé", async () => {
    const { input, wax } = await orderInput();
    await setProductArchived(db, wax.id, true);
    await expect(create(input)).rejects.toThrow("archivé");
  });
});

describe("updatePurchaseOrder", () => {
  it("remplace les lignes et recalcule les coûts", async () => {
    const { input } = await orderInput();
    const order = await create(input);
    await db.transaction((tx) =>
      updatePurchaseOrder(tx, order.id, { ...input, allocationMethod: "equal" })
    );

    const detail = await getPurchaseOrder(db, order.id);
    expect(detail.items).toHaveLength(2);
    expect(detail.items.map((item) => item.unitCostFcfa)).toEqual([7980, 6990]);
  });
});

describe("receivePurchaseOrder", () => {
  it("crée un lot par ligne au coût de revient et trace les entrées", async () => {
    const { input, wax, bazin } = await orderInput();
    const order = await create(input);
    const result = await receive(order.id);
    expect(result.lotCount).toBe(2);

    const lots = await db.select().from(stockLots).orderBy(asc(stockLots.id));
    expect(
      lots.map((lot) => [lot.productId, lot.qtyInitial, lot.unitCostFcfa])
    ).toEqual([
      [wax.id, 100, 8980],
      [bazin.id, 50, 4990],
    ]);
    expect(
      lots.every((lot) => lot.source === "purchase" && lot.orderItemId !== null)
    ).toBe(true);
    expect(lots[0]?.receivedAt).toEqual(APRIL_15);

    const movements = await db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.referenceType, "purchase_order"));
    expect(movements).toHaveLength(2);
    expect(
      movements.every((movement) => movement.referenceId === order.id)
    ).toBe(true);

    const detail = await getPurchaseOrder(db, order.id);
    expect(detail.status).toBe("received");
    expect(detail.receivedAt).toEqual(APRIL_15);
    expect(detail.isLocked).toBe(true);
    expect(
      detail.items.every((item) => item.lotCode?.startsWith("LOT-20260415-"))
    ).toBe(true);

    const product = await getProduct(db, wax.id);
    expect(product.stockValueFcfa).toBe(898_000);
    const [waxLot] = await listLots(db, wax.id, true);
    expect(waxLot?.orderReference).toBe("CF-2026-0001");
  });

  it("verrouille la commande une fois reçue", async () => {
    const { input } = await orderInput();
    const order = await create(input);
    await receive(order.id);

    await expect(receive(order.id)).rejects.toThrow("déjà été réceptionnée");
    await expect(
      db.transaction((tx) => updatePurchaseOrder(tx, order.id, input))
    ).rejects.toThrow("déjà été réceptionnée");
    await expect(
      setPurchaseStatus(db, order.id, "cancelled")
    ).rejects.toThrow();
    await expect(removePurchaseOrder(db, order.id)).rejects.toThrow(
      "brouillon ou annulées"
    );
    expect(await db.select().from(stockLots)).toHaveLength(2);
  });

  it("refuse une commande annulée", async () => {
    const { input } = await orderInput();
    const order = await create(input);
    await setPurchaseStatus(db, order.id, "cancelled");
    await expect(receive(order.id)).rejects.toThrow("annulée");
  });
});

describe("mouvements de réception", () => {
  it("date l'entrée au jour de la réception et nomme le fournisseur", async () => {
    const supplier = await createSupplier(db, {
      contact: null,
      country: "Chine",
      name: "Dalian Jiayi",
      notes: null,
      phone: null,
    });
    const { input } = await orderInput({ supplierId: supplier.id });
    const order = await create(input);
    await receive(order.id);

    const { items } = await listMovements(db, {
      page: 1,
      pageSize: 25,
      type: "in",
    });
    expect(items).toHaveLength(2);
    expect(
      items.every((item) => item.occurredAt.getTime() === APRIL_15.getTime())
    ).toBe(true);
    expect(items[0]?.party).toEqual({
      id: order.id,
      kind: "supplier",
      name: "Dalian Jiayi",
    });

    const found = await listMovements(db, {
      page: 1,
      pageSize: 25,
      search: "dalian",
    });
    expect(found.total).toBe(2);
  });

  it("corrige la date d'entrée en stock d'une commande déjà reçue", async () => {
    const { input } = await orderInput();
    const order = await create(input);
    await receive(order.id);
    const JULY_5 = new Date(2026, 6, 5);
    const reception = await receptionInput(order.id);

    const result = await db.transaction((tx) =>
      correctPurchaseOrder(tx, {
        ...reception,
        reason: "date de reception erronee",
        receivedAt: JULY_5,
      })
    );
    expect(result).toMatchObject({ lotCount: 2, movementCount: 2 });

    const detail = await getPurchaseOrder(db, order.id);
    expect(detail.receivedAt).toEqual(JULY_5);
    const lots = await db.select().from(stockLots);
    expect(
      lots.every((lot) => lot.receivedAt.getTime() === JULY_5.getTime())
    ).toBe(true);

    const { items } = await listMovements(db, {
      page: 1,
      pageSize: 25,
      type: "in",
    });
    expect(
      items.every((item) => item.occurredAt.getTime() === JULY_5.getTime())
    ).toBe(true);
    expect(detail.revisions).toHaveLength(1);
    expect(detail.revisions[0]?.reason).toBe("date de reception erronee");
    expect(detail.revisions[0]?.summary).toContain("entrée en stock");
  });

  it("corrige les frais réels et reporte le coût dans les lots", async () => {
    const { input } = await orderInput();
    const order = await create(input);
    await receive(order.id);
    const before = await getPurchaseOrder(db, order.id);
    const lotRows = await db
      .select()
      .from(stockLots)
      .orderBy(asc(stockLots.id));
    const lotId = lotRows[0]?.id;
    const lotCostOf = async (id: string) => {
      const rows = await db
        .select()
        .from(stockLots)
        .where(eq(stockLots.id, id));
      return rows[0]?.unitCostFcfa;
    };
    const lotCostBefore = await lotCostOf(lotId ?? "");
    const reception = await receptionInput(order.id, {
      fees: [
        {
          allocationMethod: "proportional",
          amount: 200_000,
          currency: "fcfa",
          label: "Douane",
        },
      ],
    });

    await db.transaction((tx) =>
      correctPurchaseOrder(tx, {
        ...reception,
        reason: "douane sous-estimee",
        receivedAt: APRIL_15,
      })
    );

    const after = await getPurchaseOrder(db, order.id);
    expect(after.fees).toHaveLength(1);
    expect(after.fees[0]?.amountFcfa).toBe(200_000);
    expect(after.costs.totalFcfa).toBeLessThan(before.costs.totalFcfa);
    const lotCostAfter = await lotCostOf(lotId ?? "");
    expect(lotCostAfter).toBeLessThan(lotCostBefore ?? 0);
    // Le mouvement d'entrée de ce lot suit le nouveau coût.
    const { items } = await listMovements(db, {
      page: 1,
      pageSize: 25,
      type: "in",
    });
    const movement = items.find((item) => item.lotId === lotId);
    expect(movement?.unitCostFcfa).toBe(lotCostAfter);
    expect(after.revisions[0]?.summary).toContain("frais");
  });

  it("refuse une quantité reçue inférieure à ce qui est déjà vendu", async () => {
    const { input, wax } = await orderInput();
    const order = await create(input);
    await receive(order.id);
    await db.transaction((tx) =>
      consumeFifo(tx, {
        occurredAt: APRIL_15,
        productId: wax.id,
        qty: 60,
        reason: "Test",
        referenceType: "manual",
      })
    );

    const reception = await receptionInput(order.id, {
      qtyReceived: (qty, index) => (index === 0 ? 30 : qty),
    });

    await expect(
      db.transaction((tx) =>
        correctPurchaseOrder(tx, {
          ...reception,
          reason: "erreur de quantite",
          receivedAt: APRIL_15,
        })
      )
    ).rejects.toThrow("déjà vendus");
  });

  it("ne change pas la marge d'une vente déjà enregistrée", async () => {
    const { input, wax } = await orderInput();
    const order = await create(input);
    await receive(order.id);
    const customer = await createCustomer(db, {
      address: null,
      name: "Client",
      notes: null,
      phone: null,
    });
    const sale = await db.transaction((tx) =>
      createSale(tx, {
        customerId: customer.id,
        lines: [{ productId: wax.id, qty: 5, unitPriceFcfa: 20_000 }],
        notes: null,
        paidFcfa: 0,
        paymentMethod: "cash",
        paymentType: "cash",
        saleDate: APRIL_15,
      })
    );
    const saleBefore = await getSale(db, sale.id);
    const costBefore = saleBefore.items[0]?.costFcfa;

    const reception = await receptionInput(order.id, {
      fees: [
        {
          allocationMethod: "proportional",
          amount: 900_000,
          currency: "fcfa",
          label: "Douane",
        },
      ],
    });
    await db.transaction((tx) =>
      correctPurchaseOrder(tx, {
        ...reception,
        reason: "frais reels",
        receivedAt: APRIL_15,
      })
    );

    const saleAfter = await getSale(db, sale.id);
    const costAfter = saleAfter.items[0]?.costFcfa;
    expect(costAfter).toBe(costBefore);
  });

  it("refuse de corriger une commande qui n'est pas encore reçue", async () => {
    const { input } = await orderInput();
    const order = await create(input);
    const reception = await receptionInput(order.id);
    await expect(
      db.transaction((tx) =>
        correctPurchaseOrder(tx, {
          ...reception,
          reason: "trop tot",
          receivedAt: APRIL_15,
        })
      )
    ).rejects.toThrow("déjà réceptionnée");
  });
});

describe("stock après mouvement", () => {
  it("décompte le stock du produit au fil des mouvements", async () => {
    const { input } = await orderInput();
    const order = await create(input);
    await receive(order.id);
    const product = await createProduct(db, {
      alertThreshold: 0,
      category: null,
      name: "Grillage galva",
      notes: null,
      reference: null,
      referencePriceRmb: null,
      suggestedSalePriceFcfa: 5000,
      unit: "rouleau",
    });
    const lot = await db.transaction((tx) =>
      createLot(tx, {
        productId: product.id,
        qty: 10,
        receivedAt: MARCH_1,
        source: "initial",
        unitCostFcfa: 1000,
      })
    );

    const { items } = await listMovements(db, {
      page: 1,
      pageSize: 25,
      productId: product.id,
    });
    expect(items).toHaveLength(1);
    expect(items[0]?.stockAfter).toBe(10);

    // Une sortie plus tardive : le stock de chaque ligne reste relatif à l'historique complet.
    await db.transaction((tx) =>
      consumeFifo(tx, {
        occurredAt: APRIL_15,
        productId: product.id,
        qty: 4,
        reason: "Test",
        referenceType: "manual",
      })
    );
    const after = await listMovements(db, {
      page: 1,
      pageSize: 25,
      productId: product.id,
    });
    // Le plus récent d'abord : sortie (6 restants), puis entrée (10).
    expect(after.items.map((item) => item.stockAfter)).toEqual([6, 10]);
    expect(lot.id).toBeDefined();
  });
});

describe("listPurchaseOrders", () => {
  it("filtre par statut et recherche par référence ou fournisseur", async () => {
    const supplier = await createSupplier(db, {
      contact: null,
      country: "Chine",
      name: "Guangzhou Textile",
      notes: null,
      phone: null,
    });
    const { input } = await orderInput({ supplierId: supplier.id });
    const draft = await create(input);
    const ordered = await create({ ...input, supplierId: null });
    await setPurchaseStatus(db, ordered.id, "ordered");

    const byStatus = await listPurchaseOrders(db, { status: "ordered" });
    expect(byStatus.map((order) => order.id)).toEqual([ordered.id]);

    const bySupplier = await listPurchaseOrders(db, { search: "guangzhou" });
    expect(bySupplier.map((order) => order.id)).toEqual([draft.id]);
    expect(bySupplier[0]?.supplierName).toBe("Guangzhou Textile");
    expect(bySupplier[0]?.totalFcfa).toBe(1_147_500);
    expect(bySupplier[0]?.itemCount).toBe(2);
  });
});

describe("suppliers", () => {
  it("empêche de supprimer un fournisseur qui a des commandes", async () => {
    const supplier = await createSupplier(db, {
      contact: null,
      country: "Chine",
      name: "Yiwu Market",
      notes: null,
      phone: null,
    });
    const { input } = await orderInput({ supplierId: supplier.id });
    const order = await create(input);
    await expect(removeSupplier(db, supplier.id)).rejects.toThrow(
      "a des commandes"
    );

    await removePurchaseOrder(db, order.id);
    await expect(removeSupplier(db, supplier.id)).resolves.toEqual({
      id: supplier.id,
    });
  });
});

describe("commande à la tonne", () => {
  // Bon Yiwu : fil galva 800 cartons = 8 T à 4 450 RMB/T ; pointes 80 cartons = 2 T à 5 100 RMB/T.
  const tonnageInput = async (): Promise<PurchaseOrderInput> => {
    const { input, wax, bazin } = await orderInput();
    return {
      ...input,
      allocationMethod: "weight",
      freightCbm: 10,
      freightRatePerCbmFcfa: 100_000,
      items: [
        {
          pricingBasis: "weight",
          productId: wax.id,
          qty: 800,
          trips: 1,
          unitPrice: 4450,
          weightTons: 8,
        },
        {
          pricingBasis: "weight",
          productId: bazin.id,
          qty: 80,
          trips: 1,
          unitPrice: 5100,
          weightTons: 2,
        },
      ],
      localTransportFcfa: 0,
    };
  };

  it("enregistre le poids et réceptionne en cartons au coût de revient par carton", async () => {
    const order = await create(await tonnageInput());
    const detail = await getPurchaseOrder(db, order.id);
    expect(detail.costs.goodsAmount).toBe(45_800);
    expect(detail.costs.totalWeightTons).toBe(10);
    // Galva : 35 600 RMB = 2 956 778 FCFA + 800 000 FCFA de frais (8/10 de 1 000 000).
    expect(detail.items[0]).toMatchObject({
      pricingBasis: "weight",
      transportShareFcfa: 800_000,
      unitCostFcfa: 4696,
      weightTons: 8,
    });

    await receive(order.id);
    const lots = await db.select().from(stockLots).orderBy(asc(stockLots.id));
    expect(lots.map((lot) => [lot.qtyInitial, lot.unitCostFcfa])).toEqual([
      [800, 4696],
      [80, 13_090],
    ]);
  });

  it("exige le poids d'une ligne à la tonne ou d'une répartition au poids", async () => {
    const input = await tonnageInput();
    const [first, second] = input.items;
    if (!first || !second) {
      throw new Error("Jeu de données incomplet");
    }
    const missingWeight = purchaseOrderInputSchema.safeParse({
      ...input,
      items: [{ ...first, weightTons: null }, second],
    });
    expect(missingWeight.error?.issues[0]?.path).toEqual([
      "items",
      0,
      "weightTons",
    ]);
    expect(missingWeight.error?.issues[0]?.message).toBe(
      "Indiquez le poids pour un prix à la tonne"
    );

    const unitLineWithoutWeight = purchaseOrderInputSchema.safeParse({
      ...input,
      items: [first, { ...second, pricingBasis: "unit", weightTons: null }],
    });
    expect(unitLineWithoutWeight.error?.issues[0]?.message).toBe(
      "Poids requis pour répartir les frais au poids"
    );

    const unitOrder = purchaseOrderInputSchema.safeParse({
      ...input,
      allocationMethod: "equal",
      items: [first, { ...second, pricingBasis: "unit", weightTons: null }],
    });
    expect(unitOrder.success).toBe(true);
  });
});

describe("réception avec frais réels", () => {
  // Wax : 100 × 72 RMB (598 000 FCFA), 3 T ; Bazin : 50 × 36 RMB (149 500 FCFA), 1 T.
  const weightedOrder = async () => {
    const { input } = await orderInput();
    const [wax, bazin] = input.items;
    if (!wax || !bazin) {
      throw new Error("Jeu de données incomplet");
    }
    return create({
      ...input,
      items: [
        { ...wax, weightTons: 3 },
        { ...bazin, weightTons: 1 },
      ],
    });
  };

  const actualFees: PurchaseFeeInput[] = [
    {
      allocationMethod: "weight",
      amount: 1000,
      currency: "usd",
      label: "Fret maritime",
    },
    {
      allocationMethod: "value",
      amount: 200_000,
      currency: "fcfa",
      label: "Douane",
    },
  ];

  it("enregistre la saisie sans toucher au stock", async () => {
    const order = await weightedOrder();
    const input = await receptionInput(order.id, { fees: actualFees });
    await db.transaction((tx) =>
      saveReception(tx, {
        ...input,
        arrivedAt: APRIL_15,
        billOfLading: "MEDU1234567",
        containerNumber: "MSCU7654321",
        forwarder: "Bolloré Transit",
      })
    );

    const detail = await getPurchaseOrder(db, order.id);
    expect(detail.status).toBe("draft");
    expect(detail).toMatchObject({
      billOfLading: "MEDU1234567",
      containerNumber: "MSCU7654321",
      forwarder: "Bolloré Transit",
    });
    // 1 000 $ × 598 = 598 000 FCFA.
    expect(detail.fees.map((fee) => [fee.label, fee.amountFcfa])).toEqual([
      ["Fret maritime", 598_000],
      ["Douane", 200_000],
    ]);
    expect(await db.select().from(stockLots)).toHaveLength(0);
  });

  it("calcule le coût de revient réel et met en stock les quantités reçues", async () => {
    const order = await weightedOrder();
    // 98 rouleaux de wax reçus sur 100 ; Bazin non livré.
    await receive(order.id, {
      fees: actualFees,
      qtyReceived: (qty, index) => (index === 0 ? 98 : 0),
    });

    const expected = computeLandedCostsFromFees({
      currency: "rmb",
      fees: [
        { allocationMethod: "weight", amountFcfa: 598_000 },
        { allocationMethod: "value", amountFcfa: 200_000 },
      ],
      items: [
        { qty: 100, receivedQty: 98, trips: 3, unitPrice: 72, weightTons: 3 },
        { qty: 50, receivedQty: 0, trips: 1, unitPrice: 36, weightTons: 1 },
      ],
      rates: { fcfaPerUsd: 598, rmbPerUsd: 7.2 },
    });
    const lots = await db.select().from(stockLots);
    expect(lots.map((lot) => [lot.qtyInitial, lot.unitCostFcfa])).toEqual([
      [98, expected.lines[0]?.unitCostFcfa],
    ]);

    const detail = await getPurchaseOrder(db, order.id);
    expect(detail.status).toBe("received");
    expect(detail.costs.totalFcfa).toBe(747_500 + 798_000);
    expect(detail.estimate.totalFcfa).toBe(1_147_500);
    expect(detail.items.map((item) => item.unitCostFcfa)).toEqual(
      expected.lines.map((line) => line.unitCostFcfa)
    );
    const [listed] = await listPurchaseOrders(db, {});
    expect(listed?.totalFcfa).toBe(747_500 + 798_000);
  });

  it("refuse une réception sans aucune quantité reçue", async () => {
    const order = await weightedOrder();
    await expect(receive(order.id, { qtyReceived: () => 0 })).rejects.toThrow(
      "Aucune quantité reçue"
    );
    const detail = await getPurchaseOrder(db, order.id);
    expect(detail.status).toBe("draft");
  });

  it("exige le poids de chaque ligne pour un frais réparti au poids", async () => {
    const { input } = await orderInput();
    const order = await create(input);
    await expect(receive(order.id, { fees: actualFees })).rejects.toThrow(
      "Répartition au poids"
    );
  });

  it("refuse une saisie dont les lignes ne correspondent plus à la commande", async () => {
    const order = await weightedOrder();
    const input = await receptionInput(order.id);
    await expect(
      db.transaction((tx) =>
        saveReception(tx, { ...input, items: input.items.slice(0, 1) })
      )
    ).rejects.toThrow("rechargez la page");
  });
});

describe("numérotation", () => {
  it("ne réutilise jamais le numéro d'une commande supprimée", async () => {
    const { input } = await orderInput();
    const first = await create(input);
    await removePurchaseOrder(db, first.id);
    const second = await create(input);
    expect(first.reference).toBe("CF-2026-0001");
    expect(second.reference).toBe("CF-2026-0002");
  });
});

describe("paiements fournisseur en plusieurs tranches", () => {
  // Marchandise : 7 200 + 1 800 = 9 000 RMB (747 500 FCFA aux taux de la commande).
  const pay = (
    orderId: string,
    amountFcfa: number,
    fcfaRate: number | null = null
  ) =>
    createSupplierPayment(db, {
      amountFcfa,
      fcfaRate,
      notes: null,
      orderId,
      paymentDate: MARCH_1,
    });

  it("compte chaque versement à son taux et le reste au taux de la commande", async () => {
    const { input } = await orderInput();
    const order = await create(input);
    // 380 000 FCFA à 80 FCFA/RMB = 4 750 RMB ; reste 4 250 RMB × 83,06 = 352 986 FCFA.
    await pay(order.id, 380_000, 80);

    const detail = await getPurchaseOrder(db, order.id);
    expect(detail.payment.paidFcfa).toBe(380_000);
    expect(detail.payment.paidAmount).toBeCloseTo(4750, 6);
    expect(detail.payment.remainingAmount).toBeCloseTo(4250, 6);
    expect(detail.payment.remainingFcfa).toBe(352_986);
    expect(detail.payment.isPaid).toBe(false);
    expect(detail.payment.exchangeDifferenceFcfa).toBeNull();
    expect(detail.costs.goodsFcfa).toBe(732_986);
    expect(detail.costs.totalFcfa).toBe(1_132_986);
    // L'estimation de la commande reste aux taux de la commande.
    expect(detail.estimate.totalFcfa).toBe(1_147_500);

    const [row] = await listPurchaseOrders(db, {});
    expect(row?.payment.paidFcfa).toBe(380_000);
    expect(row?.payment.remainingAmount).toBeCloseTo(4250, 6);
  });

  it("fige le coût dans les lots à la réception, puis suit l'écart de change", async () => {
    const { input } = await orderInput();
    const order = await create(input);
    await pay(order.id, 380_000, 80);
    await receive(order.id);

    // 732 986 FCFA de marchandise répartis 4:1, plus 300 000 / 100 000 de frais.
    const lotCosts = async () =>
      (await db.select().from(stockLots).orderBy(asc(stockLots.id))).map(
        (lot) => lot.unitCostFcfa
      );
    expect(await lotCosts()).toEqual([8864, 4932]);

    // Le solde (4 250 RMB) part plus tard à 90 FCFA/RMB : 382 500 FCFA au lieu de 352 986.
    await pay(order.id, 382_500, 90);
    const detail = await getPurchaseOrder(db, order.id);
    expect(detail.receivedGoodsFcfa).toBe(732_986);
    expect(detail.costs.goodsFcfa).toBe(732_986);
    expect(detail.payment.isPaid).toBe(true);
    expect(detail.payment.goodsFcfa).toBe(762_500);
    expect(detail.payment.exchangeDifferenceFcfa).toBe(29_514);
    expect(await lotCosts()).toEqual([8864, 4932]);
  });

  it("annule un versement avec un motif, sans le supprimer", async () => {
    const { input } = await orderInput();
    const order = await create(input);
    const payment = await pay(order.id, 100_000);
    await cancelSupplierPayment(db, {
      id: payment?.id ?? "",
      reason: "Doublon",
    });

    const detail = await getPurchaseOrder(db, order.id);
    expect(detail.payments).toHaveLength(1);
    expect(detail.payments[0]?.cancelReason).toBe("Doublon");
    expect(detail.payment.paidFcfa).toBe(0);
    expect(detail.payment.paymentCount).toBe(0);
    expect(detail.costs.goodsFcfa).toBe(747_500);
    await expect(
      cancelSupplierPayment(db, { id: payment?.id ?? "", reason: "Encore" })
    ).rejects.toThrow("déjà annulé");
  });

  it("donne le reste à payer par fournisseur sur les commandes engagées", async () => {
    const supplier = await createSupplier(db, {
      contact: null,
      country: "Chine",
      name: "Yizhou",
      notes: null,
      phone: null,
    });
    const { input } = await orderInput({ supplierId: supplier.id });
    const ordered = await create(input);
    await setPurchaseStatus(db, ordered.id, "ordered");
    await pay(ordered.id, 380_000, 80);
    // Un simple brouillon sans versement n'est pas une dette.
    await create({ ...input, items: input.items.slice(0, 1) });

    const [row] = await listSuppliers(db);
    expect(row?.paidFcfa).toBe(380_000);
    expect(row?.remainingFcfa).toBe(352_986);
    expect(row?.unpaidOrderCount).toBe(1);
  });

  it("suit une commande en dollars : prix et versements convertis directement en FCFA", async () => {
    // 100 × 10 $ + 50 × 5 $ = 1 250 $ = 747 500 FCFA, comme la commande en RMB aux mêmes taux.
    const { input, wax, bazin } = await orderInput();
    const order = await create({
      ...input,
      currency: "usd",
      items: [
        { productId: wax.id, qty: 100, trips: 3, unitPrice: 10 },
        { productId: bazin.id, qty: 50, trips: 1, unitPrice: 5 },
      ],
    });
    // 300 000 FCFA à 600 FCFA/$ = 500 $ ; reste 750 $ × 598 = 448 500 FCFA.
    await pay(order.id, 300_000, 600);

    const detail = await getPurchaseOrder(db, order.id);
    expect(detail.currency).toBe("usd");
    expect(detail.costs).toMatchObject({
      currency: "usd",
      goodsAmount: 1250,
      goodsUsd: 1250,
    });
    expect(detail.estimate.totalFcfa).toBe(1_147_500);
    expect(detail.payment.orderFcfaRate).toBe(598);
    expect(detail.payment.paidAmount).toBe(500);
    expect(detail.payment.remainingAmount).toBe(750);
    expect(detail.payment.remainingFcfa).toBe(448_500);
    expect(detail.costs.goodsFcfa).toBe(300_000 + 448_500);
  });

  it("refuse de changer la devise d'une commande qui a des versements", async () => {
    const { input } = await orderInput();
    const order = await create(input);
    await pay(order.id, 100_000);
    await expect(
      db.transaction((tx) =>
        updatePurchaseOrder(tx, order.id, { ...input, currency: "usd" })
      )
    ).rejects.toThrow("devise");
  });

  it("garde une commande qui a des versements et refuse d'en payer une annulée", async () => {
    const { input } = await orderInput();
    const order = await create(input);
    await pay(order.id, 100_000);
    await expect(removePurchaseOrder(db, order.id)).rejects.toThrow(
      "versements"
    );

    await setPurchaseStatus(db, order.id, "cancelled");
    await expect(pay(order.id, 100_000)).rejects.toThrow("annulée");
  });
});

describe("getSupplier", () => {
  it("résume les commandes, les produits achetés et le délai de livraison", async () => {
    const supplier = await createSupplier(db, {
      contact: null,
      country: "Chine",
      name: "Usine de Canton",
      notes: null,
      phone: null,
    });
    const { input } = await orderInput({ supplierId: supplier.id });
    const order = await create(input);
    await receive(order.id);

    const detail = await getSupplier(db, supplier.id, new Date(2026, 4, 1));
    expect(detail.stats.committedCount).toBe(1);
    // Du 1er mars au 15 avril.
    expect(detail.stats.averageLeadDays).toBe(45);
    expect(
      detail.products.map((product) => [
        product.productName,
        product.qty,
        product.lastUnitCostFcfa,
      ])
    ).toEqual([
      ["Wax", 100, 8980],
      ["Bazin", 50, 4990],
    ]);
    expect(detail.products[0]?.totalCostFcfa).toBe(898_000);
    expect(detail.monthly).toHaveLength(12);
    expect(
      detail.monthly.find((month) => month.month === "2026-03")?.orderCount
    ).toBe(1);
    expect(detail.orders.map((row) => row.id)).toEqual([order.id]);
  });
});

describe("pertes après réception", () => {
  /** Commande reçue (Wax : 100 à 8 980 FCFA), 20 Wax déjà vendus : 80 restent dans le lot. */
  const receivedWithSales = async () => {
    const { input, wax } = await orderInput();
    const order = await create(input);
    await receive(order.id);
    await db.transaction((tx) =>
      consumeFifo(tx, {
        occurredAt: APRIL_15,
        productId: wax.id,
        qty: 20,
        reason: "Vente",
        referenceType: "manual",
      })
    );
    const [lot] = await listLots(db, wax.id, true);
    if (!lot) {
      throw new Error("Lot de la commande introuvable");
    }
    return { lot, order, wax };
  };

  const lotRow = async (id: string) => {
    const [row] = await db.select().from(stockLots).where(eq(stockLots.id, id));
    return row;
  };

  it("reporte la perte sur le coût des unités restantes", async () => {
    const { lot, order } = await receivedWithSales();
    expect(lot.unitCostFcfa).toBe(8980);

    const result = await db.transaction((tx) =>
      declareLotLoss(tx, {
        chargeToCost: true,
        lotId: lot.id,
        occurredAt: APRIL_15,
        qty: 10,
        reason: "Rouleaux mouillés",
      })
    );

    // 80 × 8 980 = 718 400 FCFA, désormais portés par 70 rouleaux.
    expect(result.unitCostFcfa).toBe(Math.round((8980 * 80) / 70));
    expect(result.lossFcfa).toBe(89_800);
    const after = await lotRow(lot.id);
    expect(after?.qtyRemaining).toBe(70);
    expect(after?.unitCostFcfa).toBe(result.unitCostFcfa);

    const [movement] = await db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.referenceType, "loss"));
    expect(movement?.qty).toBe(-10);
    expect(movement?.type).toBe("adjustment");
    // Le mouvement vaut ce qui a été perdu, au coût d'avant la perte.
    expect(movement?.unitCostFcfa).toBe(8980);
    expect(movement?.reason).toContain("Rouleaux mouillés");

    const detail = await getPurchaseOrder(db, order.id);
    expect(detail.items[0]?.lossQty).toBe(10);
    expect(detail.items[0]?.lossFcfa).toBe(89_800);
    expect(detail.items[1]?.lossQty).toBe(0);
    expect(detail.losses).toHaveLength(1);
    expect(detail.losses[0]?.productName).toBe("Wax");
  });

  it("sort une perte sèche du stock sans toucher au coût", async () => {
    const { lot } = await receivedWithSales();
    const result = await db.transaction((tx) =>
      declareLotLoss(tx, {
        chargeToCost: false,
        lotId: lot.id,
        qty: 5,
        reason: "Vol constaté à l'inventaire",
      })
    );
    expect(result.chargedToCost).toBe(false);
    const after = await lotRow(lot.id);
    expect(after?.qtyRemaining).toBe(75);
    expect(after?.unitCostFcfa).toBe(8980);
  });

  it("refuse une perte plus grande que le reste du lot", async () => {
    const { lot } = await receivedWithSales();
    await expect(
      db.transaction((tx) =>
        declareLotLoss(tx, {
          chargeToCost: true,
          lotId: lot.id,
          qty: 81,
          reason: "Erreur",
        })
      )
    ).rejects.toThrow("Il ne reste que");
  });

  it("garde le surcoût d'une perte quand la réception est corrigée", async () => {
    const { lot, order } = await receivedWithSales();
    await db.transaction((tx) =>
      declareLotLoss(tx, {
        chargeToCost: true,
        lotId: lot.id,
        qty: 10,
        reason: "Casse",
      })
    );
    const charged = await lotRow(lot.id);
    const factor = (charged?.unitCostFcfa ?? 0) / 8980;

    const reception = await receptionInput(order.id, {
      fees: [
        {
          allocationMethod: "proportional",
          amount: 200_000,
          currency: "fcfa",
          label: "Douane",
        },
      ],
    });
    await db.transaction((tx) =>
      correctPurchaseOrder(tx, {
        ...reception,
        reason: "douane sous-estimee",
        receivedAt: APRIL_15,
      })
    );

    const detail = await getPurchaseOrder(db, order.id);
    const newLineCost = detail.items[0]?.unitCostFcfa ?? 0;
    expect(newLineCost).toBeLessThan(8980);
    const after = await lotRow(lot.id);
    expect(after?.unitCostFcfa).toBe(Math.round(newLineCost * factor));
    // La perte reste sortie du stock : 100 reçus − 20 vendus − 10 perdus.
    expect(after?.qtyRemaining).toBe(70);
  });
});

describe("commande au prix à la pièce", () => {
  // 20 cartons de 12 pièces à 3 RMB la pièce : 720 RMB de marchandise, 36 RMB par carton.
  const pieceInput = async (piecesPerUnit: number | null): Promise<PurchaseOrderInput> => {
    const { input, wax } = await orderInput();
    return {
      ...input,
      freightCbm: 0,
      items: [
        {
          piecesPerUnit,
          pricingBasis: "piece",
          productId: wax.id,
          qty: 20,
          trips: 1,
          unitPrice: 3,
        },
      ],
      localTransportFcfa: 0,
    };
  };

  it("multiplie le prix d'une pièce par les pièces par carton et le nombre de cartons", async () => {
    const order = await create(await pieceInput(12));
    const detail = await getPurchaseOrder(db, order.id);
    expect(detail.costs.goodsAmount).toBe(720);
    expect(detail.items[0]).toMatchObject({ piecesPerUnit: 12, pricingBasis: "piece" });
    // Sans frais, le coût d'un carton est celui de ses 12 pièces.
    expect(detail.items[0]?.unitCostFcfa).toBe(Math.round(detail.costs.goodsFcfa / 20));
  });

  it("exige le nombre de pièces par unité", async () => {
    const parsed = purchaseOrderInputSchema.safeParse(await pieceInput(null));
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.path).toEqual(["items", 0, "piecesPerUnit"]);
  });
});
