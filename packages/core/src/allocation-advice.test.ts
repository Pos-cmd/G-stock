import { describe, expect, it } from "vite-plus/test";

import { adviseAllocation, adviseOrderAllocation } from "./allocation-advice";
import type { AdviceLine } from "./allocation-advice";

const line = (values: Partial<AdviceLine> = {}): AdviceLine => ({
  piecesPerUnit: 100,
  pricingBasis: "piece",
  qty: 2,
  trips: 1,
  unit: "carton",
  unitPrice: 13.5,
  ...values,
});

describe("adviseAllocation", () => {
  it("propose les quantités pour le fret et la valeur pour la douane quand tout est en cartons", () => {
    const advice = adviseAllocation([line(), line({ unitPrice: 1.6 })], "rmb");
    expect(advice?.freight.method).toBe("quantity");
    expect(advice?.fees.method).toBe("value");
    expect(advice?.fees.reason).toContain("parts égales");
  });

  it("propose le poids quand la marchandise s'achète à la tonne", () => {
    const weighed = line({ pricingBasis: "weight", unit: "rouleau", weightTons: 4 });
    expect(adviseAllocation([weighed, weighed], "rmb")?.freight.method).toBe("weight");
  });

  it("propose la valeur quand les unités diffèrent et que les poids manquent", () => {
    expect(adviseAllocation([line(), line({ unit: "kg" })], "rmb")?.freight.method).toBe("value");
  });

  it("respecte les voyages déjà saisis", () => {
    expect(adviseAllocation([line(), line({ trips: 3 })], "rmb")?.freight.method).toBe(
      "proportional",
    );
  });

  it("ne propose rien avant deux articles chiffrés", () => {
    expect(adviseAllocation([line(), line({ unitPrice: 0 })], "rmb")).toBeNull();
  });
});

describe("adviseOrderAllocation", () => {
  it("suit le frais le plus lourd de la commande", () => {
    const lines = [line(), line()];
    const advise = (freightFcfa: number, feesFcfa: number) =>
      adviseOrderAllocation(lines, "rmb", { feesFcfa, freightFcfa })?.method;
    expect(advise(600_000, 900_000)).toBe("quantity");
    expect(advise(100_000, 900_000)).toBe("value");
  });
});
