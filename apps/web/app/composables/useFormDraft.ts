// Saisie en cours transmise de la grande fenêtre à la page, quand on l'ouvre en pleine page.
const drafts = new Map<string, string>();
// Les fichiers choisis mais pas encore enregistrés suivent la saisie : ils ne tiennent pas en JSON.
const draftFiles = new Map<string, File[]>();

export type FormDraftKey = "purchase" | "sale" | "simulation";

/** Garde une copie de la saisie ; la page la reprend une seule fois, à son ouverture. */
export const stashFormDraft = (key: FormDraftKey, state: object, files: readonly File[] = []) => {
  drafts.set(key, JSON.stringify(state));
  draftFiles.set(key, [...files]);
};

export const takeFormDraft = <T>(key: FormDraftKey): T | undefined => {
  const draft = drafts.get(key);
  drafts.delete(key);
  return draft === undefined ? undefined : (JSON.parse(draft) as T);
};

export const takeDraftFiles = (key: FormDraftKey): File[] => {
  const files = draftFiles.get(key) ?? [];
  draftFiles.delete(key);
  return files;
};
