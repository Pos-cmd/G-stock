<script setup lang="ts">
import { adviseAllocation, isTransportFee } from "@G-stock/core/allocation-advice";
import { uuidv7 } from "@G-stock/core/ids";
import { simulationInputSchema } from "@G-stock/api/schemas/simulations";
import { PURCHASE_CURRENCIES } from "@G-stock/core/enums";
import type {
  AllocationMethod,
  FeeCurrency,
  PricingBasis,
  PurchaseCurrency,
  SalePricingMode,
} from "@G-stock/core/enums";
import { formatCurrency, formatFcfa, formatQty, formatSupplierPrice } from "@G-stock/core/format";
import {
  ALLOCATION_METHOD_LABELS,
  FEE_CURRENCY_LABELS,
  PRICING_BASIS_LABELS,
  PURCHASE_CURRENCY_LABELS,
  SALE_PRICING_MODE_LABELS,
  SUGGESTED_FEE_LABELS,
  SUGGESTED_UNITS,
} from "@G-stock/core/labels";
import { amountPerPiece, computeFeesFcfa, unitPriceOfStockUnit } from "@G-stock/core/purchasing";
import {
  MAX_LOSS_PERCENT,
  commonPricing,
  computeSimulation,
  isSamePricing,
} from "@G-stock/core/simulation";
import type { SalePricing } from "@G-stock/core/simulation";
import type { FormSubmitEvent } from "@nuxt/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/vue-query";
import { z } from "zod";

import AttachmentsCard from "~/components/documents/AttachmentsCard.vue";
import DocumentImportModal from "~/components/documents/DocumentImportModal.vue";
import ProductFormModal from "~/components/products/ProductFormModal.vue";
import ProductPhoto from "~/components/products/ProductPhoto.vue";
import AllocationAdvice from "~/components/purchases/AllocationAdvice.vue";
import ExchangeRateFields from "~/components/purchases/ExchangeRateFields.vue";
import PurchaseCostSummary from "~/components/purchases/PurchaseCostSummary.vue";
import { useSettingsStore } from "~/stores/settings";
import type { SimulationDetail } from "~/types/api";
import type { DocumentImport } from "~/utils/documentImport";
import type { FeeLineDisplay } from "~/utils/purchases";

const icons = useIcons();

const { formId = "simulation-form", simulation = null } = defineProps<{
  simulation?: SimulationDetail | null;
  formId?: string;
}>();
const emit = defineEmits<{ saved: [id: string] }>();
const dirty = defineModel<boolean>("dirty", { default: false });

const DEFAULT_MARKUP_PERCENT = 30;

const { $orpc } = useNuxtApp();
const notify = useNotify();
const queryClient = useQueryClient();
const settingsStore = useSettingsStore();

const formSchema = simulationInputSchema.extend({
  notes: z.string().max(1000, "1000 caractères maximum"),
});
type FormOutput = z.output<typeof formSchema>;

interface LineState {
  key: string;
  label: string;
  unit: string;
  productId: string | null;
  /** Code de l'article chez le fournisseur. */
  supplierCode: string | null;
  /** Catégorie du produit à créer, proposée à l'import. */
  category: string | null;
  qty: number;
  /** Dans la devise de la simulation. */
  unitPrice: number;
  pricingBasis: PricingBasis;
  weightTons: number | null;
  trips: number;
  /** Perte prévue en % de la quantité achetée. */
  lossPercent: number | null;
  /** Pièces par unité (ex. par carton), pour un prix à la pièce. */
  piecesPerUnit: number | null;
  pricing: { mode: SalePricingMode; value: number };
}

interface FeeState {
  key: string;
  label: string;
  amount: number;
  currency: FeeCurrency;
  allocationMethod: AllocationMethod;
}

interface SimulationState {
  name: string;
  notes: string;
  data: {
    currency: PurchaseCurrency;
    rates: { rmbPerUsd: number; fcfaPerUsd: number; fcfaPerRmb: number | null };
    freightCbm: number;
    freightRatePerCbmFcfa: number;
    freightAllocation: AllocationMethod;
    fees: FeeState[];
    lines: LineState[];
  };
}

const withKey = <T extends object>(value: T): T & { key: string } => {
  return { ...value, key: uuidv7() };
};
const defaultPricing = (): SalePricing => ({ mode: "markup", value: DEFAULT_MARKUP_PERCENT });
/** Prix de vente de toutes les lignes ; une ligne réglée à part garde son propre prix. */
const globalPricing = reactive<SalePricing>(defaultPricing());
const newLine = (): LineState =>
  withKey({
    category: null,
    label: "",
    lossPercent: null,
    piecesPerUnit: null,
    pricing: { ...globalPricing },
    pricingBasis: "unit" as const,
    productId: null,
    qty: 1,
    supplierCode: null,
    trips: 1,
    unit: "unité",
    unitPrice: 0,
    weightTons: null,
  });
const newFee = (label = ""): FeeState =>
  withKey({
    allocationMethod: "value" as const,
    amount: 0,
    currency: "fcfa" as const,
    label,
  });

