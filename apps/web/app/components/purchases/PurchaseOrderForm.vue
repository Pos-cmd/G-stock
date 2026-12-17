<script setup lang="ts">
import { adviseOrderAllocation } from "@G-stock/core/allocation-advice";
import { uuidv7 } from "@G-stock/core/ids";
import { idSchema } from "@G-stock/api/schemas/common";
import {
  checkWeights,
  purchaseItemSchema,
  purchaseOrderFieldsSchema,
} from "@G-stock/api/schemas/purchases";
import { normalizeLabel } from "@G-stock/core/comparison";
import { PURCHASE_CURRENCIES } from "@G-stock/core/enums";
import type { AllocationMethod, PricingBasis, PurchaseCurrency } from "@G-stock/core/enums";
import { formatCurrency, formatFcfa, formatQty, formatSupplierPrice } from "@G-stock/core/format";
import {
  ALLOCATION_METHOD_LABELS,
  FEE_CURRENCY_LABELS,
  PRICING_BASIS_LABELS,
  PURCHASE_CURRENCY_LABELS,
} from "@G-stock/core/labels";
import {
  amountPerPiece,
  computeLandedCosts,
  feeToFcfa,
  stockQtyFromWeight,
  totalGoodsAmount,
} from "@G-stock/core/purchasing";
import { paidGoodsFcfa } from "@G-stock/core/supplier-payments";
import type { FormSubmitEvent, RadioGroupItem } from "@nuxt/ui";
import { useMutation, useQuery } from "@tanstack/vue-query";
import { z } from "zod";

import DateField from "~/components/common/DateField.vue";
import AttachmentsCard from "~/components/documents/AttachmentsCard.vue";
import DocumentImportModal from "~/components/documents/DocumentImportModal.vue";
import ProductFormModal from "~/components/products/ProductFormModal.vue";
import ProductPhoto from "~/components/products/ProductPhoto.vue";
import AllocationAdvice from "~/components/purchases/AllocationAdvice.vue";
import ExchangeRateFields from "~/components/purchases/ExchangeRateFields.vue";
import PurchaseAllocationComparison from "~/components/purchases/PurchaseAllocationComparison.vue";
import PurchaseCostSummary from "~/components/purchases/PurchaseCostSummary.vue";
import SupplierFormModal from "~/components/purchases/SupplierFormModal.vue";
import { useSettingsStore } from "~/stores/settings";
import type { PurchaseOrderDetail } from "~/types/api";
import type { DocumentImport } from "~/utils/documentImport";

const icons = useIcons();

const {
  formId = "purchase-form",
  order = null,
  supplierId = undefined,
} = defineProps<{
  order?: PurchaseOrderDetail | null;
  formId?: string;
  /** Fournisseur choisi d'avance pour une nouvelle commande (depuis sa fiche). */
  supplierId?: string;
}>();
const emit = defineEmits<{ saved: [id: string] }>();
const dirty = defineModel<boolean>("dirty", { default: false });

const { $orpc } = useNuxtApp();
const notify = useNotify();
const invalidatePurchases = useInvalidatePurchases();
const settingsStore = useSettingsStore();

const formSchema = purchaseOrderFieldsSchema
  .extend({
    items: z
      .array(purchaseItemSchema.extend({ productId: idSchema.optional() }))
      .min(1, "Ajoutez au moins un produit")
      .refine((items) => items.every((item) => item.productId !== undefined), {
        message: "Choisissez un produit sur chaque ligne",
      }),
    notes: z.string().max(1000, "1000 caractères maximum"),
    orderDate: z.iso.date("Date invalide"),
    supplierId: idSchema.optional(),
  })
  .superRefine(checkWeights);
type FormOutput = z.output<typeof formSchema>;

interface LineState {
  key: string;
  productId: string | undefined;
  qty: number;
  trips: number;
  unitPrice: number;
  pricingBasis: PricingBasis;
  weightTons: number | null;
  /** Pièces par unité de stock, pour un prix à la pièce. */
  piecesPerUnit: number | null;
}

const newLine = (line: Partial<Omit<LineState, "key">> = {}): LineState => {
  return {
    key: uuidv7(),
    piecesPerUnit: null,
    pricingBasis: "unit",
    productId: undefined,
    qty: 1,
    trips: 1,
    unitPrice: 0,
    weightTons: null,
    ...line,
  };
};

