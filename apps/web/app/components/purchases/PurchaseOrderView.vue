<script setup lang="ts">
import {
  formatCurrency,
  formatDate,
  formatFcfa,
  formatOrderRates,
  formatQty,
  formatSupplierPrice,
} from "@G-stock/core/format";
import {
  ALLOCATION_METHOD_LABELS,
  FEE_CURRENCY_LABELS,
  PRICING_BASIS_LABELS,
  PURCHASE_CURRENCY_LABELS,
} from "@G-stock/core/labels";
import { amountPerPiece } from "@G-stock/core/purchasing";
import type { TableColumn } from "@nuxt/ui";

import DataTable from "~/components/common/DataTable.vue";
import AttachmentsCard from "~/components/documents/AttachmentsCard.vue";
import ProductPhoto from "~/components/products/ProductPhoto.vue";
import PurchaseAllocationComparison from "~/components/purchases/PurchaseAllocationComparison.vue";
import PurchaseCostSummary from "~/components/purchases/PurchaseCostSummary.vue";
import LotLossModal from "~/components/stock/LotLossModal.vue";
import type { PurchaseOrderDetail, PurchaseOrderItemRow } from "~/types/api";

const { order } = defineProps<{ order: PurchaseOrderDetail }>();

const icons = useIcons();

const isReceived = computed(() => order.status === "received");
const showPhotos = computed(() => order.items.some((item) => item.productImageVersion));
const goodsHint = computed(() => {
  if (isReceived.value) {
    return order.receivedGoodsFcfa === null ? null : "Figée à la réception";
  }
  return order.payment.paymentCount > 0 ? PAID_GOODS_HINT : null;
});
const feeLines = computed(() =>
  isReceived.value ? receptionFeeLines(order.fees) : estimateFeeLines(order),
);
const arrivalInfo = computed(() =>
  [
    { label: "Arrivée au port", value: order.arrivedAt ? formatDate(order.arrivedAt) : null },
    { label: "Entrée en stock", value: order.receivedAt ? formatDate(order.receivedAt) : null },
    { label: "N° conteneur", value: order.containerNumber },
    { label: "N° BL", value: order.billOfLading },
    { label: "Transitaire", value: order.forwarder },
  ].filter((info) => info.value),
);

/** Lignes lisibles pour la comparaison des méthodes de répartition. */
const comparisonLines = computed(() =>
  order.items.map((item) => ({
    label: item.productName,
    piecesPerUnit: item.piecesPerUnit,
    pricingBasis: item.pricingBasis,
    // Une commande réceptionnée se juge sur ce qui est réellement entré en stock.
    qty: item.qtyReceived ?? item.qty,
    trips: item.trips,
    unitPrice: item.unitPrice,
    weightTons: item.weightTons,
  })),
);

// Perte constatée après la réception, déclarée sur le lot de la ligne.
const lossOpen = ref(false);
const lossItem = ref<PurchaseOrderItemRow | null>(null);
const lossLot = computed(() => {
  const item = lossItem.value;
  return item?.lotId
    ? {
        id: item.lotId,
        lotCode: item.lotCode,
        qtyRemaining: item.lotQtyRemaining ?? 0,
        unitCostFcfa: item.lotUnitCostFcfa ?? 0,
      }
    : null;
});
const canDeclareLoss = (item: PurchaseOrderItemRow) =>
  isReceived.value &&
  Boolean(item.lotId) &&
  (item.lotQtyRemaining ?? 0) > 0 &&
  !item.productArchivedAt;
const openLoss = (item: PurchaseOrderItemRow) => {
  lossItem.value = item;
  lossOpen.value = true;
};
const totalLossFcfa = computed(() => order.losses.reduce((sum, loss) => sum + loss.valueFcfa, 0));

const rightAligned = { class: { td: "text-right", th: "text-right" } };
const columns = computed<TableColumn<PurchaseOrderItemRow>[]>(() => [
  { accessorKey: "productName", header: "Produit" },
  { accessorKey: "qty", header: "Qté en stock", meta: rightAligned },
  ...(order.items.some((item) => item.weightTons)
    ? [{ accessorKey: "weightTons", header: "Poids", meta: rightAligned }]
    : []),
  {
    accessorKey: "unitPrice",
    header: `Prix (${FEE_CURRENCY_LABELS[order.currency]})`,
    meta: rightAligned,
  },
  ...(order.allocationMethod === "proportional"
    ? [{ accessorKey: "trips", header: "Voyages", meta: rightAligned }]
    : []),
  { accessorKey: "goodsFcfa", header: "Total", meta: rightAligned },
  { accessorKey: "transportShareFcfa", header: "Part des frais", meta: rightAligned },
  { accessorKey: "unitCostFcfa", header: "Coût unitaire", meta: rightAligned },
  { accessorKey: "lotCode", header: "Lot" },
]);
</script>