const emptyState = (): SimulationState => ({
  data: {
    currency: "rmb",
    fees: [newFee("Douane")],
    freightAllocation: "proportional",
    freightCbm: 0,
    freightRatePerCbmFcfa: 0,
    lines: [newLine()],
    rates: {
      fcfaPerRmb: settingsStore.rates.fcfaPerRmb ?? null,
      fcfaPerUsd: settingsStore.rates.fcfaPerUsd,
      rmbPerUsd: settingsStore.rates.rmbPerUsd,
    },
  },
  name: "",
  notes: "",
});

const stateFrom = (source: SimulationDetail): SimulationState => ({
  data: {
    ...source.data,
    fees: source.data.fees.map((fee) => withKey({ ...fee })),
    lines: source.data.lines.map((line) =>
      withKey({
        ...line,
        category: line.category ?? null,
        lossPercent: line.lossPercent ?? null,
        piecesPerUnit: line.piecesPerUnit ?? null,
        pricing: { ...line.pricing },
        pricingBasis: line.pricingBasis ?? "unit",
        productId: line.productId ?? null,
        supplierCode: line.supplierCode ?? null,
        weightTons: line.weightTons ?? null,
      }),
    ),
    rates: { ...source.data.rates, fcfaPerRmb: source.data.rates.fcfaPerRmb ?? null },
  },
  name: source.name,
  notes: source.notes ?? "",
});

const state = reactive<SimulationState>(emptyState());
const snapshot = ref("");
/** Fichiers à joindre quand la simulation sera enregistrée. */
const pendingFiles = ref<File[]>([]);
const serialize = () =>
  JSON.stringify(state, (key, value: unknown) => (key === "key" ? undefined : value));

/** Réglage global que suivent les lignes en ce moment. */
let followedPricing = defaultPricing();
const syncGlobalPricing = () => {
  const common = commonPricing(state.data.lines.map((line) => line.pricing)) ?? defaultPricing();
  followedPricing = common;
  Object.assign(globalPricing, common);
};

const reset = () => {
  Object.assign(globalPricing, defaultPricing());
  Object.assign(state, simulation ? stateFrom(simulation) : emptyState());
  syncGlobalPricing();
  snapshot.value = serialize();
};

