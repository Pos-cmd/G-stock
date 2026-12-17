import { describe, expect, it } from "vite-plus/test";

import { DEFAULT_EXCHANGE_RATES } from "./currency";
import {
  commonPricing,
  computeSimulation,
  pricingRates,
  salePriceFor,
  sellableQtyOf,
} from "./simulation";
import type { SimulationInput } from "./simulation";

describe("prix de vente", () => {
  it("applique un % sur le prix de revient", () => {
    expect(salePriceFor(10_000, { mode: "markup", value: 30 })).toBe(13_000);
  });

  it("applique un % du prix de vente", () => {
    // 10 000 / (1 − 0,30) = 14 285,7…
    expect(salePriceFor(10_000, { mode: "margin", value: 30 })).toBe(14_286);
  });

  it("garde le prix saisi", () => {
    expect(salePriceFor(10_000, { mode: "price", value: 12_500 })).toBe(12_500);
  });

  it("multiplie un prix par pièce par le contenu de l'unité", () => {
    expect(salePriceFor(10_000, { mode: "piece", value: 250 }, 100)).toBe(25_000);
    expect(salePriceFor(10_000, { mode: "piece", value: 250 }, null)).toBe(250);
  });

  it("retrouve le réglage commun, les prix saisis étant des exceptions", () => {
    const common = { mode: "markup", value: 40 } as const;
    expect(
      commonPricing([{ mode: "price", value: 500 }, common, { mode: "margin", value: 20 }, common]),
    ).toEqual(common);
    expect(commonPricing([{ mode: "price", value: 500 }])).toBeNull();
  });

  it("donne les deux taux pour comparer", () => {
    const rates = pricingRates(10_000, 13_000);
    expect(rates.unitMarginFcfa).toBe(3000);
    expect(rates.markupRate).toBeCloseTo(0.3);
    expect(rates.marginRate).toBeCloseTo(0.2308, 3);
  });
});

describe("computeSimulation", () => {
  // Galva : 8 T × 4 450 RMB = 2 956 778 FCFA ; Pointes : 2 T × 5 100 RMB = 847 167 FCFA.
  const input: SimulationInput = {
    currency: "rmb",
    fees: [
      {
        allocationMethod: "value",
        amount: 500_000,
        currency: "fcfa",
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
        qty: 80,
        trips: 1,
        unit: "carton",
        unitPrice: 5100,
        weightTons: 2,
      },
    ],
    rates: DEFAULT_EXCHANGE_RATES,
  };

  it("calcule le prix de revient avec le fret et les frais libres", () => {
    const result = computeSimulation(input);
    expect(result.freightFcfa).toBe(1_000_000);
    expect(result.feesFcfa).toBe(1_500_000);
    expect(result.totalCostFcfa).toBe(2_956_778 + 847_167 + 1_500_000);
    expect(result.fees).toEqual([
      { allocationMethod: "value", amountFcfa: 500_000, label: "Douane" },
    ]);
  });

  it("fixe le prix de vente de chaque ligne et calcule la marge", () => {
    const result = computeSimulation(input);
    const [galva, pointes] = result.lines;
    expect(galva?.salePriceFcfa).toBe(Math.round((galva?.unitCostFcfa ?? 0) * 1.25));
    expect(pointes?.salePriceFcfa).toBe(16_000);
    expect(pointes?.revenueFcfa).toBe(1_280_000);
    expect(result.revenueFcfa).toBe((galva?.revenueFcfa ?? 0) + 1_280_000);
    expect(result.marginFcfa).toBe(result.revenueFcfa - result.totalCostFcfa);
  });

  it("sans perte prévue, toute la quantité se vend", () => {
    const result = computeSimulation(input);
    expect(result.lossFcfa).toBe(0);
    expect(result.lines[1]?.sellableQty).toBe(80);
  });

  it("répartit le coût d'une perte prévue sur la quantité qui reste à vendre", () => {
    const withLoss: SimulationInput = {
      ...input,
      lines: input.lines.map((line, index) => (index === 1 ? { ...line, lossPercent: 10 } : line)),
    };
    const before = computeSimulation(input);
    const after = computeSimulation(withLoss);
    const pointes = after.lines[1];
    // Le prix de revient total ne change pas : la perte renchérit chaque unité restante.
    expect(after.totalCostFcfa).toBe(before.totalCostFcfa);
    expect(pointes?.sellableQty).toBe(72);
    expect(pointes?.lostQty).toBe(8);
    expect(pointes?.unitCostFcfa).toBe(Math.round((pointes?.totalFcfa ?? 0) / 72));
    expect(pointes?.lossFcfa).toBe(Math.round(((pointes?.totalFcfa ?? 0) * 8) / 80));
    expect(after.lossFcfa).toBe(pointes?.lossFcfa);
    // Seules les 72 unités restantes font du chiffre d'affaires, au prix saisi.
    expect(pointes?.revenueFcfa).toBe(72 * 16_000);
    expect(after.marginFcfa).toBe(after.revenueFcfa - after.totalCostFcfa);
  });

  it("convertit un devis en dollars sans passer par le RMB", () => {
    const result = computeSimulation({ ...input, currency: "usd" });
    // 8 T × 4 450 $ = 35 600 $ et 2 T × 5 100 $ = 10 200 $, à 598 FCFA.
    expect(result.goodsAmount).toBe(45_800);
    expect(result.goodsFcfa).toBe(45_800 * 598);
    expect(result.goodsUsd).toBe(45_800);
  });

  it("applique le taux direct RMB → FCFA quand il est donné", () => {
    const result = computeSimulation({
      ...input,
      fees: [{ allocationMethod: "value", amount: 100, currency: "rmb", label: "Contrôle" }],
      rates: { ...DEFAULT_EXCHANGE_RATES, fcfaPerRmb: 85 },
    });
    expect(result.goodsFcfa).toBe(45_800 * 85);
    expect(result.fees[0]?.amountFcfa).toBe(8500);
    // Le dollar n'intervient pas : pas d'équivalent affiché.
    expect(result.goodsUsd).toBeNull();
  });

  it("plafonne la perte prévue", () => {
    expect(sellableQtyOf({ lossPercent: 150, qty: 100 })).toBe(10);
    expect(sellableQtyOf({ lossPercent: -5, qty: 100 })).toBe(100);
    expect(sellableQtyOf({ lossPercent: 2.5, qty: 40 })).toBe(39);
  });
});
