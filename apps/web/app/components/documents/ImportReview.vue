<script setup lang="ts">
import {
  IMPORT_ISSUE_LABELS,
  IMPORT_NAME_SOURCE_LABELS,
  distinctProductName,
  importedLineAmount,
  importedLineIssues,
  isSameTotal,
  withCatalogProduct,
  withoutCatalogProduct,
} from "@G-stock/core/document-import";
import type {
  CatalogMatchReason,
  ImportNameSource,
  ImportedDocument,
} from "@G-stock/core/document-import";
import { normalizeLabel } from "@G-stock/core/comparison";
import { PURCHASE_CURRENCIES } from "@G-stock/core/enums";
import type { PurchaseCurrency } from "@G-stock/core/enums";
import { formatCurrency } from "@G-stock/core/format";
import {
  FEE_CURRENCY_LABELS,
  PRICING_BASIS_LABELS,
  PURCHASE_CURRENCY_LABELS,
  SUGGESTED_UNITS,
} from "@G-stock/core/labels";

import DocumentPreview from "~/components/documents/DocumentPreview.vue";
import ProductPhoto from "~/components/products/ProductPhoto.vue";
import type { ProductRow } from "~/types/api";
import type {
  ExistingProductMode,
  ImportTarget,
  ReviewFee,
  ReviewLine,
} from "~/utils/documentImport";
import type { DocumentPart } from "~/utils/documentParts";

/** Relecture d'un document lu par l'IA : le document à côté, les lignes corrigeables. */
const { document, parts, products, target } = defineProps<{
  target: ImportTarget;
  document: ImportedDocument;
  parts: readonly DocumentPart[];
  products: readonly ProductRow[];
}>();
const currency = defineModel<PurchaseCurrency | undefined>("currency", { required: true });
const lines = defineModel<ReviewLine[]>("lines", { required: true });
const fees = defineModel<ReviewFee[]>("fees", { required: true });
/** Articles déjà au catalogue : employés d'office, ou confirmés un par un. */
const existingMode = defineModel<ExistingProductMode>("existingMode", { required: true });
const createsProducts = defineModel<boolean>("createsProducts", { required: true });
const savesPhotos = defineModel<boolean>("savesPhotos", { required: true });

const icons = useIcons();

const activePart = ref(0);
const showSource = (line: ReviewLine) => {
  if (line.sourceIndex !== null && line.sourceIndex < parts.length) {
    activePart.value = line.sourceIndex;
  }
};

const currencyItems = PURCHASE_CURRENCIES.map((value) => ({
  label: PURCHASE_CURRENCY_LABELS[value],
  value,
}));
const basisItems = Object.entries(PRICING_BASIS_LABELS).map(([value, label]) => ({
  label,
  value,
}));
const unitItems: string[] = [...SUGGESTED_UNITS];
const productNames = computed(() => products.map((product) => product.name));
const showWeight = computed(() =>
  lines.value.some((line) => line.pricingBasis === "weight" || line.weightTons),
);

/** Un nom identique à un produit du catalogue s'y rattache, comme dans la simulation. */
const onNameChange = (line: ReviewLine) => {
  const name = line.name.trim().toLowerCase();
  const product = products.find((item) => item.name.toLowerCase() === name);
  if (product) {
    Object.assign(line, withCatalogProduct(line, product));
  } else if (line.productId) {
    Object.assign(line, withoutCatalogProduct(line, line.name));
  }
  line.decided = true;
};

// Article déjà au catalogue
const MATCH_LABELS: Record<CatalogMatchReason, string> = {
  ai: "reconnu par l'IA",
  code: "même code",
  name: "même nom",
};
const existingModeItems = [
  { label: "Les utiliser directement", value: "use" },
  { label: "Me demander pour chacun", value: "ask" },
];
const isWaiting = (line: ReviewLine) => line.match !== null && !line.productId && !line.decided;
const useExisting = (line: ReviewLine) => {
  if (line.match) {
    Object.assign(line, withCatalogProduct(line, line.match.product), { decided: true });
  }
};
/** Article à part : son nom doit être libre, un nom de produit est unique. */
const keepSeparate = (line: ReviewLine) => {
  const taken = new Set(
    [
      ...products.map((product) => product.name),
      ...lines.value.filter((other) => other.key !== line.key).map((other) => other.name),
    ].map(normalizeLabel),
  );
  const name = distinctProductName(line.proposedName, line.supplierCode, taken);
  Object.assign(line, withoutCatalogProduct(line, name), { decided: true });
};

