<script setup lang="ts">
import { PAYMENT_METHODS } from "@G-stock/core/enums";
import type { PaymentMethod } from "@G-stock/core/enums";
import { formatDate, formatFcfa } from "@G-stock/core/format";
import { PAYMENT_METHOD_LABELS } from "@G-stock/core/labels";
import type { TableColumn, TabsItem } from "@nuxt/ui";
import { keepPreviousData, useQuery } from "@tanstack/vue-query";
import type { Row } from "@tanstack/vue-table";

import DataTable from "~/components/common/DataTable.vue";
import DateRangeField from "~/components/common/DateRangeField.vue";
import KpiCard from "~/components/common/KpiCard.vue";
import type { CashbookEntry, CashbookPeriod } from "~/types/api";

/**
 * Journal des encaissements, comme le cahier « Recette du jour » : l'argent réellement reçu
 * (paiements des ventes du jour et des créances), moins l'argent rendu (reprises remboursées,
 * ventes annulées), avec la colonne de cumul. Par jour, semaine ou mois, ou opération par
 * opération ; un clic sur une période ouvre son détail.
 */
type Group = "day" | "entry" | "month" | "week";

const icons = useIcons();
const { $orpc } = useNuxtApp();

const group = ref<Group>("day");
const groupItems: TabsItem[] = [
  { label: "Jour", value: "day" },
  { label: "Semaine", value: "week" },
  { label: "Mois", value: "month" },
  { label: "Détail", value: "entry" },
];

// Filtres : ils s'appliquent aux chiffres du haut comme au tableau.
const from = ref("");
const to = ref("");
const method = ref<PaymentMethod | typeof ALL>(ALL);
const showCancelled = ref(false);
const methodItems = [
  { label: "Tous les moyens", value: ALL },
  ...PAYMENT_METHODS.map((value) => ({
    label: PAYMENT_METHOD_LABELS[value],
    value,
  })),
];
const hasFilters = computed(() => from.value !== "" || to.value !== "" || method.value !== ALL);
const resetFilters = () => {
  from.value = "";
  to.value = "";
  method.value = ALL;
};

const page = ref(1);
const pageSize = ref(25);
const SEARCH_DEBOUNCE_MS = 300;
const search = ref("");
const debouncedSearch = refDebounced(search, SEARCH_DEBOUNCE_MS);
const sorting = ref<{ desc: boolean; id: string }[]>([]);
const sort = computed(() => {
  const [first] = sorting.value;
  return first?.id === "date" ? { desc: first.desc, id: "date" as const } : null;
});
watch([group, from, to, method, showCancelled, debouncedSearch, sort], () => {
  page.value = 1;
});

const cashbook = useQuery(
  computed(() => ({
    ...$orpc.payments.cashbook.queryOptions({
      input: {
        ...periodBounds(from.value, to.value),
        groupBy: group.value,
        method: method.value === ALL ? null : method.value,
        page: page.value,
        pageSize: pageSize.value,
        search: debouncedSearch.value || null,
        showCancelled: group.value === "entry" && showCancelled.value,
        sort: sort.value,
      },
    }),
    placeholderData: keepPreviousData,
  })),
);
const data = computed(() => cashbook.data.value);
/**
 * Regroupement des données affichées : pendant le chargement d'un autre regroupement, l'écran
 * garde les anciennes lignes avec leurs propres libellés (jamais des jours libellés en mois).
 */
const shownGroup = computed<Group>(() => data.value?.groupBy ?? group.value);
const summary = computed(() => data.value?.summary);

/** Ouvre le détail d'une période : ses paiements un à un. */
const openPeriod = (period: CashbookPeriod) => {
  from.value = period.start;
  to.value = period.end;
  group.value = "entry";
};