interface FormState {
  allocationMethod: AllocationMethod;
  currency: PurchaseCurrency;
  /** Taux direct ; `null` : le RMB passe par le dollar. */
  fcfaPerRmb: number | null;
  fcfaPerUsd: number;
  freightCbm: number;
  freightRatePerCbmFcfa: number;
  items: LineState[];
  localTransportFcfa: number;
  notes: string;
  orderDate: string;
  otherFeesFcfa: number;
  rmbPerUsd: number;
  supplierId: string | undefined;
}

const emptyState = (): FormState => ({
  allocationMethod: "proportional",
  currency: "rmb",
  fcfaPerRmb: settingsStore.rates.fcfaPerRmb ?? null,
  fcfaPerUsd: settingsStore.rates.fcfaPerUsd,
  freightCbm: 0,
  freightRatePerCbmFcfa: 0,
  items: [newLine()],
  localTransportFcfa: 0,
  notes: "",
  orderDate: toDateInputValue(),
  otherFeesFcfa: 0,
  rmbPerUsd: settingsStore.rates.rmbPerUsd,
  supplierId,
});

const stateFromOrder = (source: PurchaseOrderDetail): FormState => ({
  allocationMethod: source.allocationMethod,
  currency: source.currency,
  fcfaPerRmb: source.fcfaPerRmb,
  fcfaPerUsd: source.fcfaPerUsd,
  freightCbm: source.freightCbm,
  freightRatePerCbmFcfa: source.freightRatePerCbmFcfa,
  items: source.items.map((item) =>
    newLine({
      piecesPerUnit: item.piecesPerUnit,
      pricingBasis: item.pricingBasis,
      productId: item.productId,
      qty: item.qty,
      trips: item.trips,
      unitPrice: item.unitPrice,
      weightTons: item.weightTons,
    }),
  ),
  localTransportFcfa: source.localTransportFcfa,
  notes: source.notes ?? "",
  orderDate: toDateInputValue(new Date(source.orderDate)),
  otherFeesFcfa: source.otherFeesFcfa,
  rmbPerUsd: source.rmbPerUsd,
  supplierId: source.supplierId ?? undefined,
});

const buildState = (): FormState => (order ? stateFromOrder(order) : emptyState());

const state = reactive<FormState>(buildState());
const snapshot = ref("");
/** Fichiers à joindre quand la commande sera enregistrée. */
const pendingFiles = ref<File[]>([]);

const serialize = () =>
  JSON.stringify({
    ...state,
    items: state.items.map(({ key: _key, ...line }) => line),
  });

const reset = () => {
  Object.assign(state, buildState());
  snapshot.value = serialize();
};

onMounted(async () => {
  if (!order) {
    // Une nouvelle commande part des taux du moment ; ils sont ensuite figés sur la commande.
    await settingsStore.load();
  }
  reset();
  // Saisie commencée dans la grande fenêtre, puis ouverte en pleine page.
  const draft = order ? undefined : takeFormDraft<FormState>("purchase");
  if (draft) {
    Object.assign(state, draft);
    pendingFiles.value = takeDraftFiles("purchase");
  }
});
// Un rafraîchissement (changement de statut…) ne doit pas écraser une saisie en cours.
watch(
  () => order,
  () => {
    if (!dirty.value) {
      reset();
    }
  },
);
watch(
  [state, pendingFiles],
  () => {
    dirty.value =
      snapshot.value !== "" && (pendingFiles.value.length > 0 || serialize() !== snapshot.value);
  },
  { deep: true },
);

// Listes de choix
const products = useQuery($orpc.products.list.queryOptions({ input: {} }));
const suppliers = useQuery($orpc.suppliers.list.queryOptions());

const productsById = computed(() => new Map((products.data.value ?? []).map((p) => [p.id, p])));
const productItems = computed(() =>
  (products.data.value ?? []).map((product) => ({
    label: product.name,
    suffix: product.reference ?? undefined,
    value: product.id,
  })),
);
const supplierItems = computed(() =>
  (suppliers.data.value ?? []).map((supplier) => ({
    label: supplier.name,
    suffix: supplier.country,
    value: supplier.id,
  })),
);

