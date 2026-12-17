<script setup lang="ts">
import {
  AI_PROVIDER_GROUPS,
  AI_PROVIDER_GROUP_LABELS,
  AI_PROVIDER_PRESETS,
} from "@G-stock/core/ai-providers";
import { AI_PROVIDERS } from "@G-stock/core/enums";
import type { AiProvider } from "@G-stock/core/enums";
import { useMutation, useQuery, useQueryClient } from "@tanstack/vue-query";

/**
 * Assistance IA avec la clé de l'utilisateur : un fournisseur du catalogue (international,
 * chinois, passerelle ou local), son adresse, et le modèle choisi dans la liste qu'il propose. La
 * clé est chiffrée sur ce PC et n'est jamais réaffichée.
 */
const icons = useIcons();
const notify = useNotify();
const queryClient = useQueryClient();
const { $orpc } = useNuxtApp();
const status = useQuery($orpc.ai.status.queryOptions());

const DEFAULT_PROVIDER: AiProvider = "anthropic";
const providerDefaults = (provider: AiProvider) => ({
  apiKey: "",
  baseUrl: AI_PROVIDER_PRESETS[provider].baseUrl ?? "",
  model: AI_PROVIDER_PRESETS[provider].suggestedModel ?? "",
  provider,
});

const state = reactive(providerDefaults(DEFAULT_PROVIDER));
const models = ref<string[]>([]);
watch(
  () => status.data.value,
  (current) => {
    if (current?.provider) {
      const defaults = providerDefaults(current.provider);
      Object.assign(state, {
        ...defaults,
        baseUrl: current.baseUrl ?? defaults.baseUrl,
        model: current.model ?? "",
      });
    }
  },
  { immediate: true },
);
const preset = computed(() => AI_PROVIDER_PRESETS[state.provider]);
const selectProvider = (provider: AiProvider) => {
  Object.assign(state, providerDefaults(provider));
  models.value = [];
};

const providerItems = AI_PROVIDER_GROUPS.map((group) => [
  { label: AI_PROVIDER_GROUP_LABELS[group], type: "label" as const },
  ...AI_PROVIDERS.filter((id) => AI_PROVIDER_PRESETS[id].group === group).map((id) => ({
    label: AI_PROVIDER_PRESETS[id].label,
    value: id,
  })),
]);
const keyPlaceholder = computed(() => {
  const current = status.data.value;
  if (current?.hasKey && current.provider === state.provider) {
    return `Clé enregistrée (…${current.keyHint}) : laisser vide pour la garder`;
  }
  return preset.value.keyRequired ? "Collez votre clé d'API" : "Facultative";
});
/** Pour le serveur : adresse vide = celle du catalogue. */
const payload = () => {
  const baseUrl = state.baseUrl.trim();
  return { ...state, baseUrl: baseUrl === (preset.value.baseUrl ?? "") ? null : baseUrl };
};

const refreshStatus = () => queryClient.invalidateQueries({ queryKey: $orpc.ai.key() });
const onError = (title: string) => (error: Error) => {
  notify.error(title, error);
};
const save = useMutation(
  $orpc.ai.save.mutationOptions({
    onError: onError("Enregistrement impossible"),
    onSuccess: async () => {
      await refreshStatus();
      notify.success("Assistance IA enregistrée", "Vérifiez-la avec « Tester ».");
    },
  }),
);
const list = useMutation(
  $orpc.ai.listModels.mutationOptions({
    onError: onError("Modèles introuvables"),
    onSuccess: (found) => {
      models.value = found;
      notify.success(
        `${found.length} modèle${found.length > 1 ? "s" : ""} proposé${found.length > 1 ? "s" : ""}`,
        "Choisissez-en un dans le champ Modèle.",
      );
    },
  }),
);
/** Résultat du dernier essai, gardé à l'écran : un modèle aveugle doit se voir. */
const testResult = ref<{ readsImages: boolean; reply: string } | null>(null);
const test = useMutation(
  $orpc.ai.test.mutationOptions({
    onError: onError("L'IA ne répond pas"),
    onSuccess: (result) => {
      testResult.value = result;
    },
  }),
);
const remove = useMutation(
  $orpc.ai.remove.mutationOptions({
    onError: onError("Désactivation impossible"),
    onSuccess: async () => {
      testResult.value = null;
      await refreshStatus();
      notify.success("Assistance IA désactivée");
    },
  }),
);
watch(
  () => [status.data.value?.provider, status.data.value?.model],
  () => {
    testResult.value = null;
  },
);
</script>

