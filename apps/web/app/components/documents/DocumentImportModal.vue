<script setup lang="ts">
import { AI_PROVIDER_PRESETS } from "@G-stock/core/ai-providers";
import { normalizeLabel } from "@G-stock/core/comparison";
import {
  importedLineIssues,
  withCatalogProduct,
  withoutCatalogProduct,
} from "@G-stock/core/document-import";
import type { ImportIssue, ImportedDocument } from "@G-stock/core/document-import";
import type { PurchaseCurrency } from "@G-stock/core/enums";
import { ACCEPTED_FILES, MAX_FILE_BYTES, formatFileSize } from "@G-stock/core/files";
import { uuidv7 } from "@G-stock/core/ids";
import { unitPriceOfStockUnit } from "@G-stock/core/purchasing";
import { useQuery } from "@tanstack/vue-query";

import ImportReview from "~/components/documents/ImportReview.vue";
import AiSettings from "~/components/settings/AiSettings.vue";
import type {
  DocumentImport,
  ExistingProductMode,
  ImportTarget,
  ReviewFee,
  ReviewLine,
} from "~/utils/documentImport";
import type { DocumentPart } from "~/utils/documentParts";

/**
 * Import d'un devis ou d'une facture fournisseur : choisir les documents, les faire lire par
 * l'IA, relire, puis remplir le formulaire. L'IA n'enregistre jamais rien elle-même.
 */
const { target } = defineProps<{ target: ImportTarget }>();
const open = defineModel<boolean>("open", { required: true });
const emit = defineEmits<{ apply: [result: DocumentImport] }>();

const icons = useIcons();
const notify = useNotify();
const { $orpc } = useNuxtApp();
const invalidateStock = useInvalidateStock();
const isDesktopSize = useMediaQuery("(min-width: 768px)");

const status = useQuery(
  computed(() => ({ ...$orpc.ai.status.queryOptions(), enabled: open.value })),
);
const products = useQuery(
  computed(() => ({ ...$orpc.products.list.queryOptions({ input: {} }), enabled: open.value })),
);
const providerLabel = computed(() =>
  status.data.value?.provider ? AI_PROVIDER_PRESETS[status.data.value.provider].label : "l'IA",
);
const isLocalProvider = computed(() => status.data.value?.provider === "ollama");

type Step = "pick" | "reading" | "review";
const step = ref<Step>("pick");
const files = ref<File[]>([]);
const instructions = ref("");
const failure = ref<string | null>(null);

// Choix des documents
const addFiles = (added: readonly File[]) => {
  const tooLarge = added.filter((file) => file.size > MAX_FILE_BYTES);
  if (tooLarge.length > 0) {
    notify.error(
      "Fichier trop lourd",
      new Error(`${tooLarge.map((file) => file.name).join(", ")} : 25 Mo au plus par fichier.`),
    );
  }
  files.value = [...files.value, ...added.filter((file) => file.size <= MAX_FILE_BYTES)];
};
const onFilesPicked = (picked: File[] | null | undefined) => {
  addFiles(picked ?? []);
};
const onReject = (rejected: File[]) => {
  notify.error(
    "Type de fichier refusé",
    new Error(
      `${rejected.map((file) => file.name).join(", ")} : PDF, image ou Excel (.xlsx) seulement.`,
    ),
  );
};
const removeFile = (index: number) => {
  files.value = files.value.filter((_, position) => position !== index);
};

/** Une capture copiée (WhatsApp, WeChat…) se colle directement avec Ctrl+V. */
let pastedCount = 0;
useEventListener("paste", (event: ClipboardEvent) => {
  const pasted = [...(event.clipboardData?.files ?? [])];
  if (
    !open.value ||
    step.value !== "pick" ||
    !status.data.value?.configured ||
    pasted.length === 0
  ) {
    return;
  }
  event.preventDefault();
  addFiles(
    pasted.map((file) => {
      if (!file.type.startsWith("image/")) {
        return file;
      }
      pastedCount += 1;
      return new File([file], `Image collée ${pastedCount}.${file.type.split("/")[1]}`, {
        type: file.type,
      });
    }),
  );
});

// Lecture
const progress = ref("");
const elapsedSeconds = ref(0);
const timer = useIntervalFn(
  () => {
    elapsedSeconds.value += 1;
  },
  1000,
  { immediate: false },
);
const elapsed = computed(() => {
  const minutes = Math.floor(elapsedSeconds.value / 60);
  return `${minutes}:${String(elapsedSeconds.value % 60).padStart(2, "0")}`;
});
let controller: AbortController | null = null;

