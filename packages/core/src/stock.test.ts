import { describe, expect, it } from "vite-plus/test";

import { costAfterLoss, getStockStatus, planFifo, weightedAverageCost } from "./stock";

describe("getStockStatus", () => {
  it("signale une rupture à zéro", () => {
    expect(getStockStatus(0, 5)).toBe("out");
  });

  it("signale un stock bas au seuil ou en dessous", () => {
    expect(getStockStatus(5, 5)).toBe("low");
    expect(getStockStatus(2.5, 5)).toBe("low");
  });

  it("est ok au-dessus du seuil", () => {
    expect(getStockStatus(6, 5)).toBe("ok");
    expect(getStockStatus(1, 0)).toBe("ok");
  });
});

describe("weightedAverageCost", () => {
  it("pondère par les quantités restantes", () => {
    const lots = [
      { qtyRemaining: 10, unitCostFcfa: 1000 },
      { qtyRemaining: 30, unitCostFcfa: 2000 },
    ];
    expect(weightedAverageCost(lots)).toBe(1750);
  });

  it("vaut 0 sans stock", () => {
    expect(weightedAverageCost([])).toBe(0);
    expect(weightedAverageCost([{ qtyRemaining: 0, unitCostFcfa: 1000 }])).toBe(0);
  });
});

describe("planFifo", () => {
  const lots = [
    { id: "lot-1", qtyRemaining: 5, unitCostFcfa: 1000 },
    { id: "lot-2", qtyRemaining: 0, unitCostFcfa: 9999 },
    { id: "lot-3", qtyRemaining: 10, unitCostFcfa: 1200 },
  ];

  it("prélève sur les lots dans l'ordre et calcule le coût", () => {
    const plan = planFifo(lots, 8);
    expect(plan.allocations.map((a) => [a.lotId, a.qty, a.qtyLeft])).toEqual([
      ["lot-1", 5, 0],
      ["lot-3", 3, 7],
    ]);
    expect(plan.costFcfa).toBe(5 * 1000 + 3 * 1200);
    expect(plan.missingQty).toBe(0);
  });

  it("signale la quantité manquante", () => {
    expect(planFifo(lots, 20).missingQty).toBe(5);
  });
});

describe("costAfterLoss", () => {
  it("garde la valeur du lot en la répartissant sur les unités restantes", () => {
    // 50 restants à 6 000 = 300 000 ; 10 perdus : 40 à 7 500.
    expect(costAfterLoss(6000, 50, 10)).toBe(7500);
  });

  it("arrondit au franc", () => {
    expect(costAfterLoss(1000, 3, 1)).toBe(1500);
    expect(costAfterLoss(1000, 7, 1)).toBe(1167);
  });

  it("ne change rien quand tout le reste est perdu", () => {
    expect(costAfterLoss(6000, 10, 10)).toBe(6000);
  });
});