<template>
  <UPageCard
    id="ia"
    title="Assistance IA"
    description="Facultative : elle lit vos devis (PDF, photos, Excel) pour remplir une simulation ou une commande. Vous utilisez votre propre compte chez le fournisseur de votre choix ; les documents que vous importez lui sont envoyés. La clé est chiffrée et jamais réaffichée."
    variant="subtle"
  >
    <div class="grid gap-4 sm:grid-cols-2">
      <UFormField label="Fournisseur" :help="preset.hint ?? undefined" class="sm:col-span-2">
        <USelect
          :model-value="state.provider"
          :items="providerItems"
          class="w-full sm:w-96"
          @update:model-value="selectProvider($event as AiProvider)"
        />
      </UFormField>
      <UFormField label="Clé d'API" :required="preset.keyRequired" class="sm:col-span-2">
        <UInput
          v-model="state.apiKey"
          type="password"
          autocomplete="off"
          :placeholder="keyPlaceholder"
          class="w-full"
        />
      </UFormField>
      <UFormField
        label="Adresse de l'API"
        help="Préremplie ; à changer pour une autre région."
        :required="!preset.baseUrl"
        class="sm:col-span-2"
      >
        <UInput
          v-model="state.baseUrl"
          :placeholder="preset.baseUrl ?? 'https://exemple.com/v1'"
          class="w-full"
        />
      </UFormField>
      <UFormField
        label="Modèle"
        help="Il doit savoir lire les images. Listez ceux du fournisseur pour choisir."
        required
        class="sm:col-span-2"
      >
        <div class="flex flex-wrap gap-2">
          <UInputMenu
            v-model="state.model"
            mode="autocomplete"
            :items="models"
            placeholder="Identifiant du modèle"
            class="min-w-64 flex-1"
          />
          <UButton
            label="Lister les modèles"
            color="neutral"
            variant="outline"
            :loading="list.isPending.value"
            @click="
              list.mutate({
                apiKey: state.apiKey,
                baseUrl: payload().baseUrl,
                provider: state.provider,
              })
            "
          />
        </div>
      </UFormField>
    </div>

    <UAlert
      v-if="testResult"
      :color="testResult.readsImages ? 'success' : 'warning'"
      variant="subtle"
      :icon="testResult.readsImages ? icons.success : icons.warning"
      :title="
        testResult.readsImages
          ? 'L\'IA répond et lit les images'
          : 'L\'IA répond, mais ne lit pas les images'
      "
      :description="
        testResult.readsImages
          ? undefined
          : `Choisissez un modèle qui accepte les images, sinon photos et PDF numérisés ne seront pas lus. Réponse reçue : « ${testResult.reply || 'vide'} »`
      "
    />

    <div class="flex flex-wrap items-center justify-between gap-2">
      <UBadge
        :color="status.data.value?.configured ? 'success' : 'neutral'"
        variant="subtle"
        :label="
          status.data.value?.configured && status.data.value.provider
            ? `Active · ${AI_PROVIDER_PRESETS[status.data.value.provider].label} · ${status.data.value.model}`
            : 'Non configurée'
        "
      />
      <div class="flex flex-wrap gap-2">
        <template v-if="status.data.value?.configured">
          <UButton
            label="Désactiver"
            color="neutral"
            variant="ghost"
            :loading="remove.isPending.value"
            @click="remove.mutate({})"
          />
          <UButton
            :icon="icons.ai"
            label="Tester"
            color="neutral"
            variant="outline"
            :loading="test.isPending.value"
            @click="test.mutate({})"
          />
        </template>
        <UButton
          :icon="icons.save"
          label="Enregistrer l'IA"
          :disabled="!state.model.trim()"
          :loading="save.isPending.value"
          @click="save.mutate(payload())"
        />
      </div>
    </div>
  </UPageCard>
</template>
