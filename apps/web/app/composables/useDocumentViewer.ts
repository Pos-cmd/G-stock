/** Un fichier montré dans l'application : PDF généré, devis joint, photo. */
export interface ViewedDocument {
  title: string;
  /** Adresse d'affichage ; `?telecharger` y est ajouté pour le téléchargement. */
  url: string;
  kind: "image" | "pdf";
  /** Emplacement du fichier sur le PC. */
  filePath: string;
}

/**
 * Lecteur de documents, commun à toute l'application : `open` montre le fichier dans un grand
 * panneau (`DocumentViewer`, posé dans la mise en page), sans quitter l'écran en cours.
 */
export const useDocumentViewer = () => {
  const viewed = useState<ViewedDocument | null>("document-viewer", () => null);
  const isOpen = useState("document-viewer-open", () => false);
  const open = (document: ViewedDocument) => {
    viewed.value = document;
    isOpen.value = true;
  };
  return { isOpen, open, viewed };
};
