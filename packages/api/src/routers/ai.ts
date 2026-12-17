import { protectedProcedure } from "../index";
import { aiSettingsSchema, documentReadSchema } from "../schemas/ai";
import {
  getAiStatus,
  listAiModels,
  removeAiSettings,
  resolveModel,
  saveAiSettings,
  testAi,
} from "../services/ai";
import { readDocuments } from "../services/document-reader";

/**
 * Assistance IA avec la clé de l'utilisateur. Facultative : sans configuration, tout le reste de
 * G-stock fonctionne, y compris hors ligne.
 */
export const aiRouter = {
  /** Modèles proposés par le fournisseur choisi, avant même d'enregistrer. */
  listModels: protectedProcedure
    .input(aiSettingsSchema.pick({ apiKey: true, baseUrl: true, provider: true }))
    .handler(({ context, input }) => listAiModels(context.db, context.secret, input)),

  /** Lit des documents fournisseur ; n'enregistre rien. */
  readDocuments: protectedProcedure
    .input(documentReadSchema)
    .handler(async ({ context, input, signal }) =>
      readDocuments(context.db, await resolveModel(context.db, context.secret), input, signal),
    ),

  remove: protectedProcedure.handler(({ context }) => removeAiSettings(context.db)),

  save: protectedProcedure
    .input(aiSettingsSchema)
    .handler(({ context, input }) => saveAiSettings(context.db, context.secret, input)),

  status: protectedProcedure.handler(({ context }) => getAiStatus(context.db)),

  /** Un petit appel pour vérifier fournisseur, clé, modèle, et sa lecture des images. */
  test: protectedProcedure.handler(async ({ context }) => {
    const { model } = await resolveModel(context.db, context.secret);
    return testAi(model);
  }),
};