// Catégorie : celle d'un produit déjà classé ne se change que sur sa fiche.
const classified = computed(
  () => new Set(products.filter((product) => product.category).map((product) => product.id)),
);
const hasOwnCategory = (line: ReviewLine) =>
  line.productId !== null && classified.value.has(line.productId);
const knownCategories = computed(
  () => new Set(products.flatMap((product) => product.category ?? [])),
);
const categoryItems = computed(() =>
  [
    ...new Set([
      ...knownCategories.value,
      ...lines.value.flatMap((line) => line.category?.trim() || []),
    ]),
  ].toSorted((a, b) => a.localeCompare(b, "fr")),
);

const includedLines = computed(() => lines.value.filter((line) => line.included));
const matchedCount = computed(() => includedLines.value.filter((line) => line.match).length);
const newCount = computed(
  () => includedLines.value.filter((line) => !line.productId && !isWaiting(line)).length,
);
const photoCount = computed(() => includedLines.value.filter((line) => line.photo).length);

const allIncluded = computed({
  get: () => lines.value.every((line) => line.included),
  set: (included) => {
    for (const line of lines.value) {
      line.included = included;
    }
  },
});

const formatAmount = (amount: number) =>
  currency.value ? formatCurrency(amount, currency.value) : amount.toLocaleString("fr-FR");

const computedTotal = computed(() =>
  lines.value.reduce((sum, line) => (line.included ? sum + importedLineAmount(line) : sum), 0),
);
const totalMatches = computed(() =>
  document.printedGoodsTotal === null
    ? null
    : isSameTotal(computedTotal.value, document.printedGoodsTotal),
);
/** Un nom deviné ou traduit se vérifie ; un code seul demande un vrai nom. */
const NAME_SOURCE_CLASSES: Record<ImportNameSource, string> = {
  code: "text-warning font-medium",
  photo: "text-info",
  printed: "text-dimmed",
  translated: "text-info",
};
const supplier = computed(() =>
  [document.supplierName, document.documentNumber].filter(Boolean).join(" · "),
);
</script>

