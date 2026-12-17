import { roundFcfa } from "./currency";
import type { ExchangeRates } from "./currency";
import type { AllocationMethod, FeeCurrency, PurchaseCurrency, SalePricingMode } from "./enums";
import { computeFeesFcfa, computeLandedCostsFromFees, feeToFcfa, lineLoss } from "./purchasing";
import type { LandedCostItem, LandedCostLine } from "./purchasing";
import { lineAmountFcfa } from "./sales";
import { roundQty } from "./stock";

/**
 * Prix de vente d'une ligne : % ajouté au coût, % du prix de vente, prix saisi par unité, ou prix
 * saisi par pièce (multiplié par le nombre de pièces de l'unité).
 */
export interface SalePricing {
  mode: SalePricingMode;
  value: number;
}

/** Plafond d'une perte prévue : 100 % voudrait dire qu'il ne reste rien à vendre. */
export const MAX_LOSS_PERCENT = 90;

/** Plafond d'un taux de marge sur prix de vente (100 % voudrait dire un prix infini). */
export const MAX_MARGIN_RATE_PERCENT = 99;

export const salePriceFor = (
  unitCostFcfa: number,
  pricing: SalePricing,
  piecesPerUnit?: number | null,
): number => {
  if (pricing.mode === "piece") {
    return roundFcfa(Math.max(pricing.value, 0) * (piecesPerUnit || 1));
  }
  if (pricing.mode === "price") {
    return roundFcfa(Math.max(pricing.value, 0));
  }
  if (pricing.mode === "markup") {
    return roundFcfa(unitCostFcfa * (1 + pricing.value / 100));
  }
  const rate = Math.min(pricing.value, MAX_MARGIN_RATE_PERCENT) / 100;
  return roundFcfa(unitCostFcfa / (1 - rate));
};

/** Deux réglages de prix identiques. */
export const isSamePricing = (a: SalePricing, b: SalePricing): boolean =>
  a.mode === b.mode && a.value === b.value;

/**
 * Réglage commun d'une simulation : le taux le plus employé par ses lignes, les autres étant des
 * exceptions. Un prix saisi est propre à son article, il ne compte pas.
 */
export const commonPricing = (pricings: readonly SalePricing[]): SalePricing | null => {
  const groups = Map.groupBy(
    pricings.filter((pricing) => pricing.mode === "markup" || pricing.mode === "margin"),
    (pricing) => `${pricing.mode} ${pricing.value}`,
  );
  const [largest] = [...groups.values()].toSorted((a, b) => b.length - a.length);
  return largest?.[0] ? { mode: largest[0].mode, value: largest[0].value } : null;
};

export interface PricingRates {
  unitMarginFcfa: number;
  /** Marge rapportée au coût (« coefficient »), en fraction : 0,3 = 30 %. */
  markupRate: number | null;
  /** Marge rapportée au prix de vente, en fraction. */
  marginRate: number | null;
}

export const pricingRates = (unitCostFcfa: number, salePriceFcfa: number): PricingRates => {
  const unitMarginFcfa = salePriceFcfa - unitCostFcfa;
  return {
    marginRate: salePriceFcfa > 0 ? unitMarginFcfa / salePriceFcfa : null,
    markupRate: unitCostFcfa > 0 ? unitMarginFcfa / unitCostFcfa : null,
    unitMarginFcfa,
  };
};

/** Ligne achetée : `unitPrice` est dans la devise de la simulation. */
export interface SimulationLineInput extends LandedCostItem {
  label: string;
  unit: string;
  productId?: string | null;
  /** Code de l'article chez le fournisseur (devis, étiquette). */
  supplierCode?: string | null;
  /** Catégorie du produit à créer ; celle d'un produit du catalogue reste la sienne. */
  category?: string | null;
  pricing: SalePricing;
  /**
   * Perte prévue en % de la quantité achetée (casse, manquants, coupe) : le coût de la ligne se
   * répartit sur ce qui reste à vendre, et seul ce reste fait du chiffre d'affaires.
   */
  lossPercent?: number | null;
}

export interface SimulationFeeInput {
  label: string;
  amount: number;
  currency: FeeCurrency;
  allocationMethod: AllocationMethod;
}

export interface SimulationInput {
  /** Devise des prix fournisseur. */
  currency: PurchaseCurrency;
  rates: ExchangeRates;
  freightCbm: number;
  freightRatePerCbmFcfa: number;
  freightAllocation: AllocationMethod;
  fees: readonly SimulationFeeInput[];
  lines: readonly SimulationLineInput[];
}

