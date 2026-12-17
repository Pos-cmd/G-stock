import type { Session } from "@G-stock/auth";
import type { Database } from "@G-stock/db";

export type Context = {
  session: Session | null;
  db: Database;
  /** Secret du serveur, dont dérive le chiffrement de la clé d'IA. */
  secret: string;
};