const parts = shallowRef<DocumentPart[]>([]);
const imported = shallowRef<ImportedDocument | null>(null);
const currency = ref<PurchaseCurrency>();
const lines = ref<ReviewLine[]>([]);
const fees = ref<ReviewFee[]>([]);

// Catalogue : ces choix sont gardés d'un import à l'autre, sur ce poste.
const existingMode = useLocalStorage<ExistingProductMode>("gstock-import-existants", "use");
const wantsCreation = useLocalStorage("gstock-import-creation", true);
const wantsPhotos = useLocalStorage("gstock-import-photos", true);
/** Une commande ne contient que des produits du catalogue : les inconnus y sont toujours créés. */
const createsProducts = computed(() => target === "purchase" || wantsCreation.value);

/** Articles déjà au catalogue et pas encore tranchés : employés d'office, ou laissés en attente. */
const applyExistingMode = () => {
  for (const line of lines.value) {
    if (line.match && !line.decided) {
      Object.assign(
        line,
        existingMode.value === "use"
          ? withCatalogProduct(line, line.match.product)
          : withoutCatalogProduct(line, line.proposedName),
      );
    }
  }
};
watch(existingMode, applyExistingMode);

const startReview = async (document: ImportedDocument) => {
  const photos = await findLinePhotos(document.lines, parts.value);
  imported.value = document;
  currency.value = document.currency ?? undefined;
  lines.value = document.lines.map((line, index) => ({
    ...line,
    decided: false,
    included: true,
    key: uuidv7(),
    photo: photos[index] ?? null,
  }));
  applyExistingMode();
  fees.value = document.fees.map((fee) => ({ ...fee, included: true, key: uuidv7() }));
  step.value = "review";
};

const read = async () => {
  const reading = new AbortController();
  controller = reading;
  failure.value = null;
  elapsedSeconds.value = 0;
  step.value = "reading";
  timer.resume();
  try {
    const prepared = await prepareDocuments(
      files.value,
      (label) => {
        progress.value = `Préparation : ${label}`;
      },
      reading.signal,
    );
    parts.value = prepared;
    progress.value = `Lecture par ${providerLabel.value}…`;
    const document = await $orpc.ai.readDocuments.call(
      {
        instructions: instructions.value,
        // Les photos découpées restent ici : l'IA voit déjà la page entière.
        parts: prepared.map(({ image, label, text }) => ({ image, label, text })),
      },
      { signal: reading.signal },
    );
    if (!reading.signal.aborted) {
      progress.value = "Photos des articles…";
      await startReview(document);
    }
  } catch (error) {
    if (!reading.signal.aborted) {
      failure.value = error instanceof Error ? error.message : "Veuillez réessayer.";
      step.value = "pick";
    }
  } finally {
    if (controller === reading) {
      timer.pause();
    }
  }
};
const cancelReading = () => {
  controller?.abort();
  step.value = "pick";
};
const restart = () => {
  imported.value = null;
  parts.value = [];
  step.value = "pick";
};
const reset = () => {
  restart();
  files.value = [];
  instructions.value = "";
  failure.value = null;
};
onBeforeUnmount(() => {
  controller?.abort();
});

// Validation
const BLOCKING_ISSUES: ReadonlySet<ImportIssue> = new Set([
  "name_missing",
  "pieces_missing",
  "qty_missing",
  "weight_missing",
]);
const includedLines = computed(() => lines.value.filter((line) => line.included));
const isWaiting = (line: ReviewLine) => line.match !== null && !line.productId && !line.decided;
const incompleteCount = computed(
  () =>
    includedLines.value.filter(
      (line) =>
        isWaiting(line) || importedLineIssues(line).some((issue) => BLOCKING_ISSUES.has(issue)),
    ).length,
);
const missingProducts = computed(() =>
  createsProducts.value
    ? includedLines.value.filter((line) => !line.productId && !isWaiting(line))
    : [],
);
const productsToCreate = computed(
  () => new Set(missingProducts.value.map((line) => normalizeLabel(line.name))).size,
);
const plural = (count: number, word: string) => `${count} ${word}${count > 1 ? "s" : ""}`;
const applyLabel = computed(() =>
  [
    `Reprendre ${plural(includedLines.value.length, "ligne")}`,
    productsToCreate.value > 0 ? ` et créer ${plural(productsToCreate.value, "produit")}` : "",
  ].join(""),
);
const canApply = computed(
  () =>
    currency.value !== undefined && includedLines.value.length > 0 && incompleteCount.value === 0,
);

