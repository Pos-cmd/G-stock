import type { ViewedDocument } from "~/composables/useDocumentViewer";
import type { AttachmentRow, DocumentRow } from "~/types/api";

/** PDF généré par G-stock ; sa date change à chaque génération, l'écran relit donc le bon fichier. */
export const generatedDocumentView = (
  document: Pick<DocumentRow, "createdAt" | "filePath" | "id" | "title">,
): ViewedDocument => ({
  filePath: document.filePath,
  kind: "pdf",
  title: document.title,
  url: `/api/documents/${document.id}?v=${document.createdAt.getTime()}`,
});

/** Fichier joint ; `null` s'il ne se lit pas dans l'application (Excel). */
export const attachmentView = (attachment: AttachmentRow): ViewedDocument | null => {
  const isImage = attachment.mimeType.startsWith("image/");
  if (!isImage && attachment.mimeType !== "application/pdf") {
    return null;
  }
  return {
    filePath: attachment.filePath,
    kind: isImage ? "image" : "pdf",
    title: attachment.fileName,
    url: `/api/fichiers/${attachment.id}`,
  };
};