// Chiffres du haut
const plural = (count: number, word: string) => `${count} ${word}${count > 1 ? "s" : ""}`;
const percentFormat = new Intl.NumberFormat("fr-FR", {
  maximumFractionDigits: 0,
  style: "percent",
});
const netTrend = computed(() => {
  const current = summary.value;
  return current && current.previousNetFcfa !== null
    ? trendRatio(current.netFcfa, current.previousNetFcfa)
    : null;
});
const netHint = computed(() => {
  const current = summary.value;
  if (!current) {
    return "";
  }
  const parts = [plural(current.count, "paiement")];
  if (current.receivablesFcfa > 0) {
    parts.push(`dont ${formatFcfa(current.receivablesFcfa)} de créances`);
  }
  if (current.refundedFcfa > 0) {
    parts.push(`${formatFcfa(current.refundedFcfa)} rendus`);
  }
  return parts.join(" · ");
});
const methodShare = (value: PaymentMethod) => {
  const current = summary.value;
  if (!current || current.netFcfa <= 0) {
    return "";
  }
  return `${percentFormat.format(current.byMethod[value] / current.netFcfa)} de l'encaissé`;
};
const cumulSince = computed(() =>
  data.value?.firstDate ? `cumul depuis le ${formatDate(data.value.firstDate)}` : "",
);

// Libellés des périodes
const monthFormat = new Intl.DateTimeFormat("fr-FR", {
  month: "long",
  year: "numeric",
});
const periodLabel = (period: CashbookPeriod) => {
  if (shownGroup.value === "month") {
    const label = monthFormat.format(fromDateInputValue(period.start));
    return label.charAt(0).toUpperCase() + label.slice(1);
  }
  if (shownGroup.value === "week") {
    return `Semaine du ${formatDate(fromDateInputValue(period.start))}`;
  }
  return formatDate(fromDateInputValue(period.start));
};
const periodSubLabel = (period: CashbookPeriod) => {
  if (shownGroup.value === "week") {
    return `au ${formatDayLabel(period.end)}`;
  }
  return shownGroup.value === "day" ? formatDayLabel(period.start).split(" ")[0] : "";
};

const rightAligned = { class: { td: "text-right", th: "text-right" } };
// Comme le cahier : la date, ce qui est entré, le cumul ; le détail ensuite.
const periodColumns = computed<TableColumn<CashbookPeriod>[]>(() => [
  { accessorKey: "start", enableHiding: false, header: "Période", id: "date" },
  { accessorKey: "netFcfa", enableSorting: false, header: "Encaissé", meta: rightAligned },
  { accessorKey: "cumulFcfa", enableSorting: false, header: "Cumul", meta: rightAligned },
  ...PAYMENT_METHODS.map((value): TableColumn<CashbookPeriod> => ({
    accessorFn: (period) => period.byMethod[value],
    enableSorting: false,
    header: PAYMENT_METHOD_LABELS[value],
    id: value,
    meta: rightAligned,
  })),
  { accessorKey: "refundedFcfa", enableSorting: false, header: "Rendu", meta: rightAligned },
  {
    accessorKey: "receivablesFcfa",
    enableSorting: false,
    header: "Dont créances",
    meta: rightAligned,
  },
  { accessorKey: "count", enableSorting: false, header: "Paiements", meta: rightAligned },
]);

const entryColumns: TableColumn<CashbookEntry>[] = [
  { accessorKey: "date", enableHiding: false, header: "Date" },
  { accessorKey: "customerName", enableSorting: false, header: "Client" },
  { accessorKey: "amountFcfa", enableSorting: false, header: "Montant", meta: rightAligned },
  { accessorKey: "cumulFcfa", enableSorting: false, header: "Cumul", meta: rightAligned },
  { accessorKey: "saleReference", enableSorting: false, header: "Vente" },
  { accessorKey: "method", enableSorting: false, header: "Moyen" },
  { accessorKey: "note", enableSorting: false, header: "Détail" },
  { accessorKey: "createdByName", enableSorting: false, header: "Saisi par" },
];

const timeFormat = new Intl.DateTimeFormat("fr-FR", { timeStyle: "short" });
const kindLabels: Record<CashbookEntry["kind"], string> = {
  cancel_refund: "Vente annulée",
  payment: "Paiement",
  return_refund: "Reprise remboursée",
};
const amountClass = (value: number) => (value < 0 ? "text-error" : "text-highlighted");
const fcfaOrDash = (value: number) => (value === 0 ? "—" : formatFcfa(value));