<template>
  <div
    class="grid gap-5 lg:h-full lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_25rem] 2xl:grid-cols-[minmax(0,1fr)_32rem]"
  >
    <div class="min-w-0 space-y-4 lg:overflow-y-auto lg:pe-1">
      <div class="flex flex-wrap items-end gap-x-6 gap-y-3">
        <UFormField label="Devise du document" :error="currency ? undefined : 'À choisir'">
          <USelect
            v-model="currency"
            :items="currencyItems"
            placeholder="Choisir la devise"
            class="w-44"
          />
        </UFormField>
        <div class="text-sm">
          <p class="text-muted text-xs">Fournisseur lu</p>
          <p class="text-highlighted">{{ supplier || "—" }}</p>
        </div>
        <div class="text-sm">
          <p class="text-muted text-xs">Total calculé</p>
          <p class="text-highlighted font-semibold tabular-nums">
            {{ formatAmount(computedTotal) }}
          </p>
        </div>
        <div v-if="document.printedGoodsTotal !== null" class="text-sm">
          <p class="text-muted text-xs">Total imprimé</p>
          <p
            class="flex items-center gap-1 font-semibold tabular-nums"
            :class="totalMatches ? 'text-success' : 'text-warning'"
          >
            <UIcon :name="totalMatches ? icons.success : icons.warning" class="size-4" />
            {{ formatAmount(document.printedGoodsTotal) }}
          </p>
        </div>
      </div>

      <UAlert
        v-if="document.remarks.length > 0"
        color="warning"
        variant="subtle"
        :icon="icons.warning"
        title="À vérifier sur le document"
      >
        <template #description>
          <ul class="list-disc ps-4">
            <li v-for="remark in document.remarks" :key="remark">{{ remark }}</li>
          </ul>
        </template>
      </UAlert>

      <div
        class="border-default grid gap-x-6 gap-y-3 rounded-lg border p-3 text-sm sm:grid-cols-2 xl:grid-cols-3"
      >
        <UFormField
          v-if="matchedCount > 0"
          :label="`${matchedCount} article${matchedCount > 1 ? 's' : ''} déjà au catalogue`"
        >
          <USelect v-model="existingMode" :items="existingModeItems" class="w-full" />
        </UFormField>
        <p v-if="target === 'purchase' && newCount > 0" class="text-muted self-center">
          {{ newCount }} article{{ newCount > 1 ? "s" : "" }}
          {{ newCount > 1 ? "nouveaux seront créés" : "nouveau sera créé" }} dans le catalogue : une
          commande n'utilise que des produits du catalogue.
        </p>
        <USwitch
          v-else-if="target === 'simulation' && newCount > 0"
          v-model="createsProducts"
          :label="`Créer les nouveaux produits (${newCount})`"
          description="Sinon, ils le seront si la simulation devient une commande."
        />
        <USwitch
          v-model="savesPhotos"
          :label="`Garder les photos (${photoCount})`"
          description="Ajoutées aux produits qui n'en ont pas encore."
        />
      </div>

      <div class="border-default overflow-x-auto rounded-lg border">
        <table class="w-full min-w-200 text-sm">
          <thead
            class="bg-muted text-muted text-left font-mono text-[11px] tracking-[0.06em] uppercase"
          >
            <tr>
              <th class="w-10 px-3 py-2">
                <UCheckbox v-model="allIncluded" aria-label="Tout reprendre" />
              </th>
              <th class="px-3 py-2 font-medium">Article</th>
              <th class="w-24 px-3 py-2 font-medium">Quantité</th>
              <th class="w-28 px-3 py-2 font-medium">Unité</th>
              <th v-if="showWeight" class="w-24 px-3 py-2 font-medium">Poids (T)</th>
              <th class="w-52 px-3 py-2 font-medium">
                Prix{{ currency ? ` (${FEE_CURRENCY_LABELS[currency]})` : "" }}
              </th>
              <th class="w-32 px-3 py-2 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody class="divide-default divide-y">
            <tr
              v-for="(line, index) in lines"
              :key="line.key"
              class="align-top"
              :class="line.included ? '' : 'opacity-50'"
              @focusin="showSource(line)"
              @click="showSource(line)"
            >
              <td class="px-3 py-4">
                <UCheckbox
                  v-model="line.included"
                  :aria-label="`Reprendre la ligne ${index + 1}`"
                />
              </td>
              <td class="px-3 py-2">
                <div class="flex items-start gap-2">
                  <div v-if="photoCount > 0" class="w-10 shrink-0">
                    <ProductPhoto :name="line.name" :file="line.photo" />
                    <UButton
                      v-if="line.photo"
                      color="neutral"
                      variant="link"
                      size="xs"
                      class="p-0"
                      label="Retirer"
                      :aria-label="`Retirer la photo, ligne ${index + 1}`"
                      @click="line.photo = null"
                    />
                  </div>
                  <div class="min-w-0 flex-1">
                    <UInputMenu
                      v-model="line.name"
                      mode="autocomplete"
                      :items="productNames"
                      placeholder="Nom de l'article"
                      :aria-label="`Nom, ligne ${index + 1}`"
                      class="w-full min-w-56"
                      @update:model-value="onNameChange(line)"
                    />
                    <div class="mt-1 flex items-center gap-2 text-xs">
                      <span class="text-muted shrink-0">Catégorie</span>
                      <span v-if="hasOwnCategory(line)" class="text-highlighted">
                        {{ line.category }}
                      </span>
                      <template v-else>
                        <UInputMenu
                          :model-value="line.category ?? ''"
                          mode="autocomplete"
                          size="xs"
                          :items="categoryItems"
                          placeholder="À classer"
                          :aria-label="`Catégorie, ligne ${index + 1}`"
                          class="w-44"
                          @update:model-value="line.category = $event || null"
                        />
                        <span
                          v-if="line.category && !knownCategories.has(line.category)"
                          class="text-info"
                        >
                          nouvelle
                        </span>
                      </template>
                    </div>
                    <p class="mt-1 flex flex-wrap gap-x-2 text-xs">
                      <span v-if="line.productId" class="text-success">
                        Produit du catalogue
                        <template v-if="line.match && line.match.product.id === line.productId">
                          ({{ MATCH_LABELS[line.match.reason] }})
                        </template>
                      </span>
                      <span v-else-if="isWaiting(line)" class="text-warning font-medium">
                        Existe déjà : « {{ line.match?.product.name }} »
                      </span>
                      <span v-else :class="NAME_SOURCE_CLASSES[line.nameSource]">
                        {{ IMPORT_NAME_SOURCE_LABELS[line.nameSource] }}
                      </span>
                      <span v-if="line.supplierCode" class="text-muted">
                        Code {{ line.supplierCode }}
                      </span>
                      <span v-if="line.printedName" class="text-dimmed"
                        >« {{ line.printedName }} »</span
                      >
                    </p>
                    <p v-if="line.match && line.included" class="mt-1 flex flex-wrap gap-2">
                      <UButton
                        v-if="!line.productId"
                        size="xs"
                        variant="soft"
                        label="Utiliser ce produit"
                        :title="line.match.product.name"
                        @click="useExisting(line)"
                      />
                      <UButton
                        v-if="line.productId || isWaiting(line)"
                        size="xs"
                        color="neutral"
                        :variant="isWaiting(line) ? 'outline' : 'ghost'"
                        label="Article à part"
                        @click="keepSeparate(line)"
                      />
                    </p>
                    <p v-if="line.comment" class="text-muted text-xs">{{ line.comment }}</p>
                    <p
                      v-if="line.included && (line.unsure || importedLineIssues(line).length > 0)"
                      class="text-warning flex flex-wrap gap-x-2 text-xs font-medium"
                    >
                      <span v-if="line.unsure">Lecture difficile, à vérifier</span>
                      <span v-for="issue in importedLineIssues(line)" :key="issue">
                        {{ IMPORT_ISSUE_LABELS[issue] }}
                      </span>
                    </p>
                  </div>
                </div>
              </td>
              <td class="px-3 py-2">
                <UInputNumber
                  v-model="line.qty"
                  :min="0"
                  :format-options="QUANTITY_FORMAT"
                  :increment="false"
                  :decrement="false"
                  :aria-label="`Quantité, ligne ${index + 1}`"
                  class="w-full"
                />
              </td>
              <td class="px-3 py-2">
                <UInputMenu
                  v-model="line.unit"
                  mode="autocomplete"
                  :items="unitItems"
                  :disabled="Boolean(line.productId)"
                  :aria-label="`Unité, ligne ${index + 1}`"
                  class="w-full"
                />
              </td>
              <td v-if="showWeight" class="px-3 py-2">
                <UInputNumber
                  v-model="line.weightTons"
                  :min="0"
                  :format-options="QUANTITY_FORMAT"
                  :increment="false"
                  :decrement="false"
                  placeholder="—"
                  :aria-label="`Poids en tonnes, ligne ${index + 1}`"
                  class="w-full"
                />
              </td>
              <td class="px-3 py-2">
                <div class="flex gap-1">
                  <UInputNumber
                    v-model="line.unitPrice"
                    :min="0"
                    :format-options="
                      currency ? supplierPriceFormat(currency) : { maximumFractionDigits: 4 }
                    "
                    :increment="false"
                    :decrement="false"
                    :aria-label="`Prix, ligne ${index + 1}`"
                    class="min-w-0 flex-1"
                  />
                  <USelect
                    v-model="line.pricingBasis"
                    :items="basisItems"
                    :aria-label="`Base du prix, ligne ${index + 1}`"
                    class="w-24 shrink-0"
                  />
                </div>
                <div v-if="line.pricingBasis === 'piece'" class="mt-1 flex items-center gap-1">
                  <UInputNumber
                    v-model="line.piecesPerUnit"
                    :min="0"
                    :format-options="QUANTITY_FORMAT"
                    :increment="false"
                    :decrement="false"
                    placeholder="Pièces"
                    :aria-label="`Pièces par ${line.unit || 'unité'}, ligne ${index + 1}`"
                    size="sm"
                    class="w-20 shrink-0"
                  />
                  <span class="text-muted text-xs">pièces / {{ line.unit || "unité" }}</span>
                </div>
              </td>
              <td class="px-3 py-3 text-right tabular-nums">
                {{ formatAmount(importedLineAmount(line)) }}
                <p
                  v-if="
                    line.printedTotal !== null &&
                    !isSameTotal(importedLineAmount(line), line.printedTotal)
                  "
                  class="text-warning text-xs"
                >
                  imprimé : {{ formatAmount(line.printedTotal) }}
                </p>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div
        v-if="fees.length > 0 || document.freightCbm !== null || document.totalWeightKg !== null"
        class="space-y-2"
      >
        <p class="text-highlighted text-sm font-medium">Aussi sur le document</p>
        <UCheckbox
          v-for="fee in fees"
          :key="fee.key"
          v-model="fee.included"
          :label="`${fee.label} : ${formatCurrency(fee.amount, fee.currency)}`"
        />
        <p v-if="document.freightCbm !== null" class="text-muted text-sm">
          Volume : {{ document.freightCbm.toLocaleString("fr-FR") }} CBM, repris pour le fret si
          aucun volume n'est déjà saisi.
        </p>
        <p v-if="document.totalWeightKg !== null" class="text-muted text-sm">
          Poids total : {{ document.totalWeightKg.toLocaleString("fr-FR") }} kg.
        </p>
      </div>
    </div>

    <DocumentPreview
      v-model:active="activePart"
      :parts="parts"
      class="h-[60vh] lg:h-auto lg:min-h-0"
    />
  </div>
</template>