const allocationItems: RadioGroupItem[] = [
  {
    description: "Chaque ligne paie selon son nombre de voyages.",
    label: ALLOCATION_METHOD_LABELS.proportional,
    value: "proportional",
  },
  {
    description: "Les frais sont divisés également entre les lignes.",
    label: ALLOCATION_METHOD_LABELS.equal,
    value: "equal",
  },
  {
    description: "Chaque ligne paie selon son tonnage. Le poids de chaque ligne est requis.",
    label: ALLOCATION_METHOD_LABELS.weight,
    value: "weight",
  },
  {
    description: "Chaque ligne paie selon la valeur de sa marchandise.",
    label: ALLOCATION_METHOD_LABELS.value,
    value: "value",
  },
  {
    description: "Chaque ligne paie selon son nombre de cartons, rouleaux ou sacs.",
    label: ALLOCATION_METHOD_LABELS.quantity,
    value: "quantity",
  },
];

const currencyItems = PURCHASE_CURRENCIES.map((currency) => ({
  label: PURCHASE_CURRENCY_LABELS[currency],
  value: currency,
}));
const currencyLabel = computed(() => FEE_CURRENCY_LABELS[state.currency]);
// Le taux de chaque versement est exprimé dans la devise de la commande.
const currencyLocked = computed(() => (order?.payments.length ?? 0) > 0);

const pricingBasisItems = Object.entries(PRICING_BASIS_LABELS).map(([value, label]) => ({
  label,
  value,
}));

// La colonne Poids n'apparaît que si la commande utilise des tonnages.
const showWeight = computed(
  () =>
    state.allocationMethod === "weight" ||
    state.items.some((line) => line.pricingBasis === "weight" || line.weightTons),
);
const totalWeightTons = computed(() =>
  state.items.reduce((sum, line) => sum + (line.weightTons || 0), 0),
);

// Lignes
/** Le prix de référence d'un produit est en RMB : il ne pré-remplit qu'une commande en RMB. */
const referencePriceOf = (productId: string | undefined) =>
  productId && state.currency === "rmb"
    ? (productsById.value.get(productId)?.referencePriceRmb ?? null)
    : null;

const addLine = (productId?: string) => {
  state.items.push(newLine({ productId, unitPrice: referencePriceOf(productId) ?? 0 }));
};

const removeLine = (key: string) => {
  state.items = state.items.filter((line) => line.key !== key);
};

const onProductChange = (line: LineState) => {
  const reference = referencePriceOf(line.productId);
  if (reference && !line.unitPrice) {
    line.unitPrice = reference;
  }
  const pieces = line.productId ? productsById.value.get(line.productId)?.piecesPerUnit : null;
  if (pieces) {
    line.piecesPerUnit = pieces;
  }
};

/** Prix à la pièce : le nombre de pièces par unité vient du produit, modifiable sur la ligne. */
const onBasisChange = (line: LineState) => {
  if (line.pricingBasis === "piece" && !line.piecesPerUnit && line.productId) {
    line.piecesPerUnit = productsById.value.get(line.productId)?.piecesPerUnit ?? null;
  }
};
const unitOf = (line: LineState) =>
  (line.productId ? productsById.value.get(line.productId)?.unit : undefined) ?? "unité";

/** Produit géré en tonnes ou en kg : la quantité de stock découle du poids. */
const onWeightChange = (line: LineState) => {
  const unit = line.productId ? productsById.value.get(line.productId)?.unit : undefined;
  const qty = unit && line.weightTons ? stockQtyFromWeight(unit, line.weightTons) : null;
  if (qty !== null) {
    line.qty = qty;
  }
};

// Versements déjà faits au fournisseur : la marchandise est comptée à leur taux.
const activePayments = computed(() =>
  (order?.payments ?? []).filter((payment) => !payment.cancelledAt),
);

