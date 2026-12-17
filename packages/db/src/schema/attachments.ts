import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { createdAt, id, ref } from "../columns";
import { user } from "./auth";
import { purchaseOrders } from "./purchasing";
import { simulations } from "./simulations";

/**
 * Fichier reçu d'un fournisseur (devis, facture, photos…) joint à une simulation, à une commande,
 * ou aux deux quand la simulation est devenue une commande. Le fichier est rangé dans le dossier
 * des documents ; une copie de simulation partage le même fichier (même `filePath`).
 */
export const attachments = sqliteTable(
  "attachments",
  {
    id: id(),
    simulationId: ref("simulation_id").references(() => simulations.id, { onDelete: "set null" }),
    purchaseOrderId: ref("purchase_order_id").references(() => purchaseOrders.id, {
      onDelete: "set null",
    }),
    // Nom d'origine, pour l'affichage et le téléchargement.
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    filePath: text("file_path").notNull(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (table) => [
    index("attachments_simulation_idx").on(table.simulationId),
    index("attachments_purchase_order_idx").on(table.purchaseOrderId),
    check("attachments_size_positive", sql`${table.sizeBytes} > 0`),
  ],
);