const applying = ref(false);
const isPackSize = (pieces: number | null): pieces is number =>
  pieces !== null && Number.isInteger(pieces) && pieces >= 2;

const createMissingProducts = async (documentCurrency: PurchaseCurrency) => {
  const missing = missingProducts.value;
  if (missing.length === 0) {
    return;
  }
  const { created, ids } = await $orpc.products.ensure.call({
    items: missing.map((line) => ({
      category: line.category,
      name: line.name,
      piecesPerUnit: isPackSize(line.piecesPerUnit) ? line.piecesPerUnit : null,
      reference: line.supplierCode,
      // Le prix de référence d'un produit est en RMB : un devis en dollars ne le renseigne pas.
      referencePriceRmb:
        documentCurrency === "rmb" && line.unitPrice
          ? unitPriceOfStockUnit({ ...line, unitPrice: line.unitPrice })
          : null,
      unit: line.unit.trim() || "unité",
    })),
  });
  for (const [index, line] of missing.entries()) {
    line.productId = ids[index] ?? null;
  }
  await invalidateStock();
  if (created > 0) {
    notify.success(`${plural(created, "produit")} ajouté${created > 1 ? "s" : ""} au catalogue`);
  }
};

/** Les produits déjà au catalogue mais sans catégorie reçoivent celle retenue à la relecture. */
const fillCategories = async () => {
  const unclassified = new Set(
    (products.data.value ?? []).filter((product) => !product.category).map(({ id }) => id),
  );
  const items = includedLines.value.flatMap(({ category, productId }) =>
    productId && unclassified.has(productId) && category?.trim()
      ? [{ category: category.trim(), id: productId }]
      : [],
  );
  if (items.length > 0) {
    await $orpc.products.fillMissingCategories.call({ items });
    await invalidateStock();
  }
};

/** Les lignes sont reprises même si une photo échoue : elle pourra être ajoutée au produit. */
const savePhotos = async () => {
  if (!wantsPhotos.value) {
    return;
  }
  const items = includedLines.value.flatMap(({ photo, productId }) =>
    photo && productId ? [{ id: productId, photo }] : [],
  );
  if (items.length === 0) {
    return;
  }
  try {
    const { added } = await $orpc.products.addMissingPhotos.call({ items });
    if (added > 0) {
      await invalidateStock();
      notify.success(`${plural(added, "photo")} ajoutée${added > 1 ? "s" : ""} aux produits`);
    }
  } catch (error) {
    notify.error("Photos non enregistrées", error);
  }
};

const apply = async () => {
  if (!currency.value || !imported.value) {
    return;
  }
  applying.value = true;
  try {
    const accepted = includedLines.value;
    await fillCategories();
    await createMissingProducts(currency.value);
    await savePhotos();
    emit("apply", {
      currency: currency.value,
      documentNumber: imported.value.documentNumber,
      fees: fees.value.filter((fee) => fee.included),
      files: [...files.value],
      freightCbm: imported.value.freightCbm,
      lines: accepted.map((line) => ({ ...line, photo: wantsPhotos.value ? line.photo : null })),
      supplierName: imported.value.supplierName,
    });
    open.value = false;
    reset();
  } catch (error) {
    notify.error("Produits impossibles à créer", error);
  } finally {
    applying.value = false;
  }
};

const keepOpenOnOutsideClick = (event: Event) => {
  event.preventDefault();
};
</script>