// Calcul en direct, avec la même fonction que le serveur.
const costItems = computed(() =>
  state.items.map((line) => ({
    piecesPerUnit: line.piecesPerUnit || null,
    pricingBasis: line.pricingBasis,
    qty: line.qty || 0,
    trips: line.trips || 0,
    unitPrice: line.unitPrice || 0,
    weightTons: line.weightTons || null,
  })),
);
const costRates = computed(() => usableRates(state));
/** Marchandise comptée au taux des versements quand il y en a : le coût réel, pas l'estimé. */
const paidGoods = computed(() =>
  paidGoodsFcfa({
    currency: state.currency,
    goodsAmount: totalGoodsAmount(costItems.value),
    payments: activePayments.value,
    rates: costRates.value,
  }),
);

const costs = computed(() =>
  computeLandedCosts({
    allocationMethod: state.allocationMethod,
    currency: state.currency,
    freightCbm: state.freightCbm || 0,
    freightRatePerCbmFcfa: state.freightRatePerCbmFcfa || 0,
    goodsFcfa: paidGoods.value,
    items: costItems.value,
    localTransportFcfa: state.localTransportFcfa || 0,
    otherFeesFcfa: state.otherFeesFcfa || 0,
    rates: costRates.value,
  }),
);

const advice = computed(() =>
  adviseOrderAllocation(
    costItems.value.map((item, index) => {
      const line = state.items[index];
      return { ...item, unit: line ? unitOf(line) : "unité" };
    }),
    state.currency,
    costs.value,
  ),
);
const adviceItems = computed(() =>
  advice.value
    ? [
        {
          ...advice.value,
          followed: state.allocationMethod === advice.value.method,
          label: "Tous les frais",
        },
      ]
    : [],
);
const applyAdvice = () => {
  state.allocationMethod = advice.value?.method ?? state.allocationMethod;
};

const productOf = (line: LineState) =>
  line.productId ? productsById.value.get(line.productId) : undefined;
const showPhotos = computed(() => state.items.some((line) => productOf(line)?.imageVersion));
const costPerPiece = (line: LineState, index: number) =>
  amountPerPiece(costs.value.lines[index]?.unitCostFcfa ?? 0, line.piecesPerUnit);

/** Lignes lisibles pour la comparaison des méthodes de répartition. */
const comparisonLines = computed(() =>
  state.items.map((line) => ({
    label: line.productId
      ? (productsById.value.get(line.productId)?.name ?? "Produit")
      : "Produit non choisi",
    piecesPerUnit: line.piecesPerUnit || null,
    pricingBasis: line.pricingBasis,
    qty: line.qty || 0,
    trips: line.trips || 0,
    unitPrice: line.unitPrice || 0,
    weightTons: line.weightTons || null,
  })),
);

const fees = computed(() => ({
  freightCbm: state.freightCbm || 0,
  freightRatePerCbmFcfa: state.freightRatePerCbmFcfa || 0,
  localTransportFcfa: state.localTransportFcfa || 0,
  otherFeesFcfa: state.otherFeesFcfa || 0,
}));

// Création rapide depuis le formulaire
const productModalOpen = ref(false);
const supplierModalOpen = ref(false);
/** Création depuis la recherche d'une ligne : le nom tapé pré-remplit le produit. */
const productInitial = ref<{ name: string } | null>(null);
const creatingLineKey = ref<string | null>(null);
/** Liste de produits ouverte, par ligne : elle se ferme avant d'ouvrir la création. */
const openMenuKey = ref<string | null>(null);
const MENU_CLOSE_DELAY_MS = 200;
const createProduct = (line?: LineState, name = "") => {
  creatingLineKey.value = line?.key ?? null;
  productInitial.value = name.trim() ? { name: name.trim() } : null;
  // Ouvertes en même temps, la liste et la fenêtre se renverraient le focus sans fin.
  openMenuKey.value = null;
  setTimeout(() => {
    productModalOpen.value = true;
  }, MENU_CLOSE_DELAY_MS);
};
const onProductCreated = async (id: string) => {
  await products.refetch();
  const targetLine = state.items.find((line) => line.key === creatingLineKey.value);
  creatingLineKey.value = null;
  const emptyLine = targetLine ?? state.items.find((line) => line.productId === undefined);
  if (emptyLine) {
    emptyLine.productId = id;
    onProductChange(emptyLine);
  } else {
    addLine(id);
  }
};
const onSupplierCreated = async (id: string) => {
  await suppliers.refetch();
  state.supplierId = id;
};

