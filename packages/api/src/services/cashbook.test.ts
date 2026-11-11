import type { Database } from "@G-stock/db";
import { payments, sales } from "@G-stock/db/schema/sales";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { cashbookSchema } from "../schemas/sales";
import type { SaleInput } from "../schemas/sales";
import { useTestDatabase } from "../testing/database";
import { cashbook } from "./cashbook";
import { createCustomer } from "./customers";
import { createProduct } from "./products";
import { cancelPayment, cancelSale, createPayment, createSale, createSaleReturn } from "./sales";
import { createLot } from "./stock";

let db: Database;
const getDb = useTestDatabase();
beforeEach(() => {
  db = getDb();
});

// Lundi 2 mars 2026 : les semaines vont du lundi au dimanche.
const MONDAY = new Date(2026, 2, 2, 9);
const TUESDAY = new Date(2026, 2, 3, 10);
const NEXT_MONDAY = new Date(2026, 2, 9, 11);
const APRIL = new Date(2026, 3, 15, 12);
const NOW = new Date(2026, 3, 30, 18);

const setup = async () => {
  const wax = await createProduct(db, {
    alertThreshold: 0,
    category: null,
    name: "Wax",
    notes: null,
    reference: null,
    referencePriceRmb: null,
    suggestedSalePriceFcfa: 1500,
    unit: "rouleau",
  });
  await db.transaction((tx) =>
    createLot(tx, {
      productId: wax.id,
      qty: 100,
      receivedAt: new Date(2026, 0, 1),
      source: "initial",
      unitCostFcfa: 1000,
    }),
  );
  const awa = await createCustomer(db, {
    address: null,
    name: "Awa",
    notes: null,
    phone: null,
  });
  const moussa = await createCustomer(db, {
    address: null,
    name: "Moussa",
    notes: null,
    phone: null,
  });
  return { awa, moussa, wax };
};

type Setup = Awaited<ReturnType<typeof setup>>;

const sell = ({ wax }: Setup, input: Partial<SaleInput> & Pick<SaleInput, "customerId">, qty = 1) =>
  db.transaction((tx) =>
    createSale(tx, {
      lines: [{ productId: wax.id, qty, unitPriceFcfa: 10_000 }],
      notes: null,
      paidFcfa: 0,
      paymentMethod: "cash",
      paymentType: "cash",
      saleDate: MONDAY,
      ...input,
    }),
  );

const read = (input: Parameters<typeof cashbookSchema.parse>[0] = {}) =>
  cashbook(db, cashbookSchema.parse(input), NOW);

/** Recule la date d'annulation (l'annulation est enregistrée « maintenant »). */
const backdateCancellation = async (saleId: string, cancelledAt: Date) => {
  await db.update(sales).set({ cancelledAt }).where(eq(sales.id, saleId));
  await db.update(payments).set({ cancelledAt }).where(eq(payments.saleId, saleId));
};

