import { AI_PROVIDER_PRESETS } from "@G-stock/core/ai-providers";
import type { AiProvider } from "@G-stock/core/enums";
import type { Executor } from "@G-stock/db";
import { aiSettings } from "@G-stock/db/schema/ai";
import { ORPCError } from "@orpc/server";
import { APICallError, generateText } from "ai";
import type { LanguageModel } from "ai";
import { eq } from "drizzle-orm";

import type { AiSettingsInput } from "../schemas/ai";
import { decryptSecret, encryptSecret } from "../secrets";
import { buildModel, listProviderModels } from "./ai-providers";
import { VISION_CHECK_IMAGE, VISION_CHECK_NUMBER } from "./ai-vision-check";

/** G-stock sert un seul commerce : une seule configuration d'IA. */
const SETTINGS_ID = "default";
const KEY_HINT_LENGTH = 4;
const TEST_MAX_OUTPUT_TOKENS = 2000;
const TEST_TIMEOUT_MS = 60 * 1000;
const MAX_REPLY_LENGTH = 200;

const findAiSettings = async (executor: Executor) => {
  const [row] = await executor.select().from(aiSettings).where(eq(aiSettings.id, SETTINGS_ID));
  return row ?? null;
};

/** Ce que l'interface peut savoir de la configuration : jamais la clé. */
export const getAiStatus = async (executor: Executor) => {
  const row = await findAiSettings(executor);
  return {
    baseUrl: row?.baseUrl ?? null,
    configured: Boolean(
      row && (row.encryptedKey || !AI_PROVIDER_PRESETS[row.provider].keyRequired),
    ),
    hasKey: Boolean(row?.encryptedKey),
    keyHint: row?.keyHint ?? null,
    model: row?.model ?? null,
    provider: row?.provider ?? null,
  };
};

export const saveAiSettings = async (
  executor: Executor,
  secret: string,
  input: AiSettingsInput,
): Promise<void> => {
  const existing = await findAiSettings(executor);
  const sameProvider = existing?.provider === input.provider;
  const key = input.apiKey?.trim() || null;
  const preset = AI_PROVIDER_PRESETS[input.provider];
  if (!key && !(sameProvider && existing?.encryptedKey) && preset.keyRequired) {
    throw new ORPCError("BAD_REQUEST", { message: `Indiquez la clé d'API ${preset.label}` });
  }
  if (!preset.baseUrl && !input.baseUrl) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Indiquez l'adresse du service (ex. https://api.groq.com/openai/v1)",
    });
  }
  // Nouvelle clé : chiffrée ; même fournisseur sans clé : on garde l'ancienne ; sinon, aucune.
  let secretValues: { encryptedKey?: string | null; keyHint?: string | null } = {
    encryptedKey: null,
    keyHint: null,
  };
  if (key) {
    secretValues = {
      encryptedKey: encryptSecret(key, secret),
      keyHint: key.slice(-KEY_HINT_LENGTH),
    };
  } else if (sameProvider) {
    secretValues = {};
  }
  const values = {
    baseUrl: input.baseUrl,
    model: input.model,
    provider: input.provider,
    ...secretValues,
  };
  await executor
    .insert(aiSettings)
    .values({ ...values, id: SETTINGS_ID })
    .onConflictDoUpdate({ set: { ...values, updatedAt: new Date() }, target: aiSettings.id });
};

export const removeAiSettings = async (executor: Executor): Promise<void> => {
  await executor.delete(aiSettings).where(eq(aiSettings.id, SETTINGS_ID));
};

/** Clé enregistrée, en clair ; refusée si elle ne se déchiffre plus. */
const storedKey = (encryptedKey: string | null, secret: string): string | null => {
  if (!encryptedKey) {
    return null;
  }
  const key = decryptSecret(encryptedKey, secret);
  if (key === null) {
    throw new ORPCError("PRECONDITION_FAILED", {
      message:
        "La clé d'IA ne peut plus être lue (base venue d'un autre PC ?) : ressaisissez-la dans les Paramètres",
    });
  }
  return key;
};