// Import d'un devis lu par l'IA : il remplit la saisie, sans enregistrer la commande.
const importOpen = ref(false);
const applyImport = async (result: DocumentImport) => {
  // Les produits que l'import vient de créer doivent figurer dans les listes de choix.
  await products.refetch();
  const kept = state.items.filter((line) => line.productId || line.unitPrice);
  // Des prix ou des versements déjà saisis gardent leur devise : ceux du document y sont convertis.
  const keepsCurrency = currencyLocked.value || kept.some((line) => line.unitPrice > 0);
  const currency = keepsCurrency ? state.currency : result.currency;
  const rates = costRates.value;
  state.currency = currency;
  state.items = [
    ...kept,
    ...result.lines.map((line) =>
      newLine({
        piecesPerUnit: line.piecesPerUnit,
        pricingBasis: line.pricingBasis,
        productId: line.productId ?? undefined,
        qty: line.qty ?? 1,
        unitPrice: importedPrice(line.unitPrice, result.currency, currency, rates),
        weightTons: line.weightTons,
      }),
    ),
  ];
  state.otherFeesFcfa = result.fees.reduce(
    (sum, fee) => sum + feeToFcfa(fee.amount, fee.currency, rates),
    state.otherFeesFcfa || 0,
  );
  if (!state.freightCbm && result.freightCbm) {
    state.freightCbm = result.freightCbm;
  }
  const supplierLabel = normalizeLabel(result.supplierName ?? "");
  state.supplierId ??= supplierLabel
    ? (suppliers.data.value ?? []).find((item) => normalizeLabel(item.name) === supplierLabel)?.id
    : undefined;
  const origin = [result.supplierName, result.documentNumber].filter(Boolean).join(" · ");
  state.notes = appendNote(state.notes, origin && `Document : ${origin}`);
  pendingFiles.value = [...pendingFiles.value, ...result.files];
  const count = result.lines.length;
  notify.success(
    `${count} ligne${count > 1 ? "s reprises" : " reprise"} du document`,
    currency === result.currency
      ? "Vérifiez, puis enregistrez la commande."
      : `Prix convertis en ${FEE_CURRENCY_LABELS[currency]} aux taux de la commande.`,
  );
};

// Enregistrement
const { upload, uploading } = useAttachments();
const createMutation = useMutation($orpc.purchases.create.mutationOptions());
const updateMutation = useMutation($orpc.purchases.update.mutationOptions());
const saving = computed(
  () => createMutation.isPending.value || updateMutation.isPending.value || uploading.value,
);

const onSubmit = async (event: FormSubmitEvent<FormOutput>) => {
  const input = {
    ...event.data,
    items: event.data.items.flatMap(({ productId, ...line }) =>
      productId === undefined ? [] : [{ ...line, productId }],
    ),
    notes: event.data.notes,
    orderDate: fromDateInputValue(event.data.orderDate),
    supplierId: event.data.supplierId ?? null,
  };
  try {
    const saved = order
      ? await updateMutation.mutateAsync({ ...input, id: order.id })
      : await createMutation.mutateAsync(input);
    if (saved) {
      pendingFiles.value = await upload(pendingFiles.value, {
        id: saved.id,
        type: "purchase_order",
      });
    }
    await invalidatePurchases();
    snapshot.value = serialize();
    dirty.value = false;
    notify.success(order ? "Commande enregistrée" : "Commande créée", saved?.reference);
    if (saved) {
      emit("saved", saved.id);
    }
  } catch (error) {
    notify.error("Enregistrement impossible", error);
  }
};

defineExpose({
  saving,
  stashDraft: () => {
    stashFormDraft("purchase", state, pendingFiles.value);
  },
});
</script>

