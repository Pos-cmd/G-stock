import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { resolveMigrationsFolder } from "@G-stock/db/migrate";
import { z } from "zod";

// libsql loads its platform binding by a computed name, which file tracing can't follow
const libsqlRequire = createRequire(import.meta.resolve("libsql"));
const libsqlPackage = z
  .object({
    optionalDependencies: z.record(z.string(), z.string()),
  })
  .parse(libsqlRequire("./package.json"));
const libsqlBindings = Object.keys(libsqlPackage.optionalDependencies).flatMap((name) => {
  try {
    return [libsqlRequire.resolve(name)];
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "MODULE_NOT_FOUND") {
      return [];
    }
    throw error;
  }
});
/** Tables de pdf.js (caractères chinois, polices, images compressées), servies par G-stock. */
const pdfjsRoot = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
const pdfjsAssets = ["cmaps", "iccs", "standard_fonts", "wasm"].map((folder) => ({
  baseURL: `/pdfjs/${folder}`,
  dir: path.join(pdfjsRoot, folder),
}));
const apiReference = {
  path: fileURLToPath(new URL("../../packages/api", import.meta.url)),
};

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  app: {
    head: {
      htmlAttrs: { lang: "fr" },
      link: [{ href: "/favicon.svg", rel: "icon", type: "image/svg+xml" }],
      meta: [
        {
          content:
            "Stock par lots, vraie marge, ventes à crédit et commandes de Chine : la gestion du magasin pour les importateurs.",
          name: "description",
        },
        { content: "#f4f2ef", name: "theme-color" },
      ],
      title: "G-stock — La gestion du magasin pour les importateurs",
    },
  },
  compatibilityDate: "latest",
  css: ["~/assets/css/main.css"],
  devServer: {
    port: 3001,
  },
  devtools: { enabled: true },
  // Application locale à un seul poste : les pages sont rendues dans le navigateur, Nitro ne sert
  // que l'API. Évite les écarts d'hydratation entre un rendu serveur sans données et le client.
  ssr: false,
  experimental: {
    payloadExtraction: "client",
  },
  hooks: {
    "vite:extendConfig"(config, { isClient }) {
      if (!isClient || !config.optimizeDeps) {
        return;
      }
      // Vue Query uses devtools-api 6, whose CommonJS entry needs optimization.
      config.optimizeDeps.exclude = config.optimizeDeps.exclude?.filter(
        (dependency) => dependency !== "@vue/devtools-api",
      );
    },
  },
  icon: {
    // Sans SSR, une icône absente du bundle client est demandée à api.iconify.design : on embarque
    // toutes celles déclarées dans app.config.ts (et leurs équivalents des autres bibliothèques,
    // utils/iconSets.ts) pour que l'application marche hors ligne.
    clientBundle: { scan: { globInclude: ["app/app.config.ts", "app/utils/iconSets.ts"] } },
  },
  modules: ["@varlock/nuxt-integration", "@nuxt/ui", "@pinia/nuxt", "@vueuse/nuxt"],
  nitro: {
    externals: { traceInclude: libsqlBindings },
    publicAssets: pdfjsAssets,
    typescript: {
      tsConfig: { references: [apiReference] },
    },
  },
  runtimeConfig: {
    migrationsFolder: resolveMigrationsFolder(),
  },
  typescript: {
    nodeTsConfig: { references: [apiReference] },
    sharedTsConfig: { references: [apiReference] },
    tsConfig: { references: [apiReference] },
  },
  varlock: {
    ssrInjectMode: "auto-load",
  },
  vite: {
    optimizeDeps: {
      include: [
        "nuxt > @nuxt/devtools > @vue/devtools-core",
        "nuxt > @nuxt/devtools > @vue/devtools-kit",
        "better-auth/vue",
        "zod",
        "@orpc/client",
        "@orpc/client/fetch",
        "@orpc/tanstack-query",
        "@tanstack/vue-query",
        "@tanstack/vue-query > @vue/devtools-api",
        "@tanstack/vue-query-devtools",
      ],
    },
  },
});
