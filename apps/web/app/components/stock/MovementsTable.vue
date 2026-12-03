<script setup lang="ts">
import type { MovementType } from "@G-stock/core/enums";
import {
  formatDate,
  formatDateTime,
  formatFcfa,
  formatQty,
} from "@G-stock/core/format";
import { MOVEMENT_TYPE_LABELS } from "@G-stock/core/labels";
import type { TableColumn } from "@nuxt/ui";
import { keepPreviousData, useQuery } from "@tanstack/vue-query";
import type { Row } from "@tanstack/vue-table";

import DataTable from "~/components/common/DataTable.vue";
import type { StockMovementRow } from "~/types/api";

const { filters = {}, showProduct = true } = defineProps<{
  filters?: {
    productId?: string | null;
    type?: MovementType | null;
    from?: Date | null;
    to?: Date | null;
  };
  showProduct?: boolean;
}>();

/** `stacked` : les filtres sont dans le menu « Filtres », l'un sous l'autre. */
defineSlots<{ filters?: (props: { stacked: boolean }) => unknown }>();

const icons = useIcons();
const { $orpc } = useNuxtApp();
const page = ref(1);
const pageSize = ref(25);
const SEARCH_DEBOUNCE_MS = 300;
const search = ref("");
const debouncedSearch = refDebounced(search, SEARCH_DEBOUNCE_MS);
const sorting = ref<{ desc: boolean; id: string }[]>([]);
/** Ventes annulées : leur sortie et leur retour en stock, masqués par défaut. */
const showCancelled = ref(false);
const MOVEMENT_SORT_KEYS = [
  "occurredAt",
  "createdAt",
  "productName",
  "qty",
  "unitCostFcfa",
] as const;
const sort = computed(() => {
  const [first] = sorting.value;
  const id = MOVEMENT_SORT_KEYS.find((key) => key === first?.id);
  return first && id ? { desc: first.desc, id } : null;
});
watch([debouncedSearch, sort, showCancelled], () => {
  page.value = 1;
});

watch(
  () => filters,
  () => {
    page.value = 1;
  },
  { deep: true }
);

const activeFilters = computed(
  () =>
    [filters.productId, filters.type, filters.from || filters.to].filter(
      Boolean
    ).length
);

const movements = useQuery(
  computed(() => ({
    ...$orpc.stock.movements.list.queryOptions({
      input: {
        ...filters,
        page: page.value,
        pageSize: pageSize.value,
        search: debouncedSearch.value || null,
        showCancelled: showCancelled.value,
        sort: sort.value,
      },
    }),
    placeholderData: keepPreviousData,
  }))
);

const typeColors = {
  adjustment: "warning",
  in: "success",
  out: "info",
} as const;

/** La vente du client, ou la commande du fournisseur, d'où vient le mouvement. */
const partyLink = (party: NonNullable<StockMovementRow["party"]>) =>
  party.kind === "customer" ? `/ventes/${party.id}` : `/achats/${party.id}`;

/** Mouvement d'une vente annulée : affiché en retrait, il ne compte pas dans le stock. */
const rowMeta = {
  class: {
    tr: (row: Row<StockMovementRow>) => (row.original.voided ? "opacity-60" : ""),
  },
};

const rightAligned = { class: { td: "text-right", th: "text-right" } };
const columns = computed<TableColumn<StockMovementRow>[]>(() => [
  { accessorKey: "occurredAt", enableHiding: false, header: "Date" },
  showProduct
    ? { accessorKey: "productName", header: "Produit" }
    : { accessorKey: "lotCode", header: "Lot" },
  { accessorKey: "type", header: "Type" },
  { accessorKey: "qty", header: "Quantité", meta: rightAligned },
  { accessorKey: "stockAfter", header: "Stock après", meta: rightAligned },
  { accessorKey: "unitCostFcfa", header: "Valeur", meta: rightAligned },
  { accessorKey: "reason", header: "Motif" },
  { accessorKey: "createdAt", header: "Enregistré le" },
]);
</script>

