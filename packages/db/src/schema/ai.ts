import { AI_PROVIDERS } from "@G-stock/core/enums";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";

import { updatedAt } from "../columns";

/**
 * Assistance IA avec la clé de l'utilisateur : un seul réglage pour l'application. La clé est
 * chiffrée (AES-256-GCM, secret du serveur) et jamais renvoyée à l'interface.
 */
export const aiSettings = sqliteTable("ai_settings", {
  id: text("id").primaryKey(),
  provider: text("provider", { enum: AI_PROVIDERS }).notNull(),
  model: text("model").notNull(),
  baseUrl: text("base_url"),
  encryptedKey: text("encrypted_key"),
  // Les 4 derniers caractères de la clé, pour la reconnaître.
  keyHint: text("key_hint"),
  updatedAt: updatedAt(),
});