const periodItemLabels: Record<Group, [string, string]> = {
  day: ["jour", "jours"],
  entry: ["opération", "opérations"],
  month: ["mois", "mois"],
  week: ["semaine", "semaines"],
};
/** Un paiement annulé reste lisible, mais en retrait. */
const entryRowMeta = {
  class: {
    tr: (row: Row<CashbookEntry>) => (row.original.cancelled ? "opacity-60" : ""),
  },
};
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center gap-2">
      <DateRangeField v-model:from="from" v-model:to="to" class="w-full sm:w-72" />
      <USelect
        v-model="method"
        :items="methodItems"
        aria-label="Moyen de paiement"
        class="w-full sm:w-44"
      />
      <UButton
        v-if="hasFilters"
        color="neutral"
        variant="ghost"
        :icon="icons.close"
        label="Réinitialiser"
        @click="resetFilters"
      />
      <UTabs
        v-model="group"
        :items="groupItems"
        :content="false"
        size="sm"
        aria-label="Regrouper par"
        class="w-full sm:ms-auto sm:w-auto"
      />
    </div>

    <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <KpiCard
        label="Encaissé"
        :icon="icons.revenue"
        color="success"
        :loading="cashbook.isPending.value"
        :value="formatFcfa(summary?.netFcfa ?? 0)"
        :trend="netTrend"
        trend-label="Par rapport à la période précédente, de même durée"
        :series="data?.series.all ?? []"
        :format="formatFcfa"
        :hint="netHint"
      />
      <KpiCard
        v-for="value in PAYMENT_METHODS"
        :key="value"
        :label="PAYMENT_METHOD_LABELS[value]"
        :loading="cashbook.isPending.value"
        :value="formatFcfa(summary?.byMethod[value] ?? 0)"
        :hint="methodShare(value)"
        :series="data?.series.byMethod[value] ?? []"
        :format="formatFcfa"
      />
    </div>

    <DataTable
      v-if="shownGroup === 'entry'"
      v-model:page="page"
      v-model:page-size="pageSize"
      v-model:search="search"
      v-model:sorting="sorting"
      title="Paiements un à un"
      :description="cumulSince"
      :data="data?.entries ?? []"
      :columns="entryColumns"
      :loading="cashbook.isFetching.value"
      :total="data?.total ?? 0"
      :server-sortable="['date']"
      search-placeholder="Client, n° de vente…"
      :item-label="['opération', 'opérations']"
      storage-key="cashbook-entries"
      :meta="entryRowMeta"
    >
      <template #toolbar>
        <USwitch v-model="showCancelled" label="Annulés" />
      </template>

      <template #date-cell="{ row }">
        <span class="text-highlighted font-medium whitespace-nowrap">
          {{ formatDate(row.original.date) }}
        </span>
        <p class="text-dimmed text-xs tabular-nums">
          {{ timeFormat.format(row.original.date) }}
        </p>
      </template>
      <template #customerName-cell="{ row }">
        <NuxtLink :to="`/clients/${row.original.customerId}`" class="hover:underline">
          {{ row.original.customerName }}
        </NuxtLink>
      </template>
      <template #saleReference-cell="{ row }">
        <NuxtLink
          v-if="row.original.saleId"
          :to="`/ventes/${row.original.saleId}`"
          class="font-mono text-[13px] hover:underline"
        >
          {{ row.original.saleReference }}
        </NuxtLink>
        <span v-else class="text-dimmed">Paiement libre</span>
      </template>
      <template #method-cell="{ row }">
        <span class="text-muted whitespace-nowrap">{{
          PAYMENT_METHOD_LABELS[row.original.method]
        }}</span>
      </template>
      <template #amountFcfa-cell="{ row }">
        <span
          class="font-medium whitespace-nowrap tabular-nums"
          :class="
            row.original.cancelled
              ? 'text-dimmed line-through'
              : amountClass(row.original.amountFcfa)
          "
        >
          {{ row.original.amountFcfa > 0 ? "+" : "" }}{{ formatFcfa(row.original.amountFcfa) }}
        </span>
      </template>
      <template #cumulFcfa-cell="{ row }">
        <span class="text-highlighted font-semibold whitespace-nowrap tabular-nums">
          {{ formatFcfa(row.original.cumulFcfa) }}
        </span>
      </template>
      <template #note-cell="{ row }">
        <div class="flex max-w-72 flex-col items-start gap-0.5">
          <UBadge v-if="row.original.cancelled" color="neutral" variant="subtle" size="sm">
            Annulé · ne compte pas
          </UBadge>
          <UBadge
            v-else-if="row.original.kind !== 'payment'"
            color="error"
            variant="subtle"
            size="sm"
          >
            {{ kindLabels[row.original.kind] }} · rendu au client
          </UBadge>
          <UBadge
            v-else-if="row.original.origin === 'receivable'"
            color="warning"
            variant="subtle"
            size="sm"
          >
            Créance réglée
          </UBadge>
          <span v-else class="text-dimmed text-xs">Vente du jour</span>
          <span
            v-if="row.original.note"
            class="text-muted line-clamp-1 text-xs"
            :title="row.original.note"
          >
            {{ row.original.note }}
          </span>
        </div>
      </template>
      <template #createdByName-cell="{ row }">
        <span class="text-muted">{{ row.original.createdByName ?? "—" }}</span>
      </template>
      <template #empty>
        <div class="text-muted py-8 text-center">Aucun encaissement pour ces critères.</div>
      </template>
    </DataTable>

    <DataTable
      v-else
      v-model:page="page"
      v-model:page-size="pageSize"
      v-model:sorting="sorting"
      title="Recette"
      :description="cumulSince"
      :data="data?.periods ?? []"
      :columns="periodColumns"
      :loading="cashbook.isFetching.value"
      :total="data?.total ?? 0"
      :server-sortable="['date']"
      :searchable="false"
      :item-label="periodItemLabels[shownGroup]"
      storage-key="cashbook-periods"
    >
      <template #date-cell="{ row }">
        <button
          type="button"
          class="group text-left"
          :aria-label="`Voir les paiements : ${periodLabel(row.original)}`"
          @click="openPeriod(row.original)"
        >
          <span class="text-highlighted font-medium whitespace-nowrap group-hover:underline">
            {{ periodLabel(row.original) }}
          </span>
          <p v-if="periodSubLabel(row.original)" class="text-dimmed text-xs">
            {{ periodSubLabel(row.original) }}
          </p>
        </button>
      </template>
      <template #count-cell="{ row }">
        <span class="text-muted tabular-nums">{{ row.original.count }}</span>
      </template>
      <template v-for="value in PAYMENT_METHODS" :key="value" #[`${value}-cell`]="{ row }">
        <span
          class="whitespace-nowrap tabular-nums"
          :class="row.original.byMethod[value] === 0 ? 'text-dimmed' : ''"
        >
          {{ fcfaOrDash(row.original.byMethod[value]) }}
        </span>
      </template>
      <template #refundedFcfa-cell="{ row }">
        <span
          class="whitespace-nowrap tabular-nums"
          :class="row.original.refundedFcfa > 0 ? 'text-error' : 'text-dimmed'"
        >
          {{ row.original.refundedFcfa > 0 ? "−" : "" }}{{ fcfaOrDash(row.original.refundedFcfa) }}
        </span>
      </template>
      <template #receivablesFcfa-cell="{ row }">
        <span
          class="whitespace-nowrap tabular-nums"
          :class="row.original.receivablesFcfa > 0 ? 'text-warning' : 'text-dimmed'"
        >
          {{ fcfaOrDash(row.original.receivablesFcfa) }}
        </span>
      </template>
      <template #netFcfa-cell="{ row }">
        <span
          class="font-medium whitespace-nowrap tabular-nums"
          :class="amountClass(row.original.netFcfa)"
        >
          {{ formatFcfa(row.original.netFcfa) }}
        </span>
      </template>
      <template #cumulFcfa-cell="{ row }">
        <span class="text-highlighted font-semibold whitespace-nowrap tabular-nums">
          {{ formatFcfa(row.original.cumulFcfa) }}
        </span>
      </template>
      <template #empty>
        <div class="text-muted py-8 text-center">Aucun encaissement pour ces critères.</div>
      </template>
    </DataTable>
  </div>
</template>
