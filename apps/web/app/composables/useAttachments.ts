import type { AttachmentOwner } from "@G-stock/api/schemas/attachments";
import { useQueryClient } from "@tanstack/vue-query";

/** Envoi de fichiers joints à une simulation ou une commande déjà enregistrée. */
export const useAttachments = () => {
  const { $orpc } = useNuxtApp();
  const notify = useNotify();
  const queryClient = useQueryClient();
  const uploading = ref(false);

  /** Envoie les fichiers un par un ; rend ceux qui ont échoué, chacun signalé. */
  const upload = async (files: readonly File[], owner: AttachmentOwner): Promise<File[]> => {
    if (files.length === 0) {
      return [];
    }
    uploading.value = true;
    const failed: File[] = [];
    for (const file of files) {
      try {
        // L'un après l'autre : l'ordre d'ajout est gardé, et un gros devis ne bloque pas le PC.
        // oxlint-disable-next-line no-await-in-loop
        await $orpc.attachments.add.call({ file, owner });
      } catch (error) {
        failed.push(file);
        notify.error(`« ${file.name} » n'a pas été joint`, error);
      }
    }
    uploading.value = false;
    await queryClient.invalidateQueries({ queryKey: $orpc.attachments.key() });
    return failed;
  };

  return { upload, uploading };
};
