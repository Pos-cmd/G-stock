import type { AiProvider } from "./enums";

/**
 * Catalogue des fournisseurs d'IA (registre) : ce qui distingue un fournisseur tient en une
 * fiche. Le serveur choisit la stratégie de connexion d'après `transport` ; l'interface en tire
 * libellés, groupes et adresses. Ajouter un fournisseur compatible OpenAI = ajouter une fiche.
 */

/** Façon de parler au fournisseur : un SDK dédié, ou le protocole compatible OpenAI. */
export const AI_TRANSPORTS = [
  "anthropic",
  "openai",
  "google",
  "mistral",
  "deepseek",
  "alibaba",
  "moonshot",
  "openai_compatible",
] as const;
export type AiTransport = (typeof AI_TRANSPORTS)[number];

export const AI_PROVIDER_GROUPS = ["international", "chinese", "gateway"] as const;
export type AiProviderGroup = (typeof AI_PROVIDER_GROUPS)[number];

export interface AiProviderPreset {
  id: AiProvider;
  label: string;
  group: AiProviderGroup;
  transport: AiTransport;
  /** Adresse de l'API, préremplie et modifiable (région, proxy) ; `null` : à saisir. */
  baseUrl: string | null;
  /** Une clé est-elle exigée ? (Ollama tourne en local, sans clé.) */
  keyRequired: boolean;
  /**
   * Modèle proposé par défaut, seulement quand son identifiant est stable ; sinon on liste les
   * modèles du fournisseur.
   */
  suggestedModel: string | null;
  /** Précision affichée sous le choix (région, compte à ouvrir…). */
  hint: string | null;
}

const preset = (
  id: AiProvider,
  label: string,
  group: AiProviderGroup,
  transport: AiTransport,
  baseUrl: string | null,
  extra: Partial<Pick<AiProviderPreset, "hint" | "keyRequired" | "suggestedModel">> = {},
): AiProviderPreset => ({
  baseUrl,
  group,
  hint: extra.hint ?? null,
  id,
  keyRequired: extra.keyRequired ?? true,
  label,
  suggestedModel: extra.suggestedModel ?? null,
  transport,
});

export const AI_PROVIDER_PRESETS: Record<AiProvider, AiProviderPreset> = {
  anthropic: preset(
    "anthropic",
    "Anthropic (Claude)",
    "international",
    "anthropic",
    "https://api.anthropic.com/v1",
    {
      suggestedModel: "claude-opus-5-5",
    },
  ),
  deepseek: preset("deepseek", "DeepSeek", "chinese", "deepseek", "https://api.deepseek.com", {
    hint: "Choisissez un modèle qui lit les images, puis vérifiez avec « Tester ».",
  }),
  doubao: preset(
    "doubao",
    "Doubao (Volcengine Ark)",
    "chinese",
    "openai_compatible",
    "https://ark.cn-beijing.volces.com/api/v3",
    {
      hint: "Le modèle est l'identifiant du point d'accès créé dans la console Ark.",
    },
  ),
  google: preset(
    "google",
    "Google (Gemini)",
    "international",
    "google",
    "https://generativelanguage.googleapis.com/v1beta",
  ),
  minimax: preset(
    "minimax",
    "MiniMax",
    "chinese",
    "openai_compatible",
    "https://api.minimax.io/v1",
    {
      hint: "Compte en Chine : https://api.minimaxi.com/v1",
    },
  ),
  mistral: preset("mistral", "Mistral", "international", "mistral", "https://api.mistral.ai/v1"),
  moonshot: preset(
    "moonshot",
    "Moonshot (Kimi)",
    "chinese",
    "moonshot",
    "https://api.moonshot.ai/v1",
    {
      hint: "Compte en Chine : https://api.moonshot.cn/v1",
    },
  ),
  ollama: preset(
    "ollama",
    "Ollama (sur ce PC)",
    "gateway",
    "openai_compatible",
    "http://localhost:11434/v1",
    {
      hint: "Modèles locaux, sans clé ni envoi de données à l'extérieur.",
      keyRequired: false,
    },
  ),
  openai: preset("openai", "OpenAI", "international", "openai", "https://api.openai.com/v1"),
  openai_compatible: preset(
    "openai_compatible",
    "Autre service compatible OpenAI",
    "gateway",
    "openai_compatible",
    null,
    {
      hint: "Groq, Together, LM Studio… : indiquez l'adresse de son API.",
      keyRequired: false,
    },
  ),
  openrouter: preset(
    "openrouter",
    "OpenRouter",
    "gateway",
    "openai_compatible",
    "https://openrouter.ai/api/v1",
    {
      hint: "Une seule clé pour des centaines de modèles, chinois compris.",
    },
  ),
  qwen: preset(
    "qwen",
    "Qwen (Alibaba Cloud)",
    "chinese",
    "alibaba",
    "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    {
      hint: "Choisissez un modèle qui lit les images. Compte en Chine : https://dashscope.aliyuncs.com/compatible-mode/v1",
    },
  ),
  siliconflow: preset(
    "siliconflow",
    "SiliconFlow",
    "chinese",
    "openai_compatible",
    "https://api.siliconflow.cn/v1",
    {
      hint: "DeepSeek, Qwen, GLM, Kimi… hébergés en Chine, une seule clé.",
    },
  ),
  zhipu: preset(
    "zhipu",
    "Zhipu (GLM)",
    "chinese",
    "openai_compatible",
    "https://open.bigmodel.cn/api/paas/v4",
  ),
};

export const AI_PROVIDER_GROUP_LABELS: Record<AiProviderGroup, string> = {
  chinese: "Fournisseurs chinois",
  gateway: "Passerelles et modèles locaux",
  international: "Fournisseurs internationaux",
};
