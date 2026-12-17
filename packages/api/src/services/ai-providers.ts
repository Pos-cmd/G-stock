import { createAlibaba } from "@ai-sdk/alibaba";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createMistral } from "@ai-sdk/mistral";
import { createMoonshotAI } from "@ai-sdk/moonshotai";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { AI_PROVIDER_PRESETS } from "@G-stock/core/ai-providers";
import type { AiTransport } from "@G-stock/core/ai-providers";
import type { AiProvider } from "@G-stock/core/enums";
import type { LanguageModel } from "ai";

/**
 * Stratégies de connexion aux fournisseurs d'IA : une par transport (SDK dédié ou protocole
 * compatible OpenAI). Le reste de G-stock ne connaît que `buildModel` et `listProviderModels` :
 * ajouter un fournisseur ne touche pas à la lecture des documents.
 */

export interface ProviderConfig {
  provider: AiProvider;
  model: string;
  apiKey: string | null;
  /** Adresse saisie ; à défaut, celle du catalogue. */
  baseUrl: string | null;
}

interface Connection {
  apiKey: string | undefined;
  baseURL: string | undefined;
}

type Fetch = typeof fetch;

interface ProviderStrategy {
  build: (connection: Connection, model: string, name: AiProvider) => LanguageModel;
  /** Identifiants des modèles proposés par le fournisseur. */
  list: (connection: Connection, fetchFn: Fetch) => Promise<string[]>;
}

const json = async <T>(
  fetchFn: Fetch,
  url: string,
  headers: Record<string, string>,
): Promise<T> => {
  const response = await fetchFn(url, { headers });
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText || "refus du fournisseur"}`);
  }
  return (await response.json()) as T;
};

const trimSlash = (url: string) => url.replace(/\/+$/u, "");

/** `GET /models` du protocole OpenAI, que suivent aussi DeepSeek, Qwen, Kimi, GLM, Ollama… */
const listOpenAiModels: ProviderStrategy["list"] = async (connection, fetchFn) => {
  if (!connection.baseURL) {
    throw new Error("Indiquez l'adresse du service");
  }
  const body = await json<{ data?: { id: string }[] }>(
    fetchFn,
    `${trimSlash(connection.baseURL)}/models`,
    connection.apiKey ? { authorization: `Bearer ${connection.apiKey}` } : {},
  );
  return (body.data ?? []).map((model) => model.id);
};

const ANTHROPIC_VERSION = "2023-06-01";

const STRATEGIES: Record<AiTransport, ProviderStrategy> = {
  alibaba: {
    build: (connection, model) => createAlibaba(connection)(model),
    list: listOpenAiModels,
  },
  anthropic: {
    build: (connection, model) => createAnthropic(connection)(model),
    list: async (connection, fetchFn) => {
      const body = await json<{ data?: { id: string }[] }>(
        fetchFn,
        `${trimSlash(connection.baseURL ?? "")}/models`,
        {
          "anthropic-version": ANTHROPIC_VERSION,
          "x-api-key": connection.apiKey ?? "",
        },
      );
      return (body.data ?? []).map((model) => model.id);
    },
  },
  deepseek: {
    build: (connection, model) => createDeepSeek(connection)(model),
    list: listOpenAiModels,
  },
  google: {
    build: (connection, model) => createGoogleGenerativeAI(connection)(model),
    list: async (connection, fetchFn) => {
      const body = await json<{
        models?: { name: string; supportedGenerationMethods?: string[] }[];
      }>(fetchFn, `${trimSlash(connection.baseURL ?? "")}/models`, {
        "x-goog-api-key": connection.apiKey ?? "",
      });
      return (body.models ?? [])
        .filter((model) =>
          (model.supportedGenerationMethods ?? ["generateContent"]).includes("generateContent"),
        )
        .map((model) => model.name.replace(/^models\//u, ""));
    },
  },
  mistral: {
    build: (connection, model) => createMistral(connection)(model),
    list: listOpenAiModels,
  },
  moonshot: {
    build: (connection, model) => createMoonshotAI(connection)(model),
    list: listOpenAiModels,
  },
  openai: {
    build: (connection, model) => createOpenAI(connection)(model),
    list: listOpenAiModels,
  },
  openai_compatible: {
    build: (connection, model, name) =>
      createOpenAICompatible({
        apiKey: connection.apiKey,
        baseURL: connection.baseURL ?? "",
        name,
      }).chatModel(model),
    list: listOpenAiModels,
  },
};

/** Fiche du catalogue + adresse et clé effectives : ce que la stratégie reçoit. */
const connectionOf = (config: ProviderConfig): Connection => ({
  apiKey: config.apiKey ?? undefined,
  baseURL: config.baseUrl?.trim() || AI_PROVIDER_PRESETS[config.provider].baseUrl || undefined,
});

const strategyOf = (provider: AiProvider): ProviderStrategy =>
  STRATEGIES[AI_PROVIDER_PRESETS[provider].transport];

export const buildModel = (config: ProviderConfig): LanguageModel =>
  strategyOf(config.provider).build(connectionOf(config), config.model, config.provider);

/** Modèles proposés par le fournisseur, triés ; pour choisir sans deviner un identifiant. */
export const listProviderModels = async (
  config: Omit<ProviderConfig, "model">,
  fetchFn: Fetch = fetch,
): Promise<string[]> => {
  const models = await strategyOf(config.provider).list(
    connectionOf({ ...config, model: "" }),
    fetchFn,
  );
  return [...new Set(models)].toSorted((a, b) => a.localeCompare(b));
};
