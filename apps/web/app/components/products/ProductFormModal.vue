<script setup lang="ts">
import { productInputSchema } from "@G-stock/api/schemas/products";
import type { ProductInput } from "@G-stock/api/schemas/products";
import { rmbToFcfa } from "@G-stock/core/currency";
import { formatFcfa } from "@G-stock/core/format";
import { SUGGESTED_UNITS } from "@G-stock/core/labels";
import type { FormSubmitEvent } from "@nuxt/ui";
import { useMutation, useQuery } from "@tanstack/vue-query";
import type { z } from "zod";

import { useSettingsStore } from "~/stores/settings";
import type { ProductDetail, ProductRow } from "~/types/api";
import ResponsiveModal from "~/components/common/ResponsiveModal.vue";
import ProductPhotoField from "~/components/products/ProductPhotoField.vue";

const {
  product = null,
  initial = null,
  initialPhoto = null,
} = defineProps<{
  product?: ProductRow | ProductDetail | null;
  /** Création rapide : valeurs déjà connues (nom tapé, unité, prix de la ligne). */
  initial?: Partial<
    Pick<
      ProductInput,
      | "category"
      | "name"
      | "reference"
      | "unit"
      | "referencePriceRmb"
      | "suggestedSalePriceFcfa"
      | "piecesPerUnit"
    >
  > | null;
  /** Photo déjà trouvée pour l'article (document importé). */
  initialPhoto?: File | null;
}>();
const emit = defineEmits<{ saved: [id: string, name: string] }>();
const open = defineModel<boolean>("open", { required: true });

const { $orpc } = useNuxtApp();
const notify = useNotify();
const invalidateStock = useInvalidateStock();
const settingsStore = useSettingsStore();

// Les champs texte restent des chaînes dans le formulaire ; le schéma convertit "" en null.
type ProductFormState = Omit<ProductInput, "category" | "notes" | "reference"> & {
  category: string;
  notes: string;
  reference: string;
};

const unitItems: string[] = [...SUGGESTED_UNITS];

const emptyState = (): ProductFormState => ({
  alertThreshold: 0,
  category: "",
  name: "",
  notes: "",
  piecesPerUnit: null,
  reference: "",
  referencePriceRmb: null,
  suggestedSalePriceFcfa: null,
  unit: "unité",
});

const state = reactive<ProductFormState>(emptyState());
const isEdit = computed(() => product !== null);
/** `undefined` : photo inchangée ; `null` : à retirer. */
const photo = ref<File | null>();

watch(open, async (isOpen) => {
  if (!isOpen) {
    return;
  }
  photo.value = product ? undefined : (initialPhoto ?? undefined);
  await settingsStore.load();
  Object.assign(
    state,
    product
      ? {
          alertThreshold: product.alertThreshold,
          category: product.category ?? "",
          name: product.name,
          notes: product.notes ?? "",
          piecesPerUnit: product.piecesPerUnit,
          reference: product.reference ?? "",
          referencePriceRmb: product.referencePriceRmb,
          suggestedSalePriceFcfa: product.suggestedSalePriceFcfa,
          unit: product.unit,
        }
      : { ...emptyState(), ...initial },
  );
});

const categories = useQuery(
  computed(() => ({ ...$orpc.products.categories.queryOptions(), enabled: open.value })),
);

const referencePriceFcfa = computed(() =>
  state.referencePriceRmb ? rmbToFcfa(state.referencePriceRmb, settingsStore.rates) : null,
);

const createMutation = useMutation($orpc.products.create.mutationOptions());
const updateMutation = useMutation($orpc.products.update.mutationOptions());
const setPhotoMutation = useMutation($orpc.products.setPhoto.mutationOptions());
const removePhotoMutation = useMutation($orpc.products.removePhoto.mutationOptions());
const saving = computed(
  () =>
    createMutation.isPending.value ||
    updateMutation.isPending.value ||
    setPhotoMutation.isPending.value ||
    removePhotoMutation.isPending.value,
);

/** Le produit est déjà enregistré : une photo refusée ne doit pas faire croire le contraire. */
const savePhoto = async (id: string) => {
  try {
    if (photo.value) {
      await setPhotoMutation.mutateAsync({ id, photo: photo.value });
    } else if (photo.value === null && product?.imageVersion) {
      await removePhotoMutation.mutateAsync({ id });
    }
  } catch (error) {
    notify.error("Produit enregistré, mais pas sa photo", error);
  }
};

