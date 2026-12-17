import type { FeeCurrency, PurchaseCurrency } from "./enums";

const LOCALE = "fr-FR";

const fcfaFormatter = new Intl.NumberFormat(LOCALE, {
  maximumFractionDigits: 0,
});
const decimalFormatter = new Intl.NumberFormat(LOCALE, {
  maximumFractionDigits: 2,
  minimumFractionDigits: 2,
});
const qtyFormatter = new Intl.NumberFormat(LOCALE, {
  maximumFractionDigits: 3,
});
const rateFormatter = new Intl.NumberFormat(LOCALE, {
  maximumFractionDigits: 4,
});
const dateFormatter = new Intl.DateTimeFormat(LOCALE, { dateStyle: "medium" });
const dateTimeFormatter = new Intl.DateTimeFormat(LOCALE, {
  dateStyle: "medium",
  timeStyle: "short",
});

export const formatFcfa = (amount: number): string => `${fcfaFormatter.format(amount)} FCFA`;

export const formatRmb = (amount: number): string => `${decimalFormatter.format(amount)} RMB`;

export const formatUsd = (amount: number): string => `${decimalFormatter.format(amount)} $`;

const CURRENCY_FORMATTERS = {
  fcfa: formatFcfa,
  rmb: formatRmb,
  usd: formatUsd,
} as const satisfies Record<FeeCurrency, (amount: number) => string>;

/** Montant dans la devise donnée : prix fournisseur (RMB ou USD) ou frais. */
export const formatCurrency = (amount: number, currency: FeeCurrency): string =>
  CURRENCY_FORMATTERS[currency](amount);

const unitPriceFormatter = new Intl.NumberFormat(LOCALE, {
  maximumFractionDigits: 4,
  minimumFractionDigits: 2,
});
const CURRENCY_SYMBOLS = { rmb: "RMB", usd: "$" } as const satisfies Record<
  PurchaseCurrency,
  string
>;

/** Prix fournisseur d'une unité ou d'une pièce : jusqu'à 4 décimales (« 0,085 $ »). */
export const formatSupplierPrice = (price: number, currency: PurchaseCurrency): string =>
  `${unitPriceFormatter.format(price)} ${CURRENCY_SYMBOLS[currency]}`;

/** Taux de change, jusqu'à 4 décimales (« 7,2 », « 83,06 »). */
export const formatExchangeRate = (rate: number): string => rateFormatter.format(rate);

/** Taux figés d'une commande ou d'une simulation, dans le sens de la conversion de sa devise vers le FCFA. */
export const formatOrderRates = (order: {
  currency: PurchaseCurrency;
  rmbPerUsd: number;
  fcfaPerUsd: number;
  fcfaPerRmb?: number | null;
}): string => {
  if (order.currency === "usd") {
    return `1 $ = ${formatExchangeRate(order.fcfaPerUsd)} FCFA`;
  }
  return order.fcfaPerRmb
    ? `1 RMB = ${formatExchangeRate(order.fcfaPerRmb)} FCFA`
    : `${formatExchangeRate(order.rmbPerUsd)} RMB = 1 $ = ${formatExchangeRate(order.fcfaPerUsd)} FCFA`;
};

export const formatQty = (qty: number, unit?: string | null): string => {
  const formatted = qtyFormatter.format(qty);
  return unit ? `${formatted} ${unit}` : formatted;
};

export const formatDate = (date: Date | number | string): string =>
  dateFormatter.format(new Date(date));

export const formatDateTime = (date: Date | number | string): string =>
  dateTimeFormatter.format(new Date(date));