<template>
  <UModal
    v-model:open="open"
    title="Importer un document"
    description="L'IA lit le devis ou la facture ; vous vérifiez, puis le formulaire est rempli."
    :fullscreen="!isDesktopSize"
    :content="{ onInteractOutside: keepOpenOnOutsideClick }"
    :ui="{
      body: 'sm:px-6 sm:py-5',
      content:
        step === 'review'
          ? 'md:h-[calc(100dvh-3rem)] md:w-[calc(100vw-3rem)] md:max-w-[100rem]'
          : 'md:max-w-2xl',
      footer: 'flex-wrap justify-end gap-2',
    }"
  >
    <template #body>
      <div v-if="status.isPending.value" class="text-muted py-8 text-center text-sm">
        Chargement…
      </div>

      <div v-else-if="!status.data.value?.configured" class="space-y-4">
        <UAlert
          color="info"
          variant="subtle"
          :icon="icons.ai"
          title="Choisissez d'abord votre fournisseur d'IA"
          description="À faire une seule fois ; vous retrouverez ces réglages dans les Paramètres."
        />
        <AiSettings />
      </div>

      <div v-else-if="step === 'pick'" class="space-y-4">
        <UAlert
          v-if="failure"
          color="error"
          variant="subtle"
          :icon="icons.error"
          title="Lecture impossible"
          :description="failure"
        />
        <UFileUpload
          :model-value="[] as File[]"
          reset
          multiple
          :accept="ACCEPTED_FILES"
          :preview="false"
          :icon="icons.upload"
          label="Déposez vos documents, ou cliquez pour choisir"
          description="PDF, photos, captures d'écran ou Excel. Ctrl+V colle une image copiée."
          class="min-h-40 w-full"
          @update:model-value="onFilesPicked"
          @reject="onReject"
        />
        <ul
          v-if="files.length > 0"
          class="divide-default border-default divide-y rounded-lg border text-sm"
        >
          <li
            v-for="(file, index) in files"
            :key="`${file.name}-${index}`"
            class="flex items-center gap-3 px-3 py-2"
          >
            <span class="text-highlighted min-w-0 flex-1 truncate">{{ file.name }}</span>
            <span class="text-dimmed text-xs">{{ formatFileSize(file.size) }}</span>
            <UButton
              color="neutral"
              variant="ghost"
              size="xs"
              :icon="icons.trash"
              :aria-label="`Retirer ${file.name}`"
              @click="removeFile(index)"
            />
          </li>
        </ul>
        <UFormField label="Précision pour l'IA (facultative)">
          <UTextarea
            v-model="instructions"
            :rows="2"
            autoresize
            :maxlength="1000"
            placeholder="Ex. : les prix sont par carton de 12 ; ignorer la dernière page."
            class="w-full"
          />
        </UFormField>
        <p class="text-muted text-xs">
          <template v-if="isLocalProvider">
            Les documents sont lus par le modèle installé sur ce PC.
          </template>
          <template v-else>
            Ces documents et les noms de vos produits seront envoyés à {{ providerLabel }}.
          </template>
          Ils seront joints à {{ target === "simulation" ? "la simulation" : "la commande" }}.
        </p>
      </div>

      <div v-else-if="step === 'reading'" class="space-y-3 py-8 text-center" aria-live="polite">
        <UIcon :name="icons.loading" class="text-muted mx-auto size-8 animate-spin" />
        <p class="text-highlighted text-sm">{{ progress }}</p>
        <p class="text-muted text-xs tabular-nums">
          {{ elapsed }} · un long devis peut demander quelques minutes
        </p>
      </div>

      <ImportReview
        v-else-if="imported"
        v-model:currency="currency"
        v-model:lines="lines"
        v-model:fees="fees"
        v-model:existing-mode="existingMode"
        v-model:creates-products="wantsCreation"
        v-model:saves-photos="wantsPhotos"
        :target="target"
        :document="imported"
        :parts="parts"
        :products="products.data.value ?? []"
      />
    </template>

    <template v-if="status.data.value?.configured" #footer>
      <template v-if="step === 'pick'">
        <UButton color="neutral" variant="outline" label="Fermer" @click="open = false" />
        <UButton
          :icon="icons.ai"
          label="Lire les documents"
          :disabled="files.length === 0"
          @click="read"
        />
      </template>
      <UButton
        v-else-if="step === 'reading'"
        color="neutral"
        variant="outline"
        label="Annuler"
        @click="cancelReading"
      />
      <template v-else>
        <p v-if="incompleteCount > 0" class="text-warning me-auto text-sm">
          {{ plural(incompleteCount, "ligne") }} à compléter, à confirmer ou à décocher
        </p>
        <UButton
          color="neutral"
          variant="outline"
          label="Changer de document"
          :disabled="applying"
          @click="restart"
        />
        <UButton
          :icon="icons.check"
          :label="applyLabel"
          :disabled="!canApply"
          :loading="applying"
          @click="apply"
        />
      </template>
    </template>
  </UModal>
</template>