export interface SimulationLineResult extends LandedCostLine, PricingRates {
  /** Quantité qui reste à vendre après la perte prévue. */
  sellableQty: number;
  lostQty: number;
  /** Valeur de la perte, déjà comprise dans le coût unitaire. */
  lossFcfa: number;
  salePriceFcfa: number;
  revenueFcfa: number;
  marginFcfa: number;
}

export interface SimulationResult {
  lines: SimulationLineResult[];
  fees: {
    label: string;
    amountFcfa: number;
    allocationMethod: AllocationMethod;
  }[];
  freightFcfa: number;
  currency: PurchaseCurrency;
  /** Valeur de la marchandise dans la devise de la simulation. */
  goodsAmount: number;
  goodsUsd: number | null;
  goodsFcfa: number;
  feesFcfa: number;
  totalCostFcfa: number;
  totalWeightTons: number;
  /** Valeur des pertes prévues, déjà comprise dans le prix de revient. */
  lossFcfa: number;
  revenueFcfa: number;
  marginFcfa: number;
  markupRate: number | null;
  marginRate: number | null;
}

/** Quantité qui reste à vendre une fois la perte prévue retirée. */
export const sellableQtyOf = (line: { qty: number; lossPercent?: number | null }): number => {
  const percent = Math.min(Math.max(line.lossPercent ?? 0, 0), MAX_LOSS_PERCENT);
  return roundQty(line.qty * (1 - percent / 100));
};

/**
 * Calculatrice commerciale : prix de revient de chaque ligne (marchandise + fret CBM + frais
 * libres, chacun réparti selon sa méthode, puis réparti sur la quantité vendable après la perte
 * prévue), puis prix de vente et marges.
 */
export const computeSimulation = (input: SimulationInput): SimulationResult => {
  const { freightFcfa } = computeFeesFcfa({
    freightCbm: input.freightCbm,
    freightRatePerCbmFcfa: input.freightRatePerCbmFcfa,
    localTransportFcfa: 0,
    otherFeesFcfa: 0,
  });
  const fees = input.fees.map((fee) => ({
    allocationMethod: fee.allocationMethod,
    amountFcfa: feeToFcfa(fee.amount, fee.currency, input.rates),
    label: fee.label,
  }));
  const costs = computeLandedCostsFromFees({
    currency: input.currency,
    fees: [{ allocationMethod: input.freightAllocation, amountFcfa: freightFcfa }, ...fees],
    items: input.lines.map((line) => ({
      ...line,
      receivedQty: sellableQtyOf(line),
    })),
    rates: input.rates,
  });

  const lines = costs.lines.map((line, index): SimulationLineResult => {
    const item = input.lines[index];
    const salePriceFcfa = item
      ? salePriceFor(line.unitCostFcfa, item.pricing, item.piecesPerUnit)
      : 0;
    const sellableQty = item ? sellableQtyOf(item) : 0;
    const revenueFcfa = lineAmountFcfa(sellableQty, salePriceFcfa);
    return {
      ...line,
      ...pricingRates(line.unitCostFcfa, salePriceFcfa),
      ...lineLoss(item?.qty ?? 0, sellableQty, line.totalFcfa),
      sellableQty,
      marginFcfa: revenueFcfa - line.totalFcfa,
      revenueFcfa,
      salePriceFcfa,
    };
  });

  const revenueFcfa = lines.reduce((sum, line) => sum + line.revenueFcfa, 0);
  const marginFcfa = revenueFcfa - costs.totalFcfa;
  return {
    currency: input.currency,
    fees,
    feesFcfa: costs.feesFcfa,
    freightFcfa,
    goodsAmount: costs.goodsAmount,
    goodsFcfa: costs.goodsFcfa,
    goodsUsd: costs.goodsUsd,
    lines,
    lossFcfa: lines.reduce((sum, line) => sum + line.lossFcfa, 0),
    marginFcfa,
    marginRate: revenueFcfa > 0 ? marginFcfa / revenueFcfa : null,
    markupRate: costs.totalFcfa > 0 ? marginFcfa / costs.totalFcfa : null,
    revenueFcfa,
    totalCostFcfa: costs.totalFcfa,
    totalWeightTons: costs.totalWeightTons,
  };
};