<template>
  <div class="space-y-6">
    <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <UPageCard variant="subtle" title="Commande" class="lg:self-start">
        <dl class="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          <div>
            <dt class="text-muted">Fournisseur</dt>
            <dd class="text-highlighted mt-1">
              {{ order.supplier?.name ?? "—" }}
              <span v-if="order.supplier" class="text-dimmed">· {{ order.supplier.country }}</span>
            </dd>
          </div>
          <div>
            <dt class="text-muted">Date de commande</dt>
            <dd class="text-highlighted mt-1">{{ formatDate(order.orderDate) }}</dd>
          </div>
          <div>
            <dt class="text-muted">Prix fournisseur</dt>
            <dd class="text-highlighted mt-1">En {{ PURCHASE_CURRENCY_LABELS[order.currency] }}</dd>
          </div>
          <div>
            <dt class="text-muted">Taux figés</dt>
            <dd class="text-highlighted mt-1 tabular-nums">{{ formatOrderRates(order) }}</dd>
          </div>
          <div>
            <dt class="text-muted">Répartition des frais</dt>
            <dd class="text-highlighted mt-1">
              {{ ALLOCATION_METHOD_LABELS[order.allocationMethod] }}
            </dd>
          </div>
          <div v-for="info in arrivalInfo" :key="info.label">
            <dt class="text-muted">{{ info.label }}</dt>
            <dd class="text-highlighted mt-1">{{ info.value }}</dd>
          </div>
          <div v-if="order.notes" class="sm:col-span-2">
            <dt class="text-muted">Notes</dt>
            <dd class="text-highlighted mt-1 whitespace-pre-line">{{ order.notes }}</dd>
          </div>
        </dl>
      </UPageCard>

      <PurchaseCostSummary
        :title="isReceived ? 'Prix de revient réel' : 'Prix de revient estimé'"
        :costs="order.costs"
        :fee-lines="feeLines"
        :estimate-total-fcfa="isReceived ? order.estimate.totalFcfa : null"
        :goods-hint="goodsHint"
        class="lg:self-start"
      />
    </div>

    <DataTable
      title="Lignes de la commande"
      :data="order.items"
      :columns="columns"
      :searchable="order.items.length > 8"
      search-placeholder="Produit…"
      :item-label="['ligne', 'lignes']"
      storage-key="order-lines"
    >
      <template #productName-cell="{ row }">
        <div class="flex items-center gap-3">
          <ProductPhoto
            v-if="showPhotos"
            :name="row.original.productName"
            :product-id="row.original.productId"
            :version="row.original.productImageVersion"
          />
          <NuxtLink
            :to="`/produits/${row.original.productId}`"
            class="text-highlighted font-medium hover:underline"
          >
            {{ row.original.productName }}
          </NuxtLink>
        </div>
      </template>
      <template #qty-cell="{ row }">
        <span class="tabular-nums">{{
          formatQty(row.original.qtyReceived ?? row.original.qty, row.original.productUnit)
        }}</span>
        <p
          v-if="row.original.qtyReceived !== null && row.original.qtyReceived !== row.original.qty"
          class="text-warning text-xs tabular-nums"
        >
          sur {{ formatQty(row.original.qty) }} commandé(s)
        </p>
        <p v-if="row.original.lossQty > 0" class="text-error text-xs tabular-nums">
          − {{ formatQty(row.original.lossQty) }} perdu(s) après réception
        </p>
      </template>
      <template #weightTons-cell="{ row }">
        <span class="tabular-nums">{{
          row.original.weightTons ? formatQty(row.original.weightTons, "T") : "—"
        }}</span>
      </template>
      <template #unitPrice-cell="{ row }">
        <span class="tabular-nums">{{
          formatSupplierPrice(row.original.unitPrice, order.currency)
        }}</span>
        <span class="text-dimmed ms-1 text-xs">
          {{ PRICING_BASIS_LABELS[row.original.pricingBasis] }}</span
        >
        <p
          v-if="row.original.pricingBasis === 'piece' && row.original.piecesPerUnit"
          class="text-dimmed text-xs tabular-nums"
        >
          × {{ formatQty(row.original.piecesPerUnit) }} pièces / {{ row.original.productUnit }}
        </p>
      </template>
      <template #trips-cell="{ row }">
        <span class="tabular-nums">{{ formatQty(row.original.trips) }}</span>
      </template>
      <template #goodsFcfa-cell="{ row }">
        <span class="tabular-nums">{{ formatFcfa(row.original.goodsFcfa) }}</span>
        <p class="text-dimmed text-xs">
          {{ formatCurrency(row.original.goodsAmount, order.currency) }}
        </p>
      </template>
      <template #transportShareFcfa-cell="{ row }">
        <span class="text-muted tabular-nums">{{
          formatFcfa(row.original.transportShareFcfa)
        }}</span>
      </template>
      <template #unitCostFcfa-cell="{ row }">
        <span class="text-highlighted font-semibold tabular-nums">{{
          formatFcfa(row.original.unitCostFcfa)
        }}</span>
        <p
          v-if="amountPerPiece(row.original.unitCostFcfa, row.original.piecesPerUnit) !== null"
          class="text-muted text-xs tabular-nums"
        >
          {{
            formatFcfa(amountPerPiece(row.original.unitCostFcfa, row.original.piecesPerUnit) ?? 0)
          }}
          / pièce
        </p>
        <p v-if="row.original.costPerTonFcfa" class="text-dimmed text-xs tabular-nums">
          {{ formatFcfa(row.original.costPerTonFcfa) }} / T
        </p>
      </template>
      <template #lotCode-cell="{ row }">
        <span v-if="row.original.lotCode" class="font-mono text-xs">{{
          row.original.lotCode
        }}</span>
        <span v-else class="text-dimmed">—</span>
        <UButton
          v-if="canDeclareLoss(row.original)"
          class="mt-1"
          size="xs"
          color="error"
          variant="ghost"
          :icon="icons.stockMissing"
          label="Déclarer une perte"
          @click="openLoss(row.original)"
        />
      </template>
    </DataTable>

    <UPageCard
      v-if="order.losses.length > 0"
      variant="subtle"
      title="Pertes après réception"
      :ui="{ container: 'lg:grid-cols-[minmax(0,1fr)]', wrapper: 'min-w-0' }"
    >
      <template #description>
        Casse, avarie ou manquant constatés une fois la marchandise en stock. Reportée sur le coût,
        une perte renchérit les unités restantes du lot ; sinon elle sort du stock à son coût.
      </template>
      <div class="border-default overflow-x-auto rounded-lg border">
        <table class="w-full min-w-160 text-sm">
          <thead
            class="bg-muted text-muted text-left font-mono text-[11px] tracking-[0.06em] uppercase"
          >
            <tr>
              <th class="px-3 py-2 font-medium">Date</th>
              <th class="px-3 py-2 font-medium">Produit</th>
              <th class="px-3 py-2 text-right font-medium">Quantité</th>
              <th class="px-3 py-2 text-right font-medium">Valeur</th>
              <th class="px-3 py-2 font-medium">Motif</th>
            </tr>
          </thead>
          <tbody class="divide-default divide-y">
            <tr v-for="loss in order.losses" :key="loss.id" class="align-top">
              <td class="px-3 py-2 whitespace-nowrap">{{ formatDate(loss.occurredAt) }}</td>
              <td class="text-highlighted px-3 py-2 font-medium">{{ loss.productName }}</td>
              <td class="px-3 py-2 text-right tabular-nums">{{ formatQty(loss.qty) }}</td>
              <td class="text-error px-3 py-2 text-right tabular-nums">
                {{ formatFcfa(loss.valueFcfa) }}
              </td>
              <td class="px-3 py-2">
                {{ loss.reason }}
                <p class="text-dimmed text-xs">par {{ loss.authorName ?? "—" }}</p>
              </td>
            </tr>
          </tbody>
          <tfoot class="border-default border-t">
            <tr>
              <td colspan="3" class="text-muted px-3 py-2">Total</td>
              <td class="text-error px-3 py-2 text-right font-semibold tabular-nums">
                {{ formatFcfa(totalLossFcfa) }}
              </td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </UPageCard>

    <LotLossModal
      v-model:open="lossOpen"
      :lot="lossLot"
      :unit="lossItem?.productUnit ?? ''"
      :product-name="lossItem?.productName"
    />

    <AttachmentsCard :owner="{ id: order.id, type: 'purchase_order' }" />

    <UCollapsible>
      <template #default="{ open }">
        <UButton
          color="neutral"
          variant="ghost"
          :icon="icons.compare"
          label="Comparer les répartitions"
          :trailing-icon="icons.chevronDown"
          :ui="{ trailingIcon: open ? 'rotate-180 transition-transform' : 'transition-transform' }"
          block
          class="justify-between"
        />
      </template>
      <template #content>
        <div class="pt-3">
          <PurchaseAllocationComparison
            :currency="order.currency"
            :fees-fcfa="order.costs.feesFcfa"
            :goods-fcfa="order.receivedGoodsFcfa ?? order.costs.goodsFcfa"
            :lines="comparisonLines"
            :rates="order"
            :selected="order.allocationMethod"
          />
        </div>
      </template>
    </UCollapsible>
  </div>
</template>