onMounted(async () => {
  if (!simulation) {
    await settingsStore.load();
  }
  reset();
  // Saisie commencée dans la grande fenêtre, puis ouverte en pleine page.
  const draft = simulation ? undefined : takeFormDraft<SimulationState>("simulation");
  if (draft) {
    Object.assign(state, draft);
    syncGlobalPricing();
    pendingFiles.value = takeDraftFiles("simulation");
  }
});
watch(
  () => simulation,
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

// Catalogue : un libellé identique à un produit le rattache (unité et prix de référence repris).
const products = useQuery($orpc.products.list.queryOptions({ input: {} }));
const productNames = computed(() => (products.data.value ?? []).map((product) => product.name));
const unitItems: string[] = [...SUGGESTED_UNITS];
const feeLabelItems: string[] = [...SUGGESTED_FEE_LABELS];

const productsById = computed(
  () => new Map((products.data.value ?? []).map((product) => [product.id, product])),
);
/** Photos du document importé, par ligne : celles des articles pas encore créés. */
const linePhotos = shallowReactive(new Map<string, File>());

const onLabelChange = (line: LineState) => {
  const product = (products.data.value ?? []).find(
    (item) => item.name.toLowerCase() === line.label.trim().toLowerCase(),
  );
  line.productId = product?.id ?? null;
  if (!product) {
    return;
  }
  line.unit = product.unit;
  if (product.piecesPerUnit) {
    line.piecesPerUnit = product.piecesPerUnit;
  }
  // Le prix de référence d'un produit est en RMB.
  if (!line.unitPrice && product.referencePriceRmb && state.data.currency === "rmb") {
    line.unitPrice = product.referencePriceRmb;
  }
};

/** Prix à la pièce : le nombre de pièces vient du produit du catalogue, modifiable ici. */
const onBasisChange = (line: LineState) => {
  if (line.pricingBasis !== "piece" || line.piecesPerUnit || !line.productId) {
    return;
  }
  const product = (products.data.value ?? []).find((item) => item.id === line.productId);
  line.piecesPerUnit = product?.piecesPerUnit ?? null;
};

// Création rapide : un produit absent du catalogue se crée sans quitter la simulation.
const productModalOpen = ref(false);
const productInitial = ref<{
  category?: string;
  name?: string;
  reference?: string;
  unit?: string;
  referencePriceRmb?: number | null;
  piecesPerUnit?: number | null;
} | null>(null);
const creatingLineKey = ref<string | null>(null);
const productInitialPhoto = computed(() => linePhotos.get(creatingLineKey.value ?? "") ?? null);
const createProductFor = (line?: LineState) => {
  creatingLineKey.value = line?.key ?? null;
  productInitial.value = line
    ? {
        category: line.category ?? "",
        name: line.label.trim(),
        piecesPerUnit: line.piecesPerUnit || null,
        reference: line.supplierCode ?? "",
        referencePriceRmb:
          line.unitPrice > 0 && state.data.currency === "rmb" ? unitPriceOfStockUnit(line) : null,
        unit: line.unit.trim() || "unité",
      }
    : null;
  productModalOpen.value = true;
};
const onProductCreated = async (_id: string, name: string) => {
  await products.refetch();
  const target =
    state.data.lines.find((line) => line.key === creatingLineKey.value) ??
    state.data.lines.find((line) => !line.label.trim());
  creatingLineKey.value = null;
  const line = target ?? newLine();
  if (!target) {
    state.data.lines.push(line);
  }
  line.label = name;
  onLabelChange(line);
};

const options = <T extends string>(labels: Record<T, string>) =>
  Object.entries(labels).map(([value, label]) => ({
    label: label as string,
    value,
  }));
const basisItems = options(PRICING_BASIS_LABELS);
const currencyItems = options(FEE_CURRENCY_LABELS);
const supplierCurrencyItems = PURCHASE_CURRENCIES.map((currency) => ({
  label: PURCHASE_CURRENCY_LABELS[currency],
  value: currency,
}));
/** Devises employées : elles décident des taux à demander. */
const usedCurrencies = computed<FeeCurrency[]>(() => [
  state.data.currency,
  ...state.data.fees.filter((fee) => fee.amount > 0).map((fee) => fee.currency),
]);
const allocationItems = options(ALLOCATION_METHOD_LABELS);
const pricingModeItems = options(SALE_PRICING_MODE_LABELS);
const hasPieces = (line: LineState) => (line.piecesPerUnit ?? 0) > 1;
/** Un prix par pièce n'a de sens que si l'unité en contient plusieurs. */
const pricingModeItemsFor = (line: LineState) =>
  pricingModeItems.filter(({ value }) => value !== "piece" || hasPieces(line));
const globalModeItems = pricingModeItems.filter(
  ({ value }) => value === "markup" || value === "margin",
);

const showWeight = computed(
  () =>
    state.data.freightAllocation === "weight" ||
    state.data.fees.some((fee) => fee.allocationMethod === "weight") ||
    state.data.lines.some((line) => line.pricingBasis === "weight" || line.weightTons),
);
const showPhotos = computed(() =>
  state.data.lines.some(
    (line) =>
      linePhotos.has(line.key) || productsById.value.get(line.productId ?? "")?.imageVersion,
  ),
);
const showLoss = computed(() => state.data.lines.some((line) => (line.lossPercent ?? 0) > 0));
const showTrips = computed(
  () =>
    state.data.freightAllocation === "proportional" ||
    state.data.fees.some((fee) => fee.allocationMethod === "proportional"),
);

// Calcul en direct, avec la même fonction que le serveur et le PDF.
const result = computed(() =>
  computeSimulation({
    ...state.data,
    fees: state.data.fees.map((fee) => ({ ...fee, amount: fee.amount || 0 })),
    freightCbm: state.data.freightCbm || 0,
    freightRatePerCbmFcfa: state.data.freightRatePerCbmFcfa || 0,
    lines: state.data.lines.map((line) => ({
      ...line,
      lossPercent: line.lossPercent || 0,
      piecesPerUnit: line.piecesPerUnit || null,
      pricing: { mode: line.pricing.mode, value: line.pricing.value || 0 },
      qty: line.qty || 0,
      trips: line.trips || 0,
      unitPrice: line.unitPrice || 0,
      weightTons: line.weightTons || null,
    })),
    rates: usableRates(state.data.rates),
  }),
);
// Prix de vente global : il change toutes les lignes, sauf celles réglées à part.
watch(globalPricing, ({ mode, value }) => {
  const next = { mode, value: value || 0 };
  if (isSamePricing(next, followedPricing)) {
    return;
  }
  for (const line of state.data.lines) {
    if (isSamePricing(line.pricing, followedPricing)) {
      line.pricing = { ...next };
    }
  }
  followedPricing = next;
});
const isCustomPricing = (line: LineState) => !isSamePricing(line.pricing, globalPricing);
const customPricingCount = computed(() => state.data.lines.filter(isCustomPricing).length);
const followGlobalPricing = (lines: readonly LineState[]) => {
  for (const line of lines) {
    line.pricing = { ...globalPricing };
  }
};

const PERCENT_DECIMALS = 100;
const toPercent = (rate: number | null | undefined) =>
  Math.round((rate ?? 0) * 100 * PERCENT_DECIMALS) / PERCENT_DECIMALS;
/** Changer de mode garde le prix affiché : 30 % ne devient pas 30 FCFA. */
const onPricingModeChange = (line: LineState, index: number, mode: SalePricingMode) => {
  const current = result.value.lines[index];
  const price = current?.salePriceFcfa ?? 0;
  const values: Record<SalePricingMode, number> = {
    margin: Math.max(toPercent(current?.marginRate), 0),
    markup: Math.max(toPercent(current?.markupRate), 0),
    piece: amountPerPiece(price, line.piecesPerUnit) ?? price,
    price,
  };
  line.pricing = { mode, value: values[mode] };
};

// Montants ramenés à la pièce, pour les articles comptés en cartons.
const wantsPiecePrices = useLocalStorage("gstock-prix-piece", true);
const someHavePieces = computed(() => state.data.lines.some(hasPieces));
const perPiece = (amountFcfa: number | undefined, line: LineState): string | null => {
  const amount = wantsPiecePrices.value
    ? amountPerPiece(amountFcfa ?? 0, line.piecesPerUnit)
    : null;
  return amount === null ? null : `${formatFcfa(amount)} / pièce`;
};

// Répartition des frais proposée d'après les articles.
const advice = computed(() =>
  adviseAllocation(
    state.data.lines.map((line) => ({
      ...line,
      qty: line.qty || 0,
      trips: line.trips || 0,
      unitPrice: line.unitPrice || 0,
    })),
    state.data.currency,
  ),
);
const advisedMethodOf = (fee: FeeState) =>
  (isTransportFee(fee.label) ? advice.value?.freight : advice.value?.fees)?.method;
const adviceItems = computed(() =>
  advice.value
    ? [
        {
          ...advice.value.freight,
          followed: state.data.freightAllocation === advice.value.freight.method,
          label: "Fret",
        },
        {
          ...advice.value.fees,
          followed: state.data.fees.every((fee) => fee.allocationMethod === advisedMethodOf(fee)),
          label: "Douane et autres frais",
        },
      ]
    : [],
);
const applyAdvice = () => {
  if (!advice.value) {
    return;
  }
  state.data.freightAllocation = advice.value.freight.method;
  for (const fee of state.data.fees) {
    fee.allocationMethod = advisedMethodOf(fee) ?? fee.allocationMethod;
  }
};

const feeLines = computed<FeeLineDisplay[]>(() => [
  {
    amountFcfa: result.value.freightFcfa,
    detail: `${formatQty(state.data.freightCbm || 0, "CBM")} × ${formatFcfa(state.data.freightRatePerCbmFcfa || 0)} · ${ALLOCATION_METHOD_LABELS[state.data.freightAllocation].toLowerCase()}`,
    label: "Fret maritime",
  },
  ...receptionFeeLines(
    state.data.fees.map((fee, index) => ({
      ...fee,
      amountFcfa: result.value.fees[index]?.amountFcfa ?? 0,
    })),
  ),
]);

const percent = new Intl.NumberFormat("fr-FR", {
  maximumFractionDigits: 1,
  style: "percent",
});
const formatRate = (rate: number | null) => (rate === null ? "—" : percent.format(rate));

const freightFcfa = computed(
  () =>
    computeFeesFcfa({
      freightCbm: state.data.freightCbm || 0,
      freightRatePerCbmFcfa: state.data.freightRatePerCbmFcfa || 0,
      localTransportFcfa: 0,
      otherFeesFcfa: 0,
    }).freightFcfa,
);

// Import d'un devis lu par l'IA : il remplit la saisie, sans rien enregistrer.
const importOpen = ref(false);
const isBlankLine = (line: LineState) => !line.label.trim() && !line.unitPrice;
const applyImport = (result: DocumentImport) => {
  const { data } = state;
  const kept = data.lines.filter((line) => !isBlankLine(line));
  // Des prix déjà saisis gardent leur devise : ceux du document y sont convertis.
  const currency = kept.some((line) => line.unitPrice > 0) ? data.currency : result.currency;
  const rates = usableRates(data.rates);
  data.currency = currency;
  const added = result.lines.map((line) => {
    const created = {
      ...newLine(),
      category: line.category,
      label: line.name,
      piecesPerUnit: line.piecesPerUnit,
      pricingBasis: line.pricingBasis,
      productId: line.productId,
      qty: line.qty ?? 1,
      supplierCode: line.supplierCode,
      unit: line.unit,
      unitPrice: importedPrice(line.unitPrice, result.currency, currency, rates),
      weightTons: line.weightTons,
    };
    if (line.photo) {
      linePhotos.set(created.key, line.photo);
    }
    return created;
  });
  data.lines = [...kept, ...added];
  data.fees.push(
    ...result.fees.map((fee) => ({
      ...newFee(fee.label),
      amount: fee.amount,
      currency: fee.currency,
    })),
  );
  if (!data.freightCbm && result.freightCbm) {
    data.freightCbm = result.freightCbm;
  }
  const origin = [result.supplierName, result.documentNumber].filter(Boolean).join(" · ");
  state.name = state.name.trim() || origin.slice(0, 120);
  state.notes = appendNote(state.notes, origin && `Document : ${origin}`);
  pendingFiles.value = [...pendingFiles.value, ...result.files];
  const count = result.lines.length;
  notify.success(
    `${count} ligne${count > 1 ? "s reprises" : " reprise"} du document`,
    currency === result.currency
      ? "Vérifiez, puis enregistrez la simulation."
      : `Prix convertis en ${FEE_CURRENCY_LABELS[currency]} aux taux de la simulation.`,
  );
};

// Enregistrement
const { upload, uploading } = useAttachments();
const createMutation = useMutation($orpc.simulations.create.mutationOptions());
const updateMutation = useMutation($orpc.simulations.update.mutationOptions());
const saving = computed(
  () => createMutation.isPending.value || updateMutation.isPending.value || uploading.value,
);

const onSubmit = async (event: FormSubmitEvent<FormOutput>) => {
  try {
    const saved = simulation
      ? await updateMutation.mutateAsync({ ...event.data, id: simulation.id })
      : await createMutation.mutateAsync(event.data);
    if (saved) {
      pendingFiles.value = await upload(pendingFiles.value, { id: saved.id, type: "simulation" });
    }
    await queryClient.invalidateQueries({ queryKey: $orpc.simulations.key() });
    snapshot.value = serialize();
    dirty.value = false;
    notify.success("Simulation enregistrée", saved?.name);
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
    stashFormDraft("simulation", state, pendingFiles.value);
  },
});
</script>

