import type { GeneratedDocumentType } from "@G-stock/api/schemas/documents";
import { useMutation, useQueryClient } from "@tanstack/vue-query";

/**
 * Génère un PDF (rangé dans le dossier des documents) puis le montre dans le lecteur de
 * l'application : il ne se télécharge et ne s'ouvre ailleurs qu'à la demande.
 */
export const useGenerateDocument = () => {
  const { $orpc } = useNuxtApp();
  const notify = useNotify();
  const viewer = useDocumentViewer();
  const queryClient = useQueryClient();
  const mutation = useMutation($orpc.documents.generate.mutationOptions());

  const generate = async (type: GeneratedDocumentType, referenceId: string) => {
    try {
      const document = await mutation.mutateAsync({ referenceId, type });
      await queryClient.invalidateQueries({ queryKey: $orpc.documents.key() });
      viewer.open(generatedDocumentView(document));
    } catch (error) {
      notify.error("PDF impossible", error);
    }
  };

  /** Le document en cours de production, pour n'animer que son bouton. */
  const generatingType = computed(() =>
    mutation.isPending.value ? mutation.variables.value?.type : undefined,
  );

  return { generate, generating: mutation.isPending, generatingType };
};
