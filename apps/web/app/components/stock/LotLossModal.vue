<script setup lang="ts">
import { lotLossSchema } from "@G-stock/api/schemas/stock";
import { formatFcfa, formatQty } from "@G-stock/core/format";
import { QTY_EPSILON, costAfterLoss, roundQty } from "@G-stock/core/stock";
import type { FormSubmitEvent } from "@nuxt/ui";
import { useMutation } from "@tanstack/vue-query";
import { z } from "zod";

import DateField from "~/components/common/DateField.vue";
import ResponsiveModal from "~/components/common/ResponsiveModal.vue";

/** Ce qu'il faut du lot : la fiche produit et la commande le donnent chacune à leur façon. */
interface LossLot {
  id: string;
  lotCode: string | null;
  qtyRemaining: number;
  unitCostFcfa: number;
}

const {
  lot,
  unit,
  productName = null,
} = defineProps<{
  lot: LossLot | null;
  unit: string;
  productName?: string | null;
}>();
const open = defineModel<boolean>("open", { required: true });

const icons = useIcons();
const { $orpc } = useNuxtApp();
const notify = useNotify();
const invalidateStock = useInvalidateStock();
const invalidatePurchases = useInvalidatePurchases();

/** Le jour de la perte est une date d'input (AAAA-MM-JJ), converti à l'envoi. */
const formSchema = lotLossSchema
  .extend({ occurredAt: z.union([z.literal(""), z.iso.date("Date invalide")]) })
  .refine((value) => !lot || value.qty <= lot.qtyRemaining + QTY_EPSILON, {
    message: "La perte ne peut pas dépasser ce qui reste dans le lot",
    path: ["qty"],
  });
type FormOutput = z.output<typeof formSchema>;

const state = reactive({
  chargeToCost: true,
  lotId: "",
  occurredAt: toDateInputValue(),
  qty: 0,
  reason: "",
});

watch(open, (isOpen) => {
  if (isOpen && lot) {
    Object.assign(state, {
      chargeToCost: true,
      lotId: lot.id,
      occurredAt: toDateInputValue(),
      qty: 0,
      reason: "",
    });
  }
});

const lostQty = computed(() => roundQty(state.qty || 0));
const qtyLeft = computed(() => (lot ? roundQty(lot.qtyRemaining - lostQty.value) : 0));
const lossFcfa = computed(() => (lot ? Math.round(lostQty.value * lot.unitCostFcfa) : 0));
const newUnitCostFcfa = computed(() =>
  lot && state.chargeToCost
    ? costAfterLoss(lot.unitCostFcfa, lot.qtyRemaining, lostQty.value)
    : (lot?.unitCostFcfa ?? 0),
);
/** Tout le reste perdu : plus rien sur quoi reporter la valeur. */
const nothingLeft = computed(() => lostQty.value > 0 && qtyLeft.value <= QTY_EPSILON);

const reasonSuggestions = [
  "Casse au déchargement",
  "Marchandise mouillée",
  "Manquant au déballage",
  "Avarie",
  "Vol",
];

const mutation = useMutation($orpc.stock.lots.declareLoss.mutationOptions());

const onSubmit = async (event: FormSubmitEvent<FormOutput>) => {
  const { occurredAt, ...rest } = event.data;
  try {
    const result = await mutation.mutateAsync({
      ...rest,
      occurredAt: occurredAt ? fromDateInputValue(occurredAt) : null,
    });
    await Promise.all([invalidateStock(), invalidatePurchases()]);
    notify.success(
      "Perte enregistrée",
      result.chargedToCost
        ? `${formatQty(result.lostQty, unit)} retirés · coût du lot ${formatFcfa(result.previousUnitCostFcfa)} → ${formatFcfa(result.unitCostFcfa)}`
        : `${formatQty(result.lostQty, unit)} retirés · ${formatFcfa(result.lossFcfa)} de perte`,
    );
    open.value = false;
  } catch (error) {
    notify.error("Perte non enregistrée", error);
  }
};
</script>

<template>
  <ResponsiveModal
    variant="modal"
    v-model:open="open"
    title="Déclarer une perte"
    :description="
      lot
        ? [productName, lot.lotCode, `reste ${formatQty(lot.qtyRemaining, unit)}`]
            .filter(Boolean)
            .join(' · ')
        : undefined
    "
  >
    <template #body>
      <UForm
        id="lot-loss-form"
        :schema="formSchema"
        :state="state"
        class="space-y-4"
        @submit="onSubmit"
      >
        <UFormField :label="`Quantité perdue (${unit})`" name="qty" required>
          <UInputNumber
            v-model="state.qty"
            :min="0"
            :max="lot?.qtyRemaining"
            :step="1"
            :format-options="QUANTITY_FORMAT"
            class="w-full"
            autofocus
          />
          <template #help>
            Il restera {{ formatQty(Math.max(qtyLeft, 0), unit) }} dans ce lot.
          </template>
        </UFormField>

        <UFormField label="Motif" name="reason" required>
          <UInput
            v-model="state.reason"
            placeholder="Casse, avarie, manquant au déballage…"
            class="w-full"
          />
          <div class="mt-2 flex flex-wrap gap-1">
            <UButton
              v-for="suggestion in reasonSuggestions"
              :key="suggestion"
              size="xs"
              color="neutral"
              variant="soft"
              :label="suggestion"
              @click="state.reason = suggestion"
            />
          </div>
        </UFormField>

        <UFormField
          label="Date de la perte"
          name="occurredAt"
          help="Le jour de la casse ou du constat, pas celui de la saisie."
        >
          <DateField v-model="state.occurredAt" class="w-full" />
        </UFormField>

        <UFormField name="chargeToCost">
          <USwitch
            v-model="state.chargeToCost"
            label="Reporter la perte sur le coût du lot"
            description="La valeur perdue se répartit sur les unités restantes : les prochaines ventes la portent dans leur coût, la marge reste juste. Sinon, la perte sort du stock à son coût."
          />
        </UFormField>

        <div
          v-if="lot && lostQty > 0"
          class="bg-elevated/50 space-y-1 rounded-lg px-4 py-3 text-sm"
        >
          <div class="flex justify-between gap-4">
            <span class="text-muted">Valeur perdue</span>
            <span class="text-error font-medium tabular-nums">{{ formatFcfa(lossFcfa) }}</span>
          </div>
          <div class="flex justify-between gap-4">
            <span class="text-muted">Coût unitaire du lot</span>
            <span class="tabular-nums">
              {{ formatFcfa(lot.unitCostFcfa) }}
              <template v-if="newUnitCostFcfa !== lot.unitCostFcfa">
                →
                <span class="text-highlighted font-semibold">{{
                  formatFcfa(newUnitCostFcfa)
                }}</span>
              </template>
            </span>
          </div>
          <p v-if="state.chargeToCost && nothingLeft" class="text-warning text-xs">
            Tout le reste du lot est perdu : il n'y a plus d'unité pour porter ce coût, la perte
            sort du stock à son coût.
          </p>
        </div>
      </UForm>
    </template>

    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton color="neutral" variant="ghost" label="Annuler" @click="open = false" />
        <UButton
          type="submit"
          form="lot-loss-form"
          color="error"
          :icon="icons.stockMissing"
          label="Enregistrer la perte"
          :disabled="lostQty <= 0"
          :loading="mutation.isPending.value"
        />
      </div>
    </template>
  </ResponsiveModal>
</template>
