import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/**
 * Chiffrement de la clé d'IA gardée en base : AES-256-GCM, avec une clé dérivée du secret du
 * serveur (`BETTER_AUTH_SECRET`), jamais stockée. Changer ce secret rend la valeur illisible : il
 * suffit alors de la ressaisir.
 */
const VERSION = "v1";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const ALGORITHM = "aes-256-gcm";

const keyFrom = (secret: string): Buffer =>
  Buffer.from(hkdfSync("sha256", secret, "gstock", "secrets-v1", KEY_BYTES));

export const encryptSecret = (value: string, secret: string): string => {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, keyFrom(secret), iv);
  const data = Buffer.concat([cipher.update(value, "utf-8"), cipher.final()]);
  return [
    VERSION,
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    data.toString("base64url"),
  ].join(":");
};

/** La valeur en clair, ou `null` si elle a été altérée ou chiffrée avec un autre secret. */
export const decryptSecret = (stored: string, secret: string): string | null => {
  const [version, iv, tag, data] = stored.split(":");
  if (version !== VERSION || !iv || !tag || !data) {
    return null;
  }
  try {
    const decipher = createDecipheriv(ALGORITHM, keyFrom(secret), Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(data, "base64url")),
      decipher.final(),
    ]).toString("utf-8");
  } catch {
    return null;
  }
};