<template>
  <UForm :id="formId" :schema="formSchema" :state="state" class="space-y-6" @submit="onSubmit">
    <UPageCard variant="subtle" title="Simulation">
      <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <UFormField label="Nom" name="name" required class="sm:col-span-2">
          <UInput v-model="state.name" placeholder="Ex. : Conteneur Yiwu novembre" class="w-full" />
        </UFormField>
        <UFormField
          label="Devise du prix fournisseur"
          name="data.currency"
          required
          class="sm:col-span-2"
        >
          <USelect
            v-model="state.data.currency"
            :items="supplierCurrencyItems"
            class="w-full sm:w-56"
          />
        </UFormField>
      </div>
      <ExchangeRateFields
        v-model:rmb-per-usd="state.data.rates.rmbPerUsd"
        v-model:fcfa-per-usd="state.data.rates.fcfaPerUsd"
        v-model:fcfa-per-rmb="state.data.rates.fcfaPerRmb"
        name-prefix="data.rates."
        :currencies="usedCurrencies"
      />
      <UFormField label="Notes" name="notes">
        <UTextarea v-model="state.notes" :rows="1" autoresize class="w-full" />
      </UFormField>
    </UPageCard>

    <UPageCard
      variant="subtle"
      title="Achat"
      :ui="{ container: 'lg:grid-cols-[minmax(0,1fr)]', wrapper: 'min-w-0' }"
    >
      <template #description>
        Un libellé identique à un produit du catalogue s'y rattache. Un produit absent se crée d'un
        clic (« Créer ce produit »), sinon il le sera si la simulation devient une commande. «
        Importer un document » fait lire un devis (PDF, photos, Excel) par l'IA. La perte prévue
        (casse, manquants) reporte le coût sur ce qui reste à vendre.
      </template>
      <UFormField name="data.lines">
        <div class="border-default overflow-x-auto rounded-lg border">
          <table class="w-full min-w-240 text-sm">
            <thead
              class="bg-muted text-muted text-left font-mono text-[11px] tracking-[0.06em] uppercase"
            >
              <tr>
                <th class="px-3 py-2 font-medium">Produit</th>
                <th class="w-32 px-3 py-2 font-medium">Unité</th>
                <th class="w-28 px-3 py-2 font-medium">Quantité</th>
                <th v-if="showWeight" class="w-28 px-3 py-2 font-medium">Poids (T)</th>
                <th class="w-52 px-3 py-2 font-medium">
                  Prix ({{ FEE_CURRENCY_LABELS[state.data.currency] }})
                </th>
                <th v-if="showTrips" class="w-24 px-3 py-2 font-medium">Voyages</th>
                <th class="w-24 px-3 py-2 font-medium">Perte</th>
                <th class="px-3 py-2 text-right font-medium">Coût unitaire</th>
                <th class="w-10" />
              </tr>
            </thead>
            <tbody class="divide-default divide-y">
              <tr v-for="(line, index) in state.data.lines" :key="line.key" class="align-top">
                <td class="px-3 py-2">
                  <div class="flex items-start gap-2">
                    <ProductPhoto
                      v-if="showPhotos"
                      :name="line.label"
                      :file="linePhotos.get(line.key)"
                      :product-id="line.productId"
                      :version="productsById.get(line.productId ?? '')?.imageVersion"
                    />
                    <div class="min-w-0 flex-1">
                      <UFormField :name="`data.lines.${index}.label`">
                        <UInputMenu
                          v-model="line.label"
                          mode="autocomplete"
                          :items="productNames"
                          placeholder="Produit"
                          class="w-full min-w-44"
                          @update:model-value="onLabelChange(line)"
                        />
                      </UFormField>
                      <p v-if="line.supplierCode" class="text-dimmed mt-1 text-xs">
                        Code fournisseur : {{ line.supplierCode }}
                      </p>
                      <p v-if="line.productId" class="text-success mt-1 text-xs">
                        Produit du catalogue
                      </p>
                      <UButton
                        v-else-if="line.label.trim()"
                        class="mt-1 px-0"
                        size="xs"
                        variant="link"
                        :icon="icons.productAdd"
                        label="Créer ce produit"
                        @click="createProductFor(line)"
                      />
                    </div>
                  </div>
                </td>
                <td class="px-3 py-2">
                  <UFormField :name="`data.lines.${index}.unit`">
                    <UInputMenu
                      v-model="line.unit"
                      mode="autocomplete"
                      :items="unitItems"
                      :disabled="Boolean(line.productId)"
                      class="w-full"
                    />
                  </UFormField>
                </td>
                <td class="px-3 py-2">
                  <UFormField :name="`data.lines.${index}.qty`">
                    <UInputNumber
                      v-model="line.qty"
                      :min="0"
                      :format-options="QUANTITY_FORMAT"
                      :increment="false"
                      :decrement="false"
                      class="w-full"
                    />
                  </UFormField>
                </td>
                <td v-if="showWeight" class="px-3 py-2">
                  <UFormField :name="`data.lines.${index}.weightTons`">
                    <UInputNumber
                      v-model="line.weightTons"
                      :min="0"
                      :format-options="QUANTITY_FORMAT"
                      :increment="false"
                      :decrement="false"
                      placeholder="—"
                      class="w-full"
                    />
                  </UFormField>
                </td>
                <td class="px-3 py-2">
                  <UFormField :name="`data.lines.${index}.unitPrice`">
                    <div class="flex gap-1">
                      <UInputNumber
                        v-model="line.unitPrice"
                        :min="0"
                        :format-options="supplierPriceFormat(state.data.currency)"
                        :increment="false"
                        :decrement="false"
                        class="min-w-0 flex-1"
                      />
                      <USelect
                        v-model="line.pricingBasis"
                        :items="basisItems"
                        :aria-label="`Base du prix, ligne ${index + 1}`"
                        class="w-24 shrink-0"
                        @update:model-value="onBasisChange(line)"
                      />
                    </div>
                  </UFormField>
                  <UFormField
                    v-if="line.pricingBasis === 'piece'"
                    :name="`data.lines.${index}.piecesPerUnit`"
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
                        :aria-label="`Pièces par ${line.unit || 'unité'}, ligne ${index + 1}`"
                        size="sm"
                        class="w-20 shrink-0"
                      />
                      <span class="text-muted text-xs">pièces / {{ line.unit || "unité" }}</span>
                    </div>
                    <p v-if="line.piecesPerUnit" class="text-dimmed mt-1 text-xs tabular-nums">
                      =
                      {{
                        formatSupplierPrice(
                          (line.unitPrice || 0) * line.piecesPerUnit,
                          state.data.currency,
                        )
                      }}
                      / {{ line.unit || "unité" }}
                    </p>
                  </UFormField>
                </td>
                <td v-if="showTrips" class="px-3 py-2">
                  <UFormField :name="`data.lines.${index}.trips`">
                    <UInputNumber
                      v-model="line.trips"
                      :min="0"
                      :format-options="{ maximumFractionDigits: 2 }"
                      :increment="false"
                      :decrement="false"
                      class="w-full"
                    />
                  </UFormField>
                </td>
                <td class="px-3 py-2">
                  <UFormField :name="`data.lines.${index}.lossPercent`">
                    <UInputNumber
                      v-model="line.lossPercent"
                      :min="0"
                      :max="MAX_LOSS_PERCENT"
                      :format-options="PERCENT_FORMAT"
                      :increment="false"
                      :decrement="false"
                      placeholder="0 %"
                      :aria-label="`Perte prévue, ligne ${index + 1}`"
                      class="w-full"
                    />
                  </UFormField>
                </td>
                <td class="px-3 py-3 text-right tabular-nums">
                  <span class="text-highlighted font-semibold">
                    {{ formatFcfa(result.lines[index]?.unitCostFcfa ?? 0) }}
                  </span>
                  <p
                    v-if="perPiece(result.lines[index]?.unitCostFcfa, line)"
                    class="text-muted text-xs whitespace-nowrap"
                  >
                    {{ perPiece(result.lines[index]?.unitCostFcfa, line) }}
                  </p>
                  <p class="text-dimmed text-xs">
                    {{ formatCurrency(result.lines[index]?.goodsAmount ?? 0, state.data.currency) }}
                  </p>
                  <p v-if="(result.lines[index]?.lossFcfa ?? 0) > 0" class="text-error text-xs">
                    dont perte {{ formatFcfa(result.lines[index]?.lossFcfa ?? 0) }}
                  </p>
                </td>
                <td class="px-1 py-2">
                  <UButton
                    color="neutral"
                    variant="ghost"
                    :icon="icons.trash"
                    :aria-label="`Retirer la ligne ${index + 1}`"
                    :disabled="state.data.lines.length === 1"
                    @click="
                      state.data.lines = state.data.lines.filter((item) => item.key !== line.key)
                    "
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
        <UButton
          variant="soft"
          :icon="icons.plus"
          label="Ajouter une ligne"
          @click="state.data.lines.push(newLine())"
        />
        <UButton
          color="neutral"
          variant="ghost"
          :icon="icons.productAdd"
          label="Créer un produit"
          @click="createProductFor()"
        />
        <USwitch
          v-if="someHavePieces"
          v-model="wantsPiecePrices"
          class="ms-auto"
          label="Prix par pièce"
        />
      </div>
    </UPageCard>

    <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <UPageCard
        variant="subtle"
        title="Frais d'approche"
        :ui="{ container: 'lg:grid-cols-[minmax(0,1fr)]', wrapper: 'min-w-0' }"
      >
        <div class="grid gap-4 sm:grid-cols-3">
          <UFormField label="Fret : volume (CBM)" name="data.freightCbm">
            <UInputNumber
              v-model="state.data.freightCbm"
              :min="0"
              :step="0.1"
              :format-options="QUANTITY_FORMAT"
              class="w-full"
            />
          </UFormField>
          <UFormField label="Coût par CBM" name="data.freightRatePerCbmFcfa">
            <UInputNumber
              v-model="state.data.freightRatePerCbmFcfa"
              :min="0"
              :step="5000"
              :format-options="FCFA_FORMAT"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Répartition du fret"
            name="data.freightAllocation"
            :help="`Fret : ${formatFcfa(freightFcfa)}`"
          >
            <USelect
              v-model="state.data.freightAllocation"
              :items="allocationItems"
              class="w-full"
            />
          </UFormField>
        </div>

        <AllocationAdvice v-if="adviceItems.length > 0" :items="adviceItems" @apply="applyAdvice" />

        <UFormField name="data.fees">
          <div class="border-default overflow-x-auto rounded-lg border">
            <table class="w-full min-w-160 text-sm">
              <thead
                class="bg-muted text-muted text-left font-mono text-[11px] tracking-[0.06em] uppercase"
              >
                <tr>
                  <th class="px-3 py-2 font-medium">Autres frais</th>
                  <th class="w-32 px-3 py-2 font-medium">Montant</th>
                  <th class="w-24 px-3 py-2 font-medium">Devise</th>
                  <th class="w-48 px-3 py-2 font-medium">Répartition</th>
                  <th class="w-10" />
                </tr>
              </thead>
              <tbody class="divide-default divide-y">
                <tr v-for="(fee, index) in state.data.fees" :key="fee.key" class="align-top">
                  <td class="px-3 py-2">
                    <UFormField :name="`data.fees.${index}.label`">
                      <UInputMenu
                        v-model="fee.label"
                        mode="autocomplete"
                        :items="feeLabelItems"
                        class="w-full min-w-32"
                      />
                    </UFormField>
                  </td>
                  <td class="px-3 py-2">
                    <UInputNumber
                      v-model="fee.amount"
                      :min="0"
                      :format-options="feeAmountFormat(fee.currency)"
                      :increment="false"
                      :decrement="false"
                      class="w-full"
                    />
                  </td>
                  <td class="px-3 py-2">
                    <USelect
                      v-model="fee.currency"
                      :items="currencyItems"
                      :aria-label="`Devise du frais ${index + 1}`"
                      class="w-full"
                    />
                  </td>
                  <td class="px-3 py-2">
                    <USelect
                      v-model="fee.allocationMethod"
                      :items="allocationItems"
                      :aria-label="`Répartition du frais ${index + 1}`"
                      class="w-full"
                    />
                  </td>
                  <td class="px-1 py-2">
                    <UButton
                      color="neutral"
                      variant="ghost"
                      :icon="icons.trash"
                      :aria-label="`Retirer le frais ${index + 1}`"
                      @click="
                        state.data.fees = state.data.fees.filter((item) => item.key !== fee.key)
                      "
                    />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </UFormField>
        <div>
          <UButton
            variant="soft"
            :icon="icons.plus"
            label="Ajouter un frais"
            @click="state.data.fees.push(newFee())"
          />
        </div>
      </UPageCard>

      <PurchaseCostSummary
        title="Prix de revient"
        :costs="{
          ...result,
          totalFcfa: result.totalCostFcfa,
        }"
        :fee-lines="feeLines"
        class="lg:self-start"
      />
    </div>

    <UPageCard
      variant="subtle"
      title="Vente"
      :ui="{ container: 'lg:grid-cols-[minmax(0,1fr)]', wrapper: 'min-w-0' }"
    >
      <template #description>
        Réglez le prix de toutes les lignes d'un coup, puis ajustez celles que vous voulez : une
        ligne réglée à part garde son prix quand le réglage global change.
      </template>
      <div class="border-default flex flex-wrap items-end gap-3 rounded-lg border p-3">
        <UFormField label="Prix de vente de toutes les lignes">
          <div class="flex gap-1">
            <USelect
              v-model="globalPricing.mode"
              :items="globalModeItems"
              aria-label="Mode de prix global"
              class="w-44"
            />
            <UInputNumber
              v-model="globalPricing.value"
              :min="0"
              :format-options="PERCENT_FORMAT"
              aria-label="Taux global"
              class="w-32"
            />
          </div>
        </UFormField>
        <p class="text-muted min-w-0 flex-1 pb-2 text-sm">
          <template v-if="customPricingCount === 0">Toutes les lignes suivent ce réglage.</template>
          <template v-else>
            {{ customPricingCount }}
            {{ customPricingCount > 1 ? "lignes ont leur" : "ligne a son" }} propre prix.
          </template>
        </p>
        <UButton
          v-if="customPricingCount > 0"
          color="neutral"
          variant="outline"
          :icon="icons.undo"
          label="Tout remettre au réglage global"
          @click="followGlobalPricing(state.data.lines)"
        />
      </div>
      <div class="border-default overflow-x-auto rounded-lg border">
        <table class="w-full min-w-240 text-sm">
          <thead
            class="bg-muted text-muted text-left font-mono text-[11px] tracking-[0.06em] uppercase"
          >
            <tr>
              <th class="px-3 py-2 font-medium">Produit</th>
              <th class="px-3 py-2 text-right font-medium">Revient</th>
              <th class="w-80 px-3 py-2 font-medium">Prix de vente</th>
              <th class="px-3 py-2 text-right font-medium">Prix</th>
              <th class="px-3 py-2 text-right font-medium">Marge / unité</th>
              <th class="px-3 py-2 text-right font-medium">% revient</th>
              <th class="px-3 py-2 text-right font-medium">% vente</th>
              <th class="px-3 py-2 text-right font-medium">Marge totale</th>
            </tr>
          </thead>
          <tbody class="divide-default divide-y">
            <tr v-for="(line, index) in state.data.lines" :key="line.key" class="align-top">
              <td class="text-highlighted px-3 py-3 font-medium">
                {{ line.label || "—" }}
                <p class="text-dimmed text-xs font-normal">
                  {{ formatQty(line.qty || 0, line.unit) }}
                </p>
                <p
                  v-if="(result.lines[index]?.lostQty ?? 0) > 0"
                  class="text-error text-xs font-normal"
                >
                  {{ formatQty(result.lines[index]?.sellableQty ?? 0) }} à vendre après perte
                </p>
              </td>
              <td class="text-muted px-3 py-3 text-right tabular-nums">
                {{ formatFcfa(result.lines[index]?.unitCostFcfa ?? 0) }}
                <p
                  v-if="perPiece(result.lines[index]?.unitCostFcfa, line)"
                  class="text-xs whitespace-nowrap"
                >
                  {{ perPiece(result.lines[index]?.unitCostFcfa, line) }}
                </p>
              </td>
              <td class="px-3 py-2">
                <UFormField :name="`data.lines.${index}.pricing.value`">
                  <div class="flex gap-1">
                    <USelect
                      :model-value="line.pricing.mode"
                      :items="pricingModeItemsFor(line)"
                      :aria-label="`Mode de prix, ligne ${index + 1}`"
                      class="w-44 shrink-0"
                      @update:model-value="
                        onPricingModeChange(line, index, $event as SalePricingMode)
                      "
                    />
                    <UInputNumber
                      v-model="line.pricing.value"
                      :min="0"
                      :format-options="
                        line.pricing.mode === 'price' || line.pricing.mode === 'piece'
                          ? FCFA_FORMAT
                          : PERCENT_FORMAT
                      "
                      :aria-label="`Prix ou taux, ligne ${index + 1}`"
                      :increment="false"
                      :decrement="false"
                      class="min-w-32 flex-1"
                    />
                    <UButton
                      v-if="isCustomPricing(line)"
                      color="neutral"
                      variant="ghost"
                      :icon="icons.undo"
                      title="Revenir au réglage global"
                      :aria-label="`Revenir au réglage global, ligne ${index + 1}`"
                      @click="followGlobalPricing([line])"
                    />
                  </div>
                </UFormField>
              </td>
              <td class="text-highlighted px-3 py-3 text-right font-semibold tabular-nums">
                {{ formatFcfa(result.lines[index]?.salePriceFcfa ?? 0) }}
                <p
                  v-if="perPiece(result.lines[index]?.salePriceFcfa, line)"
                  class="text-muted text-xs font-normal whitespace-nowrap"
                >
                  {{ perPiece(result.lines[index]?.salePriceFcfa, line) }}
                </p>
              </td>
              <td
                class="px-3 py-3 text-right tabular-nums"
                :class="(result.lines[index]?.unitMarginFcfa ?? 0) < 0 ? 'text-error' : ''"
              >
                {{ formatFcfa(result.lines[index]?.unitMarginFcfa ?? 0) }}
              </td>
              <td class="text-muted px-3 py-3 text-right tabular-nums">
                {{ formatRate(result.lines[index]?.markupRate ?? null) }}
              </td>
              <td class="text-muted px-3 py-3 text-right tabular-nums">
                {{ formatRate(result.lines[index]?.marginRate ?? null) }}
              </td>
              <td
                class="px-3 py-3 text-right font-medium tabular-nums"
                :class="(result.lines[index]?.marginFcfa ?? 0) < 0 ? 'text-error' : 'text-success'"
              >
                {{ formatFcfa(result.lines[index]?.marginFcfa ?? 0) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="grid gap-4 sm:grid-cols-4">
        <div class="bg-elevated/50 rounded-lg px-4 py-3">
          <p class="text-muted text-xs">Prix de revient total</p>
          <p class="text-highlighted text-lg font-semibold tabular-nums">
            {{ formatFcfa(result.totalCostFcfa) }}
          </p>
          <p v-if="showLoss" class="text-error text-xs tabular-nums">
            dont {{ formatFcfa(result.lossFcfa) }} de pertes prévues
          </p>
        </div>
        <div class="bg-elevated/50 rounded-lg px-4 py-3">
          <p class="text-muted text-xs">Chiffre d'affaires prévu</p>
          <p class="text-highlighted text-lg font-semibold tabular-nums">
            {{ formatFcfa(result.revenueFcfa) }}
          </p>
        </div>
        <div class="bg-elevated/50 rounded-lg px-4 py-3">
          <p class="text-muted text-xs">Marge totale</p>
          <p
            class="text-lg font-semibold tabular-nums"
            :class="result.marginFcfa < 0 ? 'text-error' : 'text-success'"
          >
            {{ formatFcfa(result.marginFcfa) }}
          </p>
        </div>
        <div class="bg-elevated/50 rounded-lg px-4 py-3">
          <p class="text-muted text-xs">Taux de marge</p>
          <p class="text-highlighted text-lg font-semibold tabular-nums">
            {{ formatRate(result.markupRate) }}
            <span class="text-muted text-sm font-normal">sur revient</span>
          </p>
          <p class="text-muted text-xs tabular-nums">{{ formatRate(result.marginRate) }} du CA</p>
        </div>
      </div>
    </UPageCard>

    <AttachmentsCard
      v-model:pending="pendingFiles"
      :owner="simulation ? { id: simulation.id, type: 'simulation' } : null"
    />

    <DocumentImportModal v-model:open="importOpen" target="simulation" @apply="applyImport" />
    <ProductFormModal
      v-model:open="productModalOpen"
      :initial="productInitial"
      :initial-photo="productInitialPhoto"
      @saved="onProductCreated"
    />
  </UForm>
</template>
