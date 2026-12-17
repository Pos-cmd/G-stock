const DIACRITICS = /\p{Mn}/gu;
const FORBIDDEN_CHARACTERS = /[^\w.-]+/gu;
const REPEATED_DASHES = /-+/gu;
const EDGE_DASHES = /^-|-$/gu;
const MAX_FILE_NAME_LENGTH = 80;

/** Nom de fichier sans accents ni caractères interdits sous Windows. */
export const safeFileName = (value: string): string =>
  value
    .normalize("NFD")
    .replaceAll(DIACRITICS, "")
    .replaceAll(FORBIDDEN_CHARACTERS, "-")
    .replaceAll(REPEATED_DASHES, "-")
    .replaceAll(EDGE_DASHES, "")
    .slice(0, MAX_FILE_NAME_LENGTH) || "document";

const SHORT_ID_LENGTH = 6;

/** Fin aléatoire d'un UUID : courte, lisible, et suffisante pour distinguer deux homonymes. */
export const shortId = (id: string): string => id.slice(-SHORT_ID_LENGTH);