const onSubmit = async (event: FormSubmitEvent<z.output<typeof productInputSchema>>) => {
  try {
    const saved = product
      ? await updateMutation.mutateAsync({ ...event.data, id: product.id })
      : await createMutation.mutateAsync(event.data);
    await savePhoto(saved.id);
    await invalidateStock();
    notify.success(product ? "Produit mis à jour" : "Produit créé", saved.name);
    open.value = false;
    emit("saved", saved.id, saved.name);
  } catch (error) {
    notify.error("Enregistrement impossible", error);
  }
};
</script>

<template>
  <ResponsiveModal
    v-model:open="open"
    :title="isEdit ? 'Modifier le produit' : 'Nouveau produit'"
    description="Informations générales et seuil d'alerte de stock."
  >
    <template #body>
      <UForm
        id="product-form"
        :schema="productInputSchema"
        :state="state"
        class="grid gap-4 sm:grid-cols-2"
        @submit="onSubmit"
      >
        <UFormField label="Photo" class="sm:col-span-2">
          <ProductPhotoField
            v-model="photo"
            :saved-url="productPhotoUrl(product?.id, product?.imageVersion)"
          />
        </UFormField>

        <UFormField label="Nom" name="name" required class="sm:col-span-2">
          <UInput
            v-model="state.name"
            placeholder="Ex. : Tissu wax 6 yards"
            class="w-full"
            autofocus
          />
        </UFormField>

        <UFormField label="Référence" name="reference">
          <UInput
            v-model="state.reference"
            placeholder="Code interne (facultatif)"
            class="w-full"
          />
        </UFormField>

        <UFormField label="Catégorie" name="category">
          <UInputMenu
            v-model="state.category"
            mode="autocomplete"
            :items="categories.data.value ?? []"
            placeholder="Choisir ou saisir"
            class="w-full"
          />
        </UFormField>

        <UFormField label="Unité" name="unit" required>
          <UInputMenu
            v-model="state.unit"
            mode="autocomplete"
            :items="unitItems"
            placeholder="unité, rouleau, kg…"
            class="w-full"
          />
        </UFormField>

        <UFormField
          label="Seuil d'alerte"
          name="alertThreshold"
          help="Alerte « stock bas » à partir de cette quantité."
        >
          <UInputNumber
            v-model="state.alertThreshold"
            :format-options="QUANTITY_FORMAT"
            :min="0"
            :step="1"
            class="w-full"
          />
        </UFormField>

        <UFormField label="Prix d'achat de référence" name="referencePriceRmb">
          <UInputNumber
            v-model="state.referencePriceRmb"
            :min="0"
            :step="0.5"
            :format-options="RMB_FORMAT"
            placeholder="Facultatif"
            class="w-full"
          />
          <template #help>
            <span v-if="referencePriceFcfa">≈ {{ formatFcfa(referencePriceFcfa) }} hors frais</span>
            <span v-else>Prix fournisseur indicatif, hors transport.</span>
          </template>
        </UFormField>

        <UFormField label="Prix de vente conseillé" name="suggestedSalePriceFcfa">
          <UInputNumber
            v-model="state.suggestedSalePriceFcfa"
            :min="0"
            :step="500"
            :format-options="FCFA_FORMAT"
            placeholder="Facultatif"
            class="w-full"
          />
        </UFormField>

        <UFormField
          :label="`Pièces par ${state.unit || 'unité'}`"
          name="piecesPerUnit"
          help="Pour ouvrir un carton et vendre au détail, ex. 5 fils de galva par carton."
          class="sm:col-span-2"
        >
          <UInputNumber
            :model-value="state.piecesPerUnit ?? undefined"
            :format-options="INTEGER_FORMAT"
            :min="0"
            :step="1"
            placeholder="Facultatif"
            class="w-full sm:w-48"
            @update:model-value="state.piecesPerUnit = $event || null"
          />
        </UFormField>

        <UFormField label="Notes" name="notes" class="sm:col-span-2">
          <UTextarea v-model="state.notes" :rows="2" autoresize class="w-full" />
        </UFormField>
      </UForm>
    </template>

    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton color="neutral" variant="ghost" label="Annuler" @click="open = false" />
        <UButton
          type="submit"
          form="product-form"
          :label="isEdit ? 'Enregistrer' : 'Créer le produit'"
          :loading="saving"
        />
      </div>
    </template>
  </ResponsiveModal>
</template>