<template>
  <DataTable
    v-model:page="page"
    v-model:page-size="pageSize"
    :data="movements.data.value?.items ?? []"
    :columns="columns"
    :loading="movements.isFetching.value"
    :total="movements.data.value?.total ?? 0"
    v-model:search="search"
    v-model:sorting="sorting"
    :server-sortable="[...MOVEMENT_SORT_KEYS]"
    filters-menu
    :active-filters="activeFilters"
    search-placeholder="Produit, lot, motif, client…"
    :item-label="['mouvement', 'mouvements']"
    storage-key="movements-v2"
    :meta="rowMeta"
  >
    <template #toolbar>
      <UTooltip
        text="Une vente annulée laisse une sortie et son retour en stock, qui s'annulent : affichez-les pour les voir."
      >
        <USwitch v-model="showCancelled" label="Ventes annulées" />
      </UTooltip>
    </template>

    <template v-if="$slots.filters" #filters="{ stacked }">
      <slot name="filters" :stacked="stacked" />
    </template>

    <template #occurredAt-cell="{ row }">
      <span class="text-highlighted font-medium whitespace-nowrap">{{
        formatDate(row.original.occurredAt)
      }}</span>
    </template>

    <template #createdAt-cell="{ row }">
      <span class="text-muted whitespace-nowrap">{{
        formatDateTime(row.original.createdAt)
      }}</span>
      <p class="text-dimmed text-xs">
        par {{ row.original.authorName ?? "—" }}
      </p>
    </template>

    <template #productName-cell="{ row }">
      <NuxtLink
        :to="`/produits/${row.original.productId}`"
        class="text-highlighted font-medium hover:underline"
      >
        {{ row.original.productName }}
      </NuxtLink>
      <p class="text-dimmed font-mono text-xs">{{ row.original.lotCode }}</p>
    </template>

    <template #lotCode-cell="{ row }">
      <span class="font-mono text-xs">{{ row.original.lotCode }}</span>
    </template>

    <template #type-cell="{ row }">
      <div class="flex flex-col items-start gap-1">
        <UBadge
          :color="typeColors[row.original.type]"
          variant="subtle"
          size="sm"
        >
          {{ MOVEMENT_TYPE_LABELS[row.original.type] }}
        </UBadge>
        <UBadge
          v-if="row.original.referenceType === 'loss'"
          color="error"
          variant="outline"
          size="sm"
          :icon="icons.stockMissing"
        >
          Perte
        </UBadge>
        <UBadge
          v-if="row.original.voided"
          color="neutral"
          variant="outline"
          size="sm"
          :icon="icons.cancel"
        >
          Vente annulée
        </UBadge>
      </div>
    </template>

    <template #qty-cell="{ row }">
      <span
        class="font-medium tabular-nums"
        :class="[
          row.original.qty >= 0 ? 'text-success' : 'text-error',
          row.original.voided ? 'line-through' : '',
        ]"
      >
        {{ row.original.qty > 0 ? "+" : ""
        }}{{ formatQty(row.original.qty, row.original.productUnit) }}
      </span>
    </template>

    <template #stockAfter-cell="{ row }">
      <span
        class="font-medium tabular-nums"
        :class="row.original.stockAfter < 0 ? 'text-error' : ''"
      >
        {{ formatQty(row.original.stockAfter, row.original.productUnit) }}
      </span>
    </template>

    <template #unitCostFcfa-cell="{ row }">
      <span class="tabular-nums">{{
        formatFcfa(Math.abs(row.original.qty) * row.original.unitCostFcfa)
      }}</span>
      <p class="text-dimmed text-xs">
        {{ formatFcfa(row.original.unitCostFcfa) }} / u.
      </p>
    </template>

    <template #reason-cell="{ row }">
      <span
        class="text-muted line-clamp-2 max-w-64"
        :title="row.original.reason ?? undefined"
      >
        {{ row.original.reason ?? "—" }}
      </span>
      <p v-if="row.original.party" class="mt-0.5 max-w-64 text-xs">
        <NuxtLink
          :to="partyLink(row.original.party)"
          class="text-dimmed hover:text-default truncate hover:underline"
          :title="row.original.party.name"
        >
          {{ row.original.party.name }}
        </NuxtLink>
      </p>
    </template>

    <template #empty>
      <div class="text-muted py-8 text-center">
        Aucun mouvement pour ces critères.
      </div>
    </template>
  </DataTable>
</template>