export interface ConfiguredModel {
  model: LanguageModel;
  /** Le fournisseur n'applique pas le schéma de réponse : la consigne doit le décrire. */
  describeSchema: boolean;
}

/** Le modèle choisi dans les Paramètres ; refusé s'il n'y en a pas. */
export const resolveModel = async (
  executor: Executor,
  secret: string,
): Promise<ConfiguredModel> => {
  const row = await findAiSettings(executor);
  if (!row) {
    throw new ORPCError("PRECONDITION_FAILED", {
      message: "Assistance IA non configurée : choisissez un fournisseur dans les Paramètres",
    });
  }
  return {
    describeSchema: AI_PROVIDER_PRESETS[row.provider].transport === "openai_compatible",
    model: buildModel({
      apiKey: storedKey(row.encryptedKey, secret),
      baseUrl: row.baseUrl,
      model: row.model,
      provider: row.provider,
    }),
  };
};

/**
 * Modèles proposés par un fournisseur, pour choisir avant d'enregistrer : avec la clé saisie, ou
 * celle déjà enregistrée pour ce même fournisseur.
 */
export const listAiModels = async (
  executor: Executor,
  secret: string,
  input: { provider: AiProvider; baseUrl: string | null; apiKey: string | null },
  fetchFn: typeof fetch = fetch,
): Promise<string[]> => {
  const row = await findAiSettings(executor);
  const apiKey =
    input.apiKey?.trim() ||
    (row?.provider === input.provider ? storedKey(row.encryptedKey, secret) : null);
  try {
    return await listProviderModels(
      { apiKey, baseUrl: input.baseUrl, provider: input.provider },
      fetchFn,
    );
  } catch (error) {
    throw new ORPCError("BAD_GATEWAY", {
      message: `Liste des modèles indisponible : ${error instanceof Error ? error.message : String(error)}. Vérifiez la clé et l'adresse, ou saisissez le modèle.`,
    });
  }
};

const isTimeout = (error: unknown): boolean =>
  error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");

/** Traduit une panne du fournisseur en message clair, sans jamais montrer la clé. */
export const aiFailure = (error: unknown): ORPCError<string, unknown> => {
  if (error instanceof ORPCError) {
    return error;
  }
  if (APICallError.isInstance(error)) {
    const status = error.statusCode ? ` (${error.statusCode})` : "";
    return new ORPCError("BAD_GATEWAY", {
      message: `Le fournisseur d'IA a refusé la demande${status} : ${error.message}`,
    });
  }
  if (isTimeout(error)) {
    return new ORPCError("GATEWAY_TIMEOUT", {
      message: "L'IA a mis trop de temps à répondre : réessayez avec moins de pages",
    });
  }
  return new ORPCError("BAD_GATEWAY", {
    message: `Assistance IA indisponible : ${error instanceof Error ? error.message : String(error)}`,
  });
};

/**
 * Vérifie la configuration par un petit appel : le modèle doit répondre, et lire le nombre écrit
 * sur une image. Un modèle « texte seul » est signalé tout de suite, pas au premier import.
 */
export const testAi = async (
  model: LanguageModel,
): Promise<{ readsImages: boolean; reply: string }> => {
  try {
    const result = await generateText({
      abortSignal: AbortSignal.timeout(TEST_TIMEOUT_MS),
      maxOutputTokens: TEST_MAX_OUTPUT_TOKENS,
      messages: [
        {
          content: [
            {
              text: "Quel nombre est écrit sur cette image ? Réponds par ce nombre seul.",
              type: "text",
            },
            { data: VISION_CHECK_IMAGE, mediaType: "image/png", type: "file" },
          ],
          role: "user",
        },
      ],
      model,
    });
    const reply = result.text.trim().slice(0, MAX_REPLY_LENGTH);
    return { readsImages: reply.includes(VISION_CHECK_NUMBER), reply };
  } catch (error) {
    throw aiFailure(error);
  }
};
