// Valeurs des colonnes énumérées, partagées par le schéma, l'API et l'UI.

export const MOVEMENT_TYPES = ["in", "out", "adjustment"] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

export const LOT_SOURCES = [
  "purchase",
  "initial",
  "adjustment",
  "unpack",
] as const;
export type LotSource = (typeof LOT_SOURCES)[number];

export const MOVEMENT_REFERENCE_TYPES = [
  "purchase_order",
  "sale",
  "manual",
  "unpack",
  // Perte constatée après coup sur un lot (casse, avarie, vol) : un ajustement avec son motif.
  "loss",
] as const;
export type MovementReferenceType = (typeof MOVEMENT_REFERENCE_TYPES)[number];

export const STOCK_STATUSES = ["ok", "low", "out"] as const;
export type StockStatus = (typeof STOCK_STATUSES)[number];

export const PURCHASE_ORDER_STATUSES = [
  "draft",
  "ordered",
  "in_transit",
  "received",
  "cancelled",
] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

export const ALLOCATION_METHODS = [
  "proportional",
  "equal",
  "weight",
  "value",
  "quantity",
] as const;
export type AllocationMethod = (typeof ALLOCATION_METHODS)[number];

/**
 * Base du prix d'achat d'une ligne : par unité de stock, à la tonne, ou par pièce contenue dans
 * l'unité (prix d'une pièce × pièces par carton × nombre de cartons).
 */
export const PRICING_BASES = ["unit", "weight", "piece"] as const;
export type PricingBasis = (typeof PRICING_BASES)[number];

/** Conversion du RMB en FCFA : par le dollar (deux taux), ou par un taux direct. */
export const RMB_CONVERSIONS = ["usd", "direct"] as const;
export type RmbConversion = (typeof RMB_CONVERSIONS)[number];

/** Devise dans laquelle un frais d'approche a été payé ; il est converti en FCFA. */
export const FEE_CURRENCIES = ["fcfa", "usd", "rmb"] as const;
export type FeeCurrency = (typeof FEE_CURRENCIES)[number];

/** Devise du prix fournisseur d'une commande : la marchandise est convertie de là en FCFA. */
export const PURCHASE_CURRENCIES = ["rmb", "usd"] as const;
export type PurchaseCurrency = (typeof PURCHASE_CURRENCIES)[number];

export const PAYMENT_TYPES = ["cash", "credit"] as const;
export type PaymentType = (typeof PAYMENT_TYPES)[number];

export const PAYMENT_METHODS = ["cash", "mobile_money", "bank"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const SALE_STATUSES = ["active", "cancelled"] as const;
export type SaleStatus = (typeof SALE_STATUSES)[number];

/** Règlement d'une reprise : avoir gardé pour le client, ou argent rendu (espèces, mobile, banque). */
export const RETURN_REFUND_METHODS = [
  "credit",
  "cash",
  "mobile_money",
  "bank",
] as const;
export type ReturnRefundMethod = (typeof RETURN_REFUND_METHODS)[number];

/** Ancienneté d'une créance, selon les seuils des Paramètres (30 / 60 / 90 jours par défaut). */
export const RECEIVABLE_LEVELS = [
  "current",
  "warning",
  "alert",
  "critical",
] as const;
export type ReceivableLevel = (typeof RECEIVABLE_LEVELS)[number];

/** Fixation du prix de vente dans le simulateur. */
export const SALE_PRICING_MODES = ["markup", "margin", "price", "piece"] as const;
export type SalePricingMode = (typeof SALE_PRICING_MODES)[number];

/** Fournisseurs d'IA proposés ; chacun est décrit dans le catalogue `ai-providers.ts`. */
export const AI_PROVIDERS = [
  "anthropic",
  "openai",
  "google",
  "mistral",
  "deepseek",
  "qwen",
  "moonshot",
  "zhipu",
  "minimax",
  "doubao",
  "siliconflow",
  "openrouter",
  "ollama",
  "openai_compatible",
] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

export const DOCUMENT_TYPES = [
  "receipt",
  "receipt_mobile",
  "cost_sheet",
  "simulation",
  "price_list",
  "purchase_order",
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];