describe("journal des encaissements", () => {
  it("cumule l'argent reçu jour après jour, ventes du jour et créances", async () => {
    const data = await setup();
    await sell(data, { customerId: data.awa.id }, 2);
    const credit = await sell(data, {
      customerId: data.moussa.id,
      paymentType: "credit",
      saleDate: MONDAY,
    });
    await createPayment(db, {
      amountFcfa: 4000,
      customerId: data.moussa.id,
      method: "mobile_money",
      notes: null,
      paymentDate: TUESDAY,
      saleId: credit.id,
    });

    const byDay = await read({
      groupBy: "day",
      sort: { desc: false, id: "date" },
    });
    expect(byDay.periods.map((period) => [period.start, period.netFcfa, period.cumulFcfa])).toEqual(
      [
        ["2026-03-02", 20_000, 20_000],
        ["2026-03-03", 4000, 24_000],
      ],
    );
    expect(byDay.periods[1]?.receivablesFcfa).toBe(4000);
    expect(byDay.summary).toMatchObject({
      byMethod: { bank: 0, cash: 20_000, mobile_money: 4000 },
      count: 2,
      netFcfa: 24_000,
      receivablesFcfa: 4000,
    });

    // Détail, du plus récent au plus ancien par défaut : le cumul reste chronologique.
    const entries = await read({ groupBy: "entry" });
    expect(
      entries.entries.map((entry) => [entry.amountFcfa, entry.cumulFcfa, entry.origin]),
    ).toEqual([
      [4000, 24_000, "receivable"],
      [20_000, 20_000, "sale"],
    ]);
  });

  it("rend l'argent le jour de l'annulation, sauf vente annulée le jour même", async () => {
    const data = await setup();
    const late = await sell(data, { customerId: data.awa.id });
    await db.transaction((tx) => cancelSale(tx, { id: late.id, reason: "Client parti" }));
    await backdateCancellation(late.id, NEXT_MONDAY);

    const sameDay = await sell(data, {
      customerId: data.moussa.id,
      saleDate: TUESDAY,
    });
    await db.transaction((tx) => cancelSale(tx, { id: sameDay.id, reason: "Erreur de saisie" }));
    await backdateCancellation(sameDay.id, new Date(2026, 2, 3, 17));

    const byDay = await read({
      groupBy: "day",
      sort: { desc: false, id: "date" },
    });
    expect(byDay.periods.map((period) => [period.start, period.netFcfa, period.cumulFcfa])).toEqual(
      [
        ["2026-03-02", 10_000, 10_000],
        ["2026-03-09", -10_000, 0],
      ],
    );
    expect(byDay.summary).toMatchObject({
      netFcfa: 0,
      receivedFcfa: 10_000,
      refundedFcfa: 10_000,
    });

    // Le paiement annulé le jour même n'apparaît qu'à la demande, barré, sans toucher au cumul.
    const hidden = await read({ groupBy: "entry" });
    expect(hidden.entries.map((entry) => entry.kind)).toEqual(["cancel_refund", "payment"]);
    const shown = await read({ groupBy: "entry", showCancelled: true });
    const cancelled = shown.entries.find((entry) => entry.cancelled);
    expect(cancelled).toMatchObject({
      amountFcfa: 10_000,
      cumulFcfa: 10_000,
      kind: "payment",
    });
  });

  it("ignore un paiement annulé et retire une reprise remboursée", async () => {
    const data = await setup();
    const sale = await sell(data, { customerId: data.awa.id }, 3);
    const extra = await createPayment(db, {
      amountFcfa: 5000,
      customerId: data.moussa.id,
      method: "cash",
      notes: null,
      paymentDate: TUESDAY,
      saleId: null,
    });
    await cancelPayment(db, { id: extra.id, reason: "Saisi deux fois" });
    const items = await db.query.saleItems.findMany();
    const item = items.find((row) => row.saleId === sale.id);
    await db.transaction((tx) =>
      createSaleReturn(tx, {
        items: [{ qty: 1, restocked: true, saleItemId: item?.id ?? "" }],
        reason: "Défaut",
        refundMethod: "cash",
        returnDate: NEXT_MONDAY,
        saleId: sale.id,
      }),
    );
    await db.transaction((tx) =>
      createSaleReturn(tx, {
        items: [{ qty: 1, restocked: true, saleItemId: item?.id ?? "" }],
        reason: "Avoir",
        refundMethod: "credit",
        returnDate: NEXT_MONDAY,
        saleId: sale.id,
      }),
    );

    const book = await read({
      groupBy: "entry",
      sort: { desc: false, id: "date" },
    });
    expect(book.entries.map((entry) => [entry.kind, entry.amountFcfa, entry.cumulFcfa])).toEqual([
      ["payment", 30_000, 30_000],
      ["return_refund", -10_000, 20_000],
    ]);
  });

  it("regroupe par semaine et par mois, filtre par moyen et compare à la période précédente", async () => {
    const data = await setup();
    await sell(data, { customerId: data.awa.id });
    await sell(data, { customerId: data.awa.id, saleDate: NEXT_MONDAY });
    await sell(data, {
      customerId: data.moussa.id,
      paymentMethod: "bank",
      saleDate: APRIL,
    });

    const weeks = await read({
      groupBy: "week",
      sort: { desc: false, id: "date" },
    });
    expect(weeks.periods.map((period) => [period.start, period.end, period.cumulFcfa])).toEqual([
      ["2026-03-02", "2026-03-08", 10_000],
      ["2026-03-09", "2026-03-15", 20_000],
      ["2026-04-13", "2026-04-19", 30_000],
    ]);

    const months = await read({ groupBy: "month", method: "cash" });
    expect(months.periods.map((period) => [period.start, period.netFcfa])).toEqual([
      ["2026-03-01", 20_000],
    ]);

    const april = await read({
      from: new Date(2026, 3, 1),
      groupBy: "day",
      to: new Date(2026, 3, 30, 23, 59, 59, 999),
    });
    expect(april.summary.netFcfa).toBe(10_000);
    expect(april.summary.previousNetFcfa).toBe(20_000);
    expect(april.series.all.at(-1)?.value).toBe(10_000);
    expect(april.series.byMethod.bank.at(-1)?.value).toBe(10_000);
  });
});
