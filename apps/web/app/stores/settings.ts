import type { AppSettings } from "@G-stock/api/schemas/settings";
import { DEFAULT_EXCHANGE_RATES } from "@G-stock/core/currency";
import type { ExchangeRates } from "@G-stock/core/currency";
import { defineStore } from "pinia";

/** 598 ÷ 7,2 : le taux direct proposé tant que les réglages ne sont pas chargés. */
const DEFAULT_DIRECT_RATE = 83.06;

/** Réglages de l'application (taux de change…), chargés une fois et partagés par tous les écrans. */
export const useSettingsStore = defineStore("settings", () => {
  const { $orpc } = useNuxtApp();

  const settings = ref<AppSettings | null>(null);
  const loading = ref(false);
  const error = ref<Error | null>(null);

  const rates = computed<ExchangeRates>(() =>
    settings.value
      ? {
          fcfaPerRmb: settings.value.rmbConversion === "direct" ? settings.value.fcfaPerRmb : null,
          fcfaPerUsd: settings.value.fcfaPerUsd,
          rmbPerUsd: settings.value.rmbPerUsd,
        }
      : DEFAULT_EXCHANGE_RATES,
  );

  /** Taux direct enregistré, même si la conversion passe aujourd'hui par le dollar. */
  const directRmbRate = computed(() => settings.value?.fcfaPerRmb ?? DEFAULT_DIRECT_RATE);

  // Un seul chargement à la fois : les appels simultanés attendent le même.
  let pending: Promise<void> | null = null;

  const fetchSettings = async () => {
    loading.value = true;
    try {
      settings.value = await $orpc.settings.get.call();
      error.value = null;
    } catch (error_) {
      // Les écrans restent utilisables avec les taux par défaut.
      error.value = error_ instanceof Error ? error_ : new Error("Réglages indisponibles");
    } finally {
      loading.value = false;
      pending = null;
    }
  };

  const load = async (force = false) => {
    if (settings.value && !force) {
      return;
    }
    pending ??= fetchSettings();
    await pending;
  };

  const save = async (input: AppSettings) => {
    settings.value = await $orpc.settings.update.call(input);
  };

  return { directRmbRate, error, load, loading, rates, save, settings };
});
