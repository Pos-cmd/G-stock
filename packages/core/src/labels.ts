import type {
  AllocationMethod,
  FeeCurrency,
  LotSource,
  MovementType,
  PaymentMethod,
  PaymentType,
  PricingBasis,
  PurchaseCurrency,
  PurchaseOrderStatus,
  ReceivableLevel,
  ReturnRefundMethod,
  RmbConversion,
  SalePricingMode,
  SaleStatus,
  StockStatus,
} from "./enums";

export const SUGGESTED_UNITS = [
  "unité",
  "pièce",
  "rouleau",
  "kg",
  "tonne",
  "mètre",
  "carton",
  "paquet",
  "sac",
  "lot",
] as const;

export const MOVEMENT_TYPE_LABELS: Record<MovementType, string> = {
  adjustment: "Ajustement",
  in: "Entrée",
  out: "Sortie",
};

export const LOT_SOURCE_LABELS: Record<LotSource, string> = {
  adjustment: "Ajustement",
  initial: "Entrée manuelle",
  purchase: "Commande fournisseur",
  unpack: "Ouverture de carton",
};

export const STOCK_STATUS_LABELS: Record<StockStatus, string> = {
  low: "Stock bas",
  ok: "En stock",
  out: "Rupture",
};

export const PURCHASE_ORDER_STATUS_LABELS: Record<PurchaseOrderStatus, string> =
  {
    cancelled: "Annulée",
    draft: "Brouillon",
    in_transit: "En transit",
    ordered: "Commandée",
    received: "Reçue",
  };

export const ALLOCATION_METHOD_LABELS: Record<AllocationMethod, string> = {
  equal: "Parts égales",
  proportional: "Au prorata des voyages",
  quantity: "Au prorata des quantités",
  value: "Au prorata de la valeur",
  weight: "Au prorata du poids",
};

export const FEE_CURRENCY_LABELS: Record<FeeCurrency, string> = {
  fcfa: "FCFA",
  rmb: "RMB",
  usd: "USD",
};

export const RMB_CONVERSION_LABELS: Record<RmbConversion, string> = {
  direct: "Directe (RMB → FCFA)",
  usd: "Via le dollar",
};

export const PURCHASE_CURRENCY_LABELS: Record<PurchaseCurrency, string> = {
  rmb: "RMB (yuan)",
  usd: "USD (dollar)",
};

/** Libellés proposés pour les frais de réception ; la saisie reste libre. */
export const SUGGESTED_FEE_LABELS = [
  "Fret maritime",
  "Douane",
  "Transit / manutention",
  "Frais de port",
  "Transport local",
  "Autres frais",
];

export const PRICING_BASIS_LABELS: Record<PricingBasis, string> = {
  piece: "/ pièce",
  unit: "/ unité",
  weight: "/ tonne",
};

/** Suffixe court d'un prix fournisseur selon sa base, pour les tableaux et les PDF. */
export const PRICING_BASIS_SUFFIXES: Record<PricingBasis, string> = {
  piece: " / pièce",
  unit: "",
  weight: " / T",
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  bank: "Banque",
  cash: "Espèces",
  mobile_money: "Mobile money",
};

export const PAYMENT_TYPE_LABELS: Record<PaymentType, string> = {
  cash: "Comptant",
  credit: "À crédit",
};

export const SALE_STATUS_LABELS: Record<SaleStatus, string> = {
  active: "Validée",
  cancelled: "Annulée",
};

/** Règlement d'une reprise : avoir gardé pour le client, ou argent rendu. */
export const RETURN_REFUND_METHOD_LABELS: Record<ReturnRefundMethod, string> = {
  bank: "Remboursé par virement",
  cash: "Remboursé en espèces",
  credit: "Avoir gardé pour le client",
  mobile_money: "Remboursé en mobile money",
};

export const RECEIVABLE_LEVEL_LABELS: Record<ReceivableLevel, string> = {
  alert: "Ancienne",
  critical: "Critique",
  current: "Récente",
  warning: "À relancer",
};

export const SALE_PRICING_MODE_LABELS: Record<SalePricingMode, string> = {
  margin: "% du prix de vente",
  markup: "% sur le revient",
  piece: "Prix par pièce",
  price: "Prix saisi",
};