<template>
  <UForm :id="formId" :schema="formSchema" :state="state" class="space-y-6" @submit="onSubmit">
    <UPageCard variant="subtle" title="Commande">
      <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <UFormField label="Fournisseur" name="supplierId" class="sm:col-span-2">
          <div class="flex gap-2">
            <USelectMenu
              v-model="state.supplierId"
              :items="supplierItems"
              value-key="value"
              placeholder="Choisir un fournisseur"
              :search-input="{ placeholder: 'Rechercher…' }"
              clear
              class="min-w-0 flex-1"
            />
            <UButton
              color="neutral"
              variant="outline"
              :icon="icons.plus"
              aria-label="Nouveau fournisseur"
              @click="supplierModalOpen = true"
            />
          </div>
        </UFormField>
        <UFormField label="Date de commande" name="orderDate" required>
          <DateField v-model="state.orderDate" class="w-full" />
        </UFormField>
        <UFormField
          label="Devise du prix fournisseur"
          name="currency"
          required
          :help="currencyLocked ? 'Figée : des versements sont faits.' : undefined"
        >
          <USelect
            v-model="state.currency"
            :items="currencyItems"
            :disabled="currencyLocked"
            class="w-full"
          />
        </UFormField>
      </div>
      <ExchangeRateFields
        v-model:rmb-per-usd="state.rmbPerUsd"
        v-model:fcfa-per-usd="state.fcfaPerUsd"
        v-model:fcfa-per-rmb="state.fcfaPerRmb"
        :currencies="[state.currency]"
        hint="Taux figés sur cette commande."
      />
    </UPageCard>

    <UPageCard
      variant="subtle"
      title="Produits commandés"
      :ui="{ container: 'lg:grid-cols-[minmax(0,1fr)]', wrapper: 'min-w-0' }"
    >
      <template #description>
        Prix fournisseur en {{ currencyLabel }}, à l'unité, à la tonne ou à la pièce (× pièces par
        carton), converti en FCFA aux taux de la commande. La quantité est celle qui entre en stock
        (cartons, rouleaux…) ; le coût de revient unitaire inclut la part des frais d'approche.
      </template>

      <UFormField name="items">
        <div class="border-default overflow-x-auto rounded-lg border">
          <table class="w-full min-w-240 text-sm">
            <thead
              class="bg-muted text-muted text-left font-mono text-[11px] tracking-[0.06em] uppercase"
            >
              <tr>
                <th class="px-3 py-2 font-medium">Produit</th>
                <th class="w-32 px-3 py-2 font-medium">Qté en stock</th>
                <th v-if="showWeight" class="w-28 px-3 py-2 font-medium">Poids (T)</th>
                <th class="w-56 px-3 py-2 font-medium">Prix ({{ currencyLabel }})</th>
                <th
                  v-if="state.allocationMethod === 'proportional'"
                  class="w-24 px-3 py-2 font-medium"
                >
                  Voyages
                </th>
                <th class="px-3 py-2 text-right font-medium">Total</th>
                <th class="px-3 py-2 text-right font-medium">Part des frais</th>
                <th class="px-3 py-2 text-right font-medium">Coût unitaire</th>
                <th class="w-10" />
              </tr>
            </thead>
            <tbody class="divide-default divide-y">
              <tr v-for="(line, index) in state.items" :key="line.key" class="align-top">
                <td class="px-3 py-2">
                  <div class="flex items-start gap-2">
                    <ProductPhoto
                      v-if="showPhotos"
                      :name="productOf(line)?.name ?? ''"
                      :product-id="line.productId"
                      :version="productOf(line)?.imageVersion"
                    />
                    <UFormField :name="`items.${index}.productId`" class="min-w-0 flex-1">
                      <USelectMenu
                        v-model="line.productId"
                        :items="productItems"
                        value-key="value"
                        placeholder="Choisir un produit"
                        :search-input="{ placeholder: 'Rechercher ou créer…' }"
                        create-item
                        :open="openMenuKey === line.key"
                        class="w-full min-w-48"
                        @update:open="openMenuKey = $event ? line.key : null"
                        @update:model-value="onProductChange(line)"
                        @create="createProduct(line, $event)"
                      />
                    </UFormField>
                  </div>
                </td>
                <td class="px-3 py-2">
                  <UFormField :name="`items.${index}.qty`">
                    <UInputNumber
                      v-model="line.qty"
                      :min="0"
                      :step="1"
                      :format-options="QUANTITY_FORMAT"
                      class="w-full"
                    />
                  </UFormField>
                  <p v-if="line.productId" class="text-dimmed mt-1 text-xs">
                    {{ productsById.get(line.productId)?.unit }}
                  </p>
                </td>
                <td v-if="showWeight" class="px-3 py-2">
                  <UFormField :name="`items.${index}.weightTons`">
                    <UInputNumber
                      v-model="line.weightTons"
                      :min="0"
                      :step="0.5"
                      :format-options="QUANTITY_FORMAT"
                      placeholder="—"
                      class="w-full"
                      @update:model-value="onWeightChange(line)"
                    />
                  </UFormField>
                </td>
                <td class="px-3 py-2">
                  <UFormField :name="`items.${index}.unitPrice`">
                    <div class="flex gap-1">
                      <UInputNumber
                        v-model="line.unitPrice"
                        :min="0"
                        :step="0.5"
                        :format-options="supplierPriceFormat(state.currency)"
                        :increment="false"
                        :decrement="false"
                        class="min-w-0 flex-1"
                      />
                      <USelect
                        v-model="line.pricingBasis"
                        :items="pricingBasisItems"
                        :aria-label="`Base du prix, ligne ${index + 1}`"
                        class="w-24 shrink-0"
                        @update:model-value="onBasisChange(line)"
                      />
                    </div>
                  </UFormField>
                  <UFormField
                    v-if="line.pricingBasis === 'piece'"
                    :name="`items.${index}.piecesPerUnit`"
                    class="mt-1"
                  >
                    <div class="flex items-center gap-1">
                      <UInputNumber
                        v-model="line.piecesPerUnit"
                        :min="0"
                        :format-options="QUANTITY_FORMAT"
                        :increment="false"
                        :decrement="false"
                        placeholder="Pièces"
                        :aria-label="`Pièces par ${unitOf(line)}, ligne ${index + 1}`"
                        size="sm"
                        class="w-20 shrink-0"
                      />
                      <span class="text-muted text-xs">pièces / {{ unitOf(line) }}</span>
                    </div>
                    <p v-if="line.piecesPerUnit" class="text-dimmed mt-1 text-xs tabular-nums">
                      =
                      {{
                        formatSupplierPrice(
                          (line.unitPrice || 0) * line.piecesPerUnit,
                          state.currency,
                        )
                      }}
                      / {{ unitOf(line) }}
                    </p>
                  </UFormField>
                </td>
                <td v-if="state.allocationMethod === 'proportional'" class="px-3 py-2">
                  <UFormField :name="`items.${index}.trips`">
                    <UInputNumber
                      v-model="line.trips"
                      :min="0"
                      :step="1"
                      :format-options="{ maximumFractionDigits: 2 }"
                      class="w-full"
                    />
                  </UFormField>
                </td>
                <td class="px-3 py-3 text-right tabular-nums">
                  {{ formatFcfa(costs.lines[index]?.goodsFcfa ?? 0) }}
                  <p class="text-dimmed text-xs">
                    {{ formatCurrency(costs.lines[index]?.goodsAmount ?? 0, state.currency) }}
                  </p>
                </td>
                <td class="text-muted px-3 py-3 text-right tabular-nums">
                  {{ formatFcfa(costs.lines[index]?.transportShareFcfa ?? 0) }}
                </td>
                <td class="px-3 py-3 text-right tabular-nums">
                  <span class="text-highlighted font-semibold">
                    {{ formatFcfa(costs.lines[index]?.unitCostFcfa ?? 0) }}
                  </span>
                  <p
                    v-if="costPerPiece(line, index) !== null"
                    class="text-muted text-xs whitespace-nowrap"
                  >
                    {{ formatFcfa(costPerPiece(line, index) ?? 0) }} / pièce
                  </p>
                  <p v-if="costs.lines[index]?.costPerTonFcfa" class="text-dimmed text-xs">
                    {{ formatFcfa(costs.lines[index]?.costPerTonFcfa ?? 0) }} / T
                  </p>
                </td>
                <td class="px-1 py-2">
                  <UButton
                    color="neutral"
                    variant="ghost"
                    :icon="icons.trash"
                    :aria-label="`Retirer la ligne ${index + 1}`"
                    :disabled="state.items.length === 1"
                    @click="removeLine(line.key)"
                  />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </UFormField>

      <div class="flex flex-wrap items-center gap-2">
        <UButton
          color="neutral"
          variant="outline"
          :icon="icons.ai"
          label="Importer un document"
          @click="importOpen = true"
        />
        <UButton variant="soft" :icon="icons.plus" label="Ajouter une ligne" @click="addLine()" />
        <UButton
          color="neutral"
          variant="ghost"
          :icon="icons.productAdd"
          label="Créer un produit"
          @click="createProduct()"
        />
        <span class="text-muted ms-auto text-xs">
          {{ state.items.length }} ligne{{ state.items.length > 1 ? "s" : "" }}
          ·
          {{ formatQty(state.items.reduce((sum, line) => sum + (line.qty || 0), 0)) }}
          unités
          <template v-if="totalWeightTons > 0"> · {{ formatQty(totalWeightTons, "T") }}</template>
        </span>
      </div>
    </UPageCard>

    <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <UPageCard variant="subtle" title="Frais d'approche">
        <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <UFormField label="Volume (CBM)" name="freightCbm">
            <UInputNumber
              v-model="state.freightCbm"
              :min="0"
              :step="0.1"
              :format-options="QUANTITY_FORMAT"
              class="w-full"
            />
          </UFormField>
          <UFormField label="Coût par CBM" name="freightRatePerCbmFcfa">
            <UInputNumber
              v-model="state.freightRatePerCbmFcfa"
              :min="0"
              :step="5000"
              :format-options="FCFA_FORMAT"
              class="w-full"
            />
          </UFormField>
          <UFormField label="Transport local" name="localTransportFcfa">
            <UInputNumber
              v-model="state.localTransportFcfa"
              :min="0"
              :step="5000"
              :format-options="FCFA_FORMAT"
              class="w-full"
            />
          </UFormField>
          <UFormField label="Autres frais" name="otherFeesFcfa" help="Dédouanement, manutention…">
            <UInputNumber
              v-model="state.otherFeesFcfa"
              :min="0"
              :step="5000"
              :format-options="FCFA_FORMAT"
              class="w-full"
            />
          </UFormField>

          <AllocationAdvice
            v-if="adviceItems.length > 0"
            class="sm:col-span-2 xl:col-span-4"
            :items="adviceItems"
            @apply="applyAdvice"
          />

          <UFormField
            label="Répartition des frais entre les produits"
            name="allocationMethod"
            class="sm:col-span-2 xl:col-span-4"
          >
            <URadioGroup
              v-model="state.allocationMethod"
              :items="allocationItems"
              variant="card"
              :ui="{ fieldset: 'grid gap-2 sm:grid-cols-2' }"
            />
          </UFormField>
        </div>
      </UPageCard>

      <PurchaseCostSummary
        title="Prix de revient estimé"
        :costs="costs"
        :fee-lines="estimateFeeLines(fees)"
        :goods-hint="activePayments.length > 0 ? PAID_GOODS_HINT : null"
        class="lg:self-start"
      />
    </div>

    <UPageCard
      variant="subtle"
      title="Effet de la répartition sur les prix"
      :ui="{ container: 'lg:grid-cols-[minmax(0,1fr)]', wrapper: 'min-w-0' }"
    >
      <template #description>
        Le coût de revient de chaque produit selon chaque méthode, à frais constants : seule la part
        de frais change, pas le total.
      </template>
      <PurchaseAllocationComparison
        :currency="state.currency"
        :fees-fcfa="costs.feesFcfa"
        :goods-fcfa="paidGoods"
        :lines="comparisonLines"
        :rates="costRates"
        :selected="state.allocationMethod"
      />
    </UPageCard>

    <UFormField label="Notes" name="notes">
      <UTextarea
        v-model="state.notes"
        :rows="2"
        autoresize
        placeholder="N° de facture fournisseur, conteneur, conditions…"
        class="w-full"
      />
    </UFormField>

    <AttachmentsCard
      v-model:pending="pendingFiles"
      :owner="order ? { id: order.id, type: 'purchase_order' } : null"
    />

    <DocumentImportModal v-model:open="importOpen" target="purchase" @apply="applyImport" />
    <ProductFormModal
      v-model:open="productModalOpen"
      :initial="productInitial"
      @saved="onProductCreated"
    />
    <SupplierFormModal v-model:open="supplierModalOpen" @saved="onSupplierCreated" />
  </UForm>
</template>
