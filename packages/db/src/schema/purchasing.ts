import {
  ALLOCATION_METHODS,
  FEE_CURRENCIES,
  PRICING_BASES,
  PURCHASE_CURRENCIES,
  PURCHASE_ORDER_STATUSES,
} from "@G-stock/core/enums";
import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  real,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

import { createdAt, id, ref, timestamp, updatedAt } from "../columns";
import { user } from "./auth";
import { products, suppliers } from "./catalog";

export const purchaseOrders = sqliteTable(
  "purchase_orders",
  {
    id: id(),
    reference: text("reference").notNull().unique(),
    supplierId: ref("supplier_id").references(() => suppliers.id, {
      onDelete: "restrict",
    }),
    orderDate: timestamp("order_date").notNull(),
    status: text("status", { enum: PURCHASE_ORDER_STATUSES })
      .notNull()
      .default("draft"),
    // Devise des prix fournisseur : RMB (converti via l'USD ou au taux direct) ou USD.
    currency: text("currency", { enum: PURCHASE_CURRENCIES })
      .notNull()
      .default("rmb"),
    // Taux figés à la commande : les modifier dans les réglages ne réécrit pas l'historique.
    rmbPerUsd: real("rmb_per_usd").notNull(),
    fcfaPerUsd: real("fcfa_per_usd").notNull(),
    // Taux direct (FCFA pour 1 RMB) ; null = le RMB passe par le dollar.
    fcfaPerRmb: real("fcfa_per_rmb"),
    freightCbm: real("freight_cbm").notNull().default(0),
    freightRatePerCbmFcfa: integer("freight_rate_per_cbm_fcfa")
      .notNull()
      .default(0),
    localTransportFcfa: integer("local_transport_fcfa").notNull().default(0),
    otherFeesFcfa: integer("other_fees_fcfa").notNull().default(0),
    allocationMethod: text("allocation_method", { enum: ALLOCATION_METHODS })
      .notNull()
      .default("proportional"),
    documentsFolder: text("documents_folder"),
    // Réception : arrivée au port, conteneur, connaissement, transitaire.
    arrivedAt: timestamp("arrived_at"),
    containerNumber: text("container_number"),
    billOfLading: text("bill_of_lading"),
    forwarder: text("forwarder"),
    receivedAt: timestamp("received_at"),
    // Coût de la marchandise figé dans les lots à la réception (versements à leur taux, reste au
    // taux de la commande). Les versements suivants donnent un écart de change, pas un nouveau coût.
    receivedGoodsFcfa: integer("received_goods_fcfa"),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("purchase_orders_supplier_idx").on(table.supplierId),
    index("purchase_orders_date_idx").on(table.orderDate),
    index("purchase_orders_status_idx").on(table.status),
  ]
);

export const purchaseOrderItems = sqliteTable(
  "purchase_order_items",
  {
    id: id(),
    orderId: ref("order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "cascade" }),
    productId: ref("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    // Quantité qui entre en stock, dans l'unité du produit.
    qty: real("qty").notNull(),
    // Dans la devise de la commande, par unité de stock, ou par tonne si pricing_basis = 'weight'.
    unitPrice: real("unit_price").notNull(),
    pricingBasis: text("pricing_basis", { enum: PRICING_BASES })
      .notNull()
      .default("unit"),
    // Base du prix à la tonne et de la répartition des frais au poids.
    weightTons: real("weight_tons"),
    // Pièces par unité de stock, figées à la commande : base d'un prix à la pièce.
    piecesPerUnit: real("pieces_per_unit"),
    // Quantité réellement reçue (manquants, casse) ; null tant que la réception n'est pas saisie.
    qtyReceived: real("qty_received"),
    // Base de la répartition proportionnelle des frais de transport.
    trips: real("trips").notNull().default(1),
    transportShareFcfa: integer("transport_share_fcfa").notNull().default(0),
    unitCostFcfa: integer("unit_cost_fcfa").notNull().default(0),
  },
  (table) => [
    index("purchase_order_items_order_idx").on(table.orderId),
    index("purchase_order_items_product_idx").on(table.productId),
    check("purchase_order_items_qty_positive", sql`${table.qty} > 0`),
  ]
);

/** Frais réels saisis à la réception (fret, douane, transit…) ; ils remplacent l'estimation. */
export const purchaseOrderFees = sqliteTable(
  "purchase_order_fees",
  {
    id: id(),
    orderId: ref("order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    // Montant dans la devise de paiement, et sa conversion en FCFA aux taux de la commande.
    amount: real("amount").notNull(),
    currency: text("currency", { enum: FEE_CURRENCIES })
      .notNull()
      .default("fcfa"),
    amountFcfa: integer("amount_fcfa").notNull(),
    allocationMethod: text("allocation_method", {
      enum: ALLOCATION_METHODS,
    }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    index("purchase_order_fees_order_idx").on(table.orderId),
    check("purchase_order_fees_amount_non_negative", sql`${table.amount} >= 0`),
  ]
);

/**
 * Journal des corrections d'une commande réceptionnée : date, auteur, motif et récapitulatif de ce
 * qui a changé. Une correction ne s'efface jamais, elle laisse sa trace ici.
 */
export const purchaseRevisions = sqliteTable(
  "purchase_revisions",
  {
    id: id(),
    orderId: ref("order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "cascade" }),
    revisionDate: timestamp("revision_date").notNull(),
    reason: text("reason").notNull(),
    summary: text("summary").notNull(),
    createdBy: text("created_by").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
  },
  (table) => [index("purchase_revisions_order_idx").on(table.orderId)]
);

/**
 * Versements au fournisseur pour une commande : envoyés en FCFA, la marchandise étant payée dans
 * la devise de la commande (RMB ou USD) au taux obtenu ce jour-là. Un versement erroné est annulé
 * (tracé), jamais supprimé.
 */
export const supplierPayments = sqliteTable(
  "supplier_payments",
  {
    id: id(),
    orderId: ref("order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "restrict" }),
    paymentDate: timestamp("payment_date").notNull(),
    amountFcfa: integer("amount_fcfa").notNull(),
    // FCFA pour 1 unité de la devise de la commande (RMB ou USD) ; null = taux de la commande.
    fcfaRate: real("fcfa_rate"),
    notes: text("notes"),
    cancelledAt: timestamp("cancelled_at"),
    cancelReason: text("cancel_reason"),
    createdBy: text("created_by").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
  },
  (table) => [
    index("supplier_payments_order_idx").on(table.orderId),
    index("supplier_payments_date_idx").on(table.paymentDate),
    check("supplier_payments_amount_positive", sql`${table.amountFcfa} > 0`),
    check(
      "supplier_payments_rate_positive",
      sql`${table.fcfaRate} is null or ${table.fcfaRate} > 0`
    ),
  ]
);
