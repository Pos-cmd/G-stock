/**
 * Fichiers joints : ce qu'on accepte, et comment on le reconnaît. Le type est lu dans les premiers
 * octets du fichier, pas déduit de son nom : un « .pdf » qui n'en est pas un est refusé.
 */

/** 25 Mo : un devis illustré, une série de photos. */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

/** Photo de produit, déjà réduite par le navigateur : au-delà, c'est une image brute. */
export const MAX_PRODUCT_PHOTO_BYTES = 1024 * 1024;
export const PRODUCT_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
/** Types proposés au choix d'une photo. */
export const ACCEPTED_PHOTOS = ".png,.jpg,.jpeg,.gif,.webp";

export const XLSX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

interface Signature {
  bytes: readonly number[];
  mimeType: string;
  offset?: number;
}

const SIGNATURES: readonly Signature[] = [
  { bytes: [0x25, 0x50, 0x44, 0x46, 0x2d], mimeType: "application/pdf" },
  { bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], mimeType: "image/png" },
  { bytes: [0xff, 0xd8, 0xff], mimeType: "image/jpeg" },
  { bytes: [0x47, 0x49, 0x46, 0x38], mimeType: "image/gif" },
  { bytes: [0x57, 0x45, 0x42, 0x50], mimeType: "image/webp", offset: 8 },
];

/** Un classeur Excel est un ZIP, reconnu à son extension une fois le ZIP vérifié. */
const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04] as const;

/** Types proposés par les champs de choix de fichier. */
export const ACCEPTED_FILES = ".pdf,.png,.jpg,.jpeg,.gif,.webp,.xlsx";

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0): boolean =>
  bytes.length >= offset + signature.length &&
  signature.every((byte, index) => bytes[offset + index] === byte);

/** Extension en minuscules, sans le point (« Devis.PDF » → « pdf »). */
export const fileExtension = (name: string): string => {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
};

/** Type réel d'un fichier accepté, ou `null` s'il est refusé (exécutable, HTML, inconnu…). */
export const detectMimeType = (name: string, bytes: Uint8Array): string | null => {
  const signature = SIGNATURES.find((item) => startsWith(bytes, item.bytes, item.offset));
  if (signature) {
    return signature.mimeType;
  }
  return startsWith(bytes, ZIP_SIGNATURE) && fileExtension(name) === "xlsx" ? XLSX_MIME_TYPE : null;
};

/** Un navigateur peut afficher ces types sans risque ; les autres se téléchargent. */
export const isInlineViewable = (mimeType: string): boolean =>
  mimeType === "application/pdf" || mimeType.startsWith("image/");

const PATH_SEPARATORS = /[/\\]/gu;
const CONTROL_CHARACTERS = /\p{Cc}/gu;
const MAX_NAME_LENGTH = 200;

/** Nom d'origine, gardé pour l'affichage : sans dossier ni caractère de contrôle, raccourci. */
export const displayFileName = (name: string): string => {
  const base = name.split(PATH_SEPARATORS).at(-1) ?? "";
  return base.replaceAll(CONTROL_CHARACTERS, "").trim().slice(-MAX_NAME_LENGTH) || "fichier";
};

const KIB = 1024;
const MIB = KIB * KIB;
const sizeFormatter = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });

/** « 820 o », « 14 Ko », « 3,2 Mo ». */
export const formatFileSize = (bytes: number): string => {
  if (bytes < KIB) {
    return `${bytes} o`;
  }
  return bytes < MIB
    ? `${sizeFormatter.format(bytes / KIB)} Ko`
    : `${sizeFormatter.format(bytes / MIB)} Mo`;
};
