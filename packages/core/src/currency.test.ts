import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_EXCHANGE_RATES,
  convertPurchaseAmount,
  fcfaPerUnit,
  purchaseAmountToFcfa,
  purchaseAmountToUsd,
  rmbToFcfa,
  rmbToUsd,
  usdToFcfa,
} from "./currency";

describe("conversions de devises", () => {
  it("convertit RMB → USD avec ÷ 7,2", () => {
    expect(rmbToUsd(72, DEFAULT_EXCHANGE_RATES)).toBeCloseTo(10);
  });

  it("convertit USD → FCFA avec × 598", () => {
    expect(usdToFcfa(10, DEFAULT_EXCHANGE_RATES)).toBe(5980);
  });

  it("convertit RMB → FCFA et arrondit au FCFA", () => {
    // 100 / 7,2 × 598 = 8305,55…
    expect(rmbToFcfa(100, DEFAULT_EXCHANGE_RATES)).toBe(8306);
  });

  it("utilise les taux configurés", () => {
    expect(rmbToFcfa(70, { fcfaPerUsd: 600, rmbPerUsd: 7 })).toBe(6000);
  });

  it("convertit au taux direct sans passer par le dollar", () => {
    const rates = { ...DEFAULT_EXCHANGE_RATES, fcfaPerRmb: 84.5 };
    expect(rmbToFcfa(100, rates)).toBe(8450);
    expect(fcfaPerUnit("rmb", rates)).toBe(84.5);
    // Un montant en dollars garde son propre taux.
    expect(purchaseAmountToFcfa(10, "usd", rates)).toBe(5980);
  });

  it("convertit d'une devise d'achat à l'autre", () => {
    expect(convertPurchaseAmount(10, "usd", "rmb", DEFAULT_EXCHANGE_RATES)).toBeCloseTo(72);
    expect(convertPurchaseAmount(72, "rmb", "usd", DEFAULT_EXCHANGE_RATES)).toBeCloseTo(10);
    expect(convertPurchaseAmount(12.5, "rmb", "rmb", DEFAULT_EXCHANGE_RATES)).toBe(12.5);
    // Taux direct : 10 $ × 598 = 5 980 FCFA, soit 74,75 RMB à 80 FCFA.
    const rates = { ...DEFAULT_EXCHANGE_RATES, fcfaPerRmb: 80 };
    expect(convertPurchaseAmount(10, "usd", "rmb", rates)).toBeCloseTo(74.75);
  });

  it("refuse un taux nul", () => {
    expect(() => rmbToFcfa(10, { ...DEFAULT_EXCHANGE_RATES, fcfaPerRmb: 0 })).toThrow();
    expect(() => rmbToFcfa(10, { fcfaPerUsd: 598, rmbPerUsd: 0 })).toThrow();
  });
});

describe("devise d'achat", () => {
  it("convertit un prix en dollars directement en FCFA", () => {
    expect(purchaseAmountToFcfa(10.5, "usd", DEFAULT_EXCHANGE_RATES)).toBe(6279);
    expect(purchaseAmountToUsd(10.5, "usd", DEFAULT_EXCHANGE_RATES)).toBe(10.5);
  });

  it("passe par l'USD pour un prix en RMB", () => {
    expect(purchaseAmountToFcfa(100, "rmb", DEFAULT_EXCHANGE_RATES)).toBe(8306);
    expect(purchaseAmountToUsd(72, "rmb", DEFAULT_EXCHANGE_RATES)).toBeCloseTo(10);
  });

  it("donne le taux FCFA pour 1 unité de la devise", () => {
    expect(fcfaPerUnit("usd", DEFAULT_EXCHANGE_RATES)).toBe(598);
    expect(fcfaPerUnit("rmb", DEFAULT_EXCHANGE_RATES)).toBeCloseTo(598 / 7.2, 10);
  });
});
