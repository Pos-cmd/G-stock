<script setup lang="ts">
import { fcfaPerUnit } from "@G-stock/core/currency";
import { RMB_CONVERSIONS } from "@G-stock/core/enums";
import type { FeeCurrency, RmbConversion } from "@G-stock/core/enums";
import { formatExchangeRate } from "@G-stock/core/format";
import { RMB_CONVERSION_LABELS } from "@G-stock/core/labels";

import { useSettingsStore } from "~/stores/settings";

/**
 * Taux de change d'une simulation ou d'une commande. Le RMB se convertit au choix par le dollar
 * (deux taux) ou directement en FCFA (un taux) ; seuls les taux utiles aux devises employées sont
 * affichés.
 */
const {
  currencies,
  hint,
  namePrefix = "",
} = defineProps<{
  /** Devises employées : prix fournisseur et frais. */
  currencies: readonly FeeCurrency[];
  hint?: string;
  /** Chemin des taux dans le formulaire (« data.rates. »). */
  namePrefix?: string;
}>();
const rmbPerUsd = defineModel<number>("rmbPerUsd", { required: true });
const fcfaPerUsd = defineModel<number>("fcfaPerUsd", { required: true });
/** Taux direct ; `null` : le RMB passe par le dollar. */
const fcfaPerRmb = defineModel<number | null>("fcfaPerRmb", { required: true });

const settingsStore = useSettingsStore();

const usesRmb = computed(() => currencies.includes("rmb"));
const isDirect = computed(() => fcfaPerRmb.value !== null);
const showsRmbPerUsd = computed(() => usesRmb.value && !isDirect.value);
const showsFcfaPerUsd = computed(() => currencies.includes("usd") || showsRmbPerUsd.value);

const conversionItems = RMB_CONVERSIONS.map((value) => ({
  label: RMB_CONVERSION_LABELS[value],
  value,
}));
/** Taux direct saisi, retrouvé si l'on revient à la conversion directe. */
const lastDirectRate = ref<number | null>(null);
const conversion = computed<RmbConversion>({
  get: () => (isDirect.value ? "direct" : "usd"),
  set: (value) => {
    if (value === "direct") {
      fcfaPerRmb.value = lastDirectRate.value || settingsStore.directRmbRate;
      return;
    }
    lastDirectRate.value = fcfaPerRmb.value;
    fcfaPerRmb.value = null;
  },
});

/** Un champ vidé vaut zéro, refusé à l'enregistrement : vide, il changerait de conversion. */
const onDirectRateChange = (value: number | null | undefined) => {
  fcfaPerRmb.value = value ?? 0;
};

// Un taux masqué reste enregistré : vidé avant d'être masqué, il bloquerait l'enregistrement sans
// que l'on voie pourquoi.
watchEffect(() => {
  const { rates } = settingsStore;
  if (!showsRmbPerUsd.value && !(rmbPerUsd.value > 0)) {
    rmbPerUsd.value = rates.rmbPerUsd;
  }
  if (!showsFcfaPerUsd.value && !(fcfaPerUsd.value > 0)) {
    fcfaPerUsd.value = rates.fcfaPerUsd;
  }
  if (!usesRmb.value && fcfaPerRmb.value === 0) {
    fcfaPerRmb.value = settingsStore.directRmbRate;
  }
});

const viaDollarRate = computed(() =>
  showsRmbPerUsd.value && rmbPerUsd.value > 0 && fcfaPerUsd.value > 0
    ? fcfaPerUnit("rmb", { fcfaPerUsd: fcfaPerUsd.value, rmbPerUsd: rmbPerUsd.value })
    : null,
);

const differsFromSettings = computed(() => {
  const { rates } = settingsStore;
  return (
    (usesRmb.value && (rates.fcfaPerRmb ?? null) !== fcfaPerRmb.value) ||
    (showsRmbPerUsd.value && rates.rmbPerUsd !== rmbPerUsd.value) ||
    (showsFcfaPerUsd.value && rates.fcfaPerUsd !== fcfaPerUsd.value)
  );
});
const useSettingsRates = () => {
  const { rates } = settingsStore;
  rmbPerUsd.value = rates.rmbPerUsd;
  fcfaPerUsd.value = rates.fcfaPerUsd;
  fcfaPerRmb.value = rates.fcfaPerRmb ?? null;
};
</script>

<template>
  <div class="space-y-3">
    <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <UFormField v-if="usesRmb" label="Conversion du RMB" class="sm:col-span-2">
        <URadioGroup
          v-model="conversion"
          :items="conversionItems"
          orientation="horizontal"
          :ui="{ fieldset: 'gap-x-6 pt-1.5' }"
        />
      </UFormField>
      <UFormField
        v-if="usesRmb && isDirect"
        label="Taux FCFA pour 1 RMB"
        :name="`${namePrefix}fcfaPerRmb`"
        required
      >
        <UInputNumber
          :model-value="fcfaPerRmb"
          :min="0"
          :step="0.5"
          :format-options="FCFA_RATE_FORMAT"
          class="w-full"
          @update:model-value="onDirectRateChange"
        />
      </UFormField>
      <UFormField
        v-if="showsRmbPerUsd"
        label="Taux RMB pour 1 $"
        :name="`${namePrefix}rmbPerUsd`"
        required
      >
        <UInputNumber
          v-model="rmbPerUsd"
          :min="0"
          :step="0.01"
          :format-options="RMB_RATE_FORMAT"
          class="w-full"
        />
      </UFormField>
      <UFormField
        v-if="showsFcfaPerUsd"
        label="Taux FCFA pour 1 $"
        :name="`${namePrefix}fcfaPerUsd`"
        required
      >
        <UInputNumber
          v-model="fcfaPerUsd"
          :min="0"
          :step="1"
          :format-options="FCFA_RATE_FORMAT"
          class="w-full"
        />
      </UFormField>
    </div>
    <p class="text-muted text-xs">
      <template v-if="viaDollarRate !== null">
        Soit 1 RMB = {{ formatExchangeRate(viaDollarRate) }} FCFA.
      </template>
      {{ hint }}
      <ULink
        v-if="differsFromSettings"
        as="button"
        type="button"
        class="text-primary font-medium"
        @click="useSettingsRates"
      >
        Reprendre les taux des paramètres
      </ULink>
    </p>
  </div>
</template>
