import { AI_PROVIDER_PRESETS, AI_TRANSPORTS } from "@G-stock/core/ai-providers";
import { AI_PROVIDERS } from "@G-stock/core/enums";
import type { Database } from "@G-stock/db";
import { aiSettings } from "@G-stock/db/schema/ai";
import { APICallError, simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { documentReadSchema } from "../schemas/ai";
import { useTestDatabase } from "../testing/database";
import {
  getAiStatus,
  listAiModels,
  removeAiSettings,
  resolveModel,
  saveAiSettings,
  testAi,
} from "./ai";
import { buildModel } from "./ai-providers";
import { parseLooseJson, readDocuments } from "./document-reader";
import { createProduct } from "./products";

const SECRET = "un-secret-de-serveur-assez-long-pour-les-tests";

let db: Database;
const getDb = useTestDatabase();
beforeEach(() => {
  db = getDb();
});

const usage = {
  inputTokens: { cacheRead: undefined, cacheWrite: undefined, noCache: 10, total: 10 },
  outputTokens: { reasoning: undefined, text: 20, total: 20 },
};
/** Modèle simulé : répond `reply` et garde les demandes reçues. */
const fakeModel = (
  reply: string,
  {
    finish = "stop",
    maxTokensRefused = false,
  }: { finish?: "length" | "stop"; maxTokensRefused?: boolean } = {},
) => {
  const model = new MockLanguageModelV4({
    doStream: ({ maxOutputTokens }) => {
      if (maxTokensRefused && maxOutputTokens) {
        return Promise.reject(
          new APICallError({
            isRetryable: false,
            message: "max_tokens is too large",
            requestBodyValues: {},
            statusCode: 400,
            url: "https://exemple.com",
          }),
        );
      }
      return Promise.resolve({
        stream: simulateReadableStream({
          chunks: [
            { type: "stream-start", warnings: [] },
            { id: "1", type: "text-start" },
            { delta: reply.slice(0, 40), id: "1", type: "text-delta" },
            { delta: reply.slice(40), id: "1", type: "text-delta" },
            { id: "1", type: "text-end" },
            { finishReason: { raw: undefined, unified: finish }, type: "finish", usage },
          ],
        }),
      });
    },
    doGenerate: () =>
      Promise.resolve({
        content: [{ text: reply, type: "text" }],
        finishReason: { raw: undefined, unified: "stop" },
        usage,
        warnings: [],
      }),
  });
  return { describeSchema: false, model };
};

const readLine = (values: Record<string, unknown> = {}) => ({
  catalogName: "",
  category: "plomberie",
  code: "K-102",
  comment: "",
  lineTotal: 720,
  name: "Robinet mélangeur chromé",
  nameSource: "photo",
  piecesPerUnit: 24,
  pricingBasis: "unit",
  printedName: "",
  qty: 20,
  source: 1,
  unit: "carton",
  unitPrice: 1.5,
  unsure: false,
  photoBox: null,
  weightKg: null,
  ...values,
});
const reply = (values: Record<string, unknown> = {}) => ({
  currency: "rmb",
  documentNumber: "PI-2026-07",
  fees: [],
  goodsTotal: 720,
  lines: [readLine()],
  remarks: [],
  supplierName: "Yiwu Sanitary Co.",
  totalCbm: 3.4,
  totalWeightKg: null,
  ...values,
});
const input = documentReadSchema.parse({
  instructions: "Prix à la pièce",
  parts: [
    { label: "devis.pdf, page 1", text: "K-102 20 CTN" },
    {
      image: new File([new Uint8Array([0xff, 0xd8, 0xff])], "page.jpg", { type: "image/jpeg" }),
      label: "Photo, ligne 1",
    },
  ],
});

describe("configuration de l'IA", () => {
  it("chiffre la clé et ne la rend jamais", async () => {
    await saveAiSettings(db, SECRET, {
      apiKey: "sk-tres-secret-1234",
      baseUrl: null,
      model: "claude-opus-5-5",
      provider: "anthropic",
    });
    const status = await getAiStatus(db);
    expect(status).toMatchObject({ configured: true, hasKey: true, keyHint: "1234" });
    expect(JSON.stringify(status)).not.toContain("tres-secret");
    const [row] = await db.select().from(aiSettings);
    expect(row?.encryptedKey).not.toContain("tres-secret");
    await expect(resolveModel(db, SECRET)).resolves.toMatchObject({ describeSchema: false });
    await expect(resolveModel(db, `${SECRET}-autre`)).rejects.toThrow("ressaisissez-la");
  });

  it("garde la clé du même fournisseur, l'oublie en changeant", async () => {
    const settings = { baseUrl: null, model: "m" };
    await saveAiSettings(db, SECRET, { ...settings, apiKey: "cle-openai", provider: "openai" });
    await saveAiSettings(db, SECRET, { ...settings, apiKey: null, provider: "openai" });
    expect((await getAiStatus(db)).hasKey).toBe(true);
    await expect(
      saveAiSettings(db, SECRET, { ...settings, apiKey: null, provider: "moonshot" }),
    ).rejects.toThrow("Indiquez la clé d'API Moonshot (Kimi)");
    await saveAiSettings(db, SECRET, { ...settings, apiKey: null, provider: "ollama" });
    expect(await getAiStatus(db)).toMatchObject({ configured: true, hasKey: false });
    await removeAiSettings(db);
    expect((await getAiStatus(db)).configured).toBe(false);
  });

  it("sait se connecter à chaque fournisseur du catalogue", () => {
    for (const provider of AI_PROVIDERS) {
      expect(AI_TRANSPORTS).toContain(AI_PROVIDER_PRESETS[provider].transport);
      const model = buildModel({
        apiKey: "cle",
        baseUrl: "https://exemple.com/v1",
        model: "un-modele",
        provider,
      });
      expect(typeof model === "string" ? model : model.modelId).toBe("un-modele");
    }
  });

  it("liste les modèles avec la clé saisie", async () => {
    const calls: { headers: unknown; url: string }[] = [];
    const fetchFn = ((url: string, init?: RequestInit) => {
      calls.push({ headers: init?.headers, url });
      return Promise.resolve(Response.json({ data: [{ id: "glm-b" }, { id: "glm-a" }] }));
    }) as typeof fetch;
    const models = await listAiModels(
      db,
      SECRET,
      { apiKey: "cle", baseUrl: null, provider: "zhipu" },
      fetchFn,
    );
    expect(models).toEqual(["glm-a", "glm-b"]);
    expect(calls[0]).toEqual({
      headers: { authorization: "Bearer cle" },
      url: "https://open.bigmodel.cn/api/paas/v4/models",
    });
  });

  it("repère un modèle qui ne lit pas les images", async () => {
    expect(await testAi(fakeModel("4729").model)).toEqual({ readsImages: true, reply: "4729" });
    expect((await testAi(fakeModel("Je ne vois pas d'image.").model)).readsImages).toBe(false);
  });
});

describe("lecture de documents", () => {
  it("envoie textes, images et catalogue, et rend des lignes vérifiées", async () => {
    await createProduct(db, {
      alertThreshold: 0,
      category: "Plomberie",
      name: "Seau 10 L",
      notes: null,
      reference: null,
      referencePriceRmb: null,
      suggestedSalePriceFcfa: null,
      unit: "carton",
    });
    const configured = fakeModel(JSON.stringify(reply()));
    const imported = await readDocuments(db, configured, input);
    expect(imported).toMatchObject({
      currency: "rmb",
      documentNumber: "PI-2026-07",
      freightCbm: 3.4,
      supplierName: "Yiwu Sanitary Co.",
    });
    // 20 × 24 × 1,5 = 720 : le total imprimé montre que le prix est celui d'une pièce.
    expect(imported.lines[0]).toMatchObject({
      // L'écriture du catalogue l'emporte sur celle de l'IA.
      category: "Plomberie",
      name: "Robinet mélangeur chromé",
      nameSource: "photo",
      pricingBasis: "piece",
      sourceIndex: 0,
      supplierCode: "K-102",
    });

    const [call] = configured.model.doStreamCalls;
    const user = call?.prompt.find((message) => message.role === "user");
    const content = user?.role === "user" ? user.content : [];
    expect(content.filter((part) => part.type === "file")).toHaveLength(1);
    const sentText = JSON.stringify(content.filter((part) => part.type === "text"));
    expect(sentText).toContain("K-102 20 CTN");
    expect(sentText).toContain("Seau 10 L");
    expect(sentText).toContain("- Plomberie (ex. Seau 10 L)");
    expect(sentText).toContain("Prix à la pièce");
  });

  it("récupère un JSON entouré de texte", async () => {
    const wrapped = `Voici :\n\`\`\`json\n${JSON.stringify(reply())}\n\`\`\`\nBonne journée`;
    expect((await readDocuments(db, fakeModel(wrapped), input)).lines).toHaveLength(1);
    expect(parseLooseJson("{ pas du json }")).toBeNull();
  });

  it("explique un document sans article et une réponse inexploitable", async () => {
    const empty = JSON.stringify(reply({ lines: [], remarks: ["C'est une photo de paysage."] }));
    await expect(readDocuments(db, fakeModel(empty), input)).rejects.toThrow(
      "Aucun article trouvé dans ces documents. C'est une photo de paysage.",
    );
    await expect(readDocuments(db, fakeModel("désolé"), input)).rejects.toThrow("inexploitable");
    const cut = fakeModel(JSON.stringify(reply()).slice(0, 90), { finish: "length" });
    await expect(readDocuments(db, cut, input)).rejects.toThrow("importez moins de pages");
  });

  it("recommence sans plafond quand le modèle refuse la longueur demandée", async () => {
    const strict = fakeModel(JSON.stringify(reply()), { maxTokensRefused: true });
    expect((await readDocuments(db, strict, input)).lines).toHaveLength(1);
    expect(strict.model.doStreamCalls.map((call) => call.maxOutputTokens)).toEqual([
      32_000,
      undefined,
    ]);
  });

  it("rend l'erreur du fournisseur et respecte une annulation", async () => {
    const refused = new MockLanguageModelV4({
      doStream: () =>
        Promise.reject(
          new APICallError({
            isRetryable: false,
            message: "Invalid API key",
            requestBodyValues: {},
            statusCode: 401,
            url: "https://exemple.com",
          }),
        ),
    });
    await expect(
      readDocuments(db, { describeSchema: false, model: refused }, input),
    ).rejects.toThrow("Le fournisseur d'IA a refusé la demande (401) : Invalid API key");
    await expect(
      readDocuments(db, fakeModel(JSON.stringify(reply())), input, AbortSignal.abort()),
    ).rejects.toThrow();
  });
});
