import type { AllocationMethod, PurchaseCurrency } from "./enums";
import { formatCurrency } from "./format";
import { lineGoodsAmount } from "./purchasing";
import type { LandedCostItem } from "./purchasing";

/**
 * Propose comment répartir les frais entre les articles, d'après ce qu'on sait d'eux : unité,
 * poids, voyages, prix. C'est une proposition expliquée ; l'utilisateur garde la main.
 */

export interface AdviceLine extends LandedCostItem {
  unit: string;
}

export interface MethodAdvice {
  method: AllocationMethod;
  /** Pourquoi cette méthode, en une phrase. */
  reason: string;
}

export interface AllocationAdvice {
  /** Fret maritime : il se paie à la place occupée dans le conteneur. */
  freight: MethodAdvice;
  /** Douane, transit et autres frais. */
  fees: MethodAdvice;
}

/** Unités d'emballage : d'une ligne à l'autre, elles prennent une place comparable. */
const PACKAGE_UNITS = new Set(["carton", "colis", "paquet", "rouleau", "sac"]);
/** Au-delà de ce rapport entre le plus cher et le moins cher, le prix doit peser. */
const WIDE_PRICE_RATIO = 2;

const TRANSPORT_FEE = /transport|fret|camion|livraison|acheminement/iu;
/** Un frais de transport se répartit comme le fret, pas comme la douane. */
export const isTransportFee = (label: string): boolean => TRANSPORT_FEE.test(label);

const normalizeUnit = (unit: string): string => unit.trim().toLowerCase();

const isPriced = (line: AdviceLine): boolean => line.qty > 0 && line.unitPrice > 0;

const freightAdvice = (lines: readonly AdviceLine[]): MethodAdvice => {
  if (lines.some((line) => line.trips !== 1)) {
    return {
      method: "proportional",
      reason: "Vous avez indiqué le nombre de voyages des articles : le fret le suit.",
    };
  }
  const allWeighed = lines.every((line) => line.weightTons);
  if (allWeighed && lines.some((line) => line.pricingBasis === "weight")) {
    return {
      method: "weight",
      reason: "La marchandise s'achète au poids et le poids de chaque ligne est connu.",
    };
  }
  const units = new Set(lines.map((line) => normalizeUnit(line.unit)));
  const [unit = ""] = units;
  if (units.size === 1 && PACKAGE_UNITS.has(unit)) {
    return {
      method: "quantity",
      reason: `Tout est compté en ${unit} : chacun prend à peu près la même place dans le conteneur.`,
    };
  }
  if (allWeighed) {
    return {
      method: "weight",
      reason:
        "Les unités diffèrent d'un article à l'autre, mais le poids de chaque ligne est connu.",
    };
  }
  return {
    method: "value",
    reason: "Les unités diffèrent et les poids manquent : la valeur est le repère le plus sûr.",
  };
};

const feesAdvice = (lines: readonly AdviceLine[], currency: PurchaseCurrency): MethodAdvice => {
  const amounts = lines.map((line) => lineGoodsAmount(line) / line.qty);
  const cheapest = Math.min(...amounts);
  const dearest = Math.max(...amounts);
  const reason =
    cheapest > 0 && dearest / cheapest >= WIDE_PRICE_RATIO
      ? `La douane suit la valeur, et vos articles vont de ${formatCurrency(cheapest, currency)} à ${formatCurrency(dearest, currency)} l'unité : à parts égales, les moins chers paieraient trop.`
      : "La douane et le transit se calculent sur la valeur de la marchandise.";
  return { method: "value", reason };
};

/** `null` tant qu'il n'y a pas deux articles chiffrés : toutes les méthodes se valent. */
export const adviseAllocation = (
  lines: readonly AdviceLine[],
  currency: PurchaseCurrency,
): AllocationAdvice | null => {
  const priced = lines.filter(isPriced);
  if (priced.length < 2) {
    return null;
  }
  return { fees: feesAdvice(priced, currency), freight: freightAdvice(priced) };
};

/**
 * Une commande n'a qu'une méthode pour tous ses frais : celle du fret s'il en fait l'essentiel,
 * sinon celle de la douane et du transit.
 */
export const adviseOrderAllocation = (
  lines: readonly AdviceLine[],
  currency: PurchaseCurrency,
  fees: { freightFcfa: number; feesFcfa: number },
): MethodAdvice | null => {
  const advice = adviseAllocation(lines, currency);
  if (!advice) {
    return null;
  }
  return fees.freightFcfa * 2 >= fees.feesFcfa ? advice.freight : advice.fees;
};
