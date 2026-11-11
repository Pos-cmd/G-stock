import { PAYMENT_METHODS } from "@G-stock/core/enums";
import type { PaymentMethod } from "@G-stock/core/enums";
import { formatDate } from "@G-stock/core/format";
import type { Executor } from "@G-stock/db";
import { user } from "@G-stock/db/schema/auth";
import { customers, payments, saleReturns, sales } from "@G-stock/db/schema/sales";
import { and, eq, gte, inArray, isNotNull, lte, ne, or } from "drizzle-orm";
import type { AnyColumn, SQL } from "drizzle-orm";

import type { CashbookGroup, CashbookInput } from "../schemas/sales";

/**
 * Journal des encaissements : l'argent réellement reçu par le magasin, jour après jour, comme le
 * cahier « Recette du jour ». Il ne suit pas le chiffre d'affaires mais la caisse :
 * - un paiement compte le jour où il est reçu, qu'il règle une vente du jour ou une vieille dette ;
 * - une reprise remboursée (espèces, mobile money, banque) sort de la caisse le jour de la reprise ;
 * - une vente annulée rend l'argent le jour de l'annulation. Si le paiement et l'annulation tombent
 *   le même jour (vente saisie par erreur), l'argent n'est jamais entré : le paiement disparaît ;
 * - un paiement annulé seul (erreur de saisie) n'a jamais été reçu : il disparaît aussi.
 * Les paiements qui disparaissent restent visibles à la demande, barrés.
 */

/** Ce que représente une ligne du journal. */
export type CashEntryKind = "payment" | "return_refund" | "cancel_refund";

export interface CashEntry {
  id: string;
  kind: CashEntryKind;
  date: Date;
  /** Signé : positif pour l'argent reçu, négatif pour l'argent rendu. */
  amountFcfa: number;
  method: PaymentMethod;
  customerId: string;
  customerName: string;
  saleId: string | null;
  saleReference: string | null;
  createdByName: string | null;
  /** Note du paiement, motif de la reprise ou de l'annulation. */
  note: string | null;
  /** Paiement : réglé le jour même de sa vente, ou rentrée d'une créance plus ancienne. */
  origin: "receivable" | "sale" | null;
  /** Paiement annulé qui ne compte pas (montré seulement à la demande). */
  cancelled: boolean;
}

/** Total d'une période (jour, semaine, mois), avec le cumul depuis le début du journal. */
export interface CashPeriod {
  /** Premier et dernier jour de la période (AAAA-MM-JJ). */
  start: string;
  end: string;
  count: number;
  receivedFcfa: number;
  refundedFcfa: number;
  netFcfa: number;
  byMethod: Record<PaymentMethod, number>;
  /** Part de l'argent reçu qui règle des ventes d'un autre jour (créances). */
  receivablesFcfa: number;
  cumulFcfa: number;
}

/** Jour local au format AAAA-MM-JJ. */
const dayKey = (date: Date): string => {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
};

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

/** Lundi de la semaine (les semaines vont du lundi au dimanche, comme au tableau de bord). */
const startOfWeek = (date: Date) => {
  const day = startOfDay(date);
  day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
  return day;
};

const DAYS_PER_WEEK = 7;

/** Premier et dernier jour de la période qui contient `date`. */
const periodBounds = (date: Date, group: Exclude<CashbookGroup, "entry">) => {
  if (group === "day") {
    const day = startOfDay(date);
    return { end: day, start: day };
  }
  if (group === "week") {
    const start = startOfWeek(date);
    const end = new Date(start);
    end.setDate(start.getDate() + DAYS_PER_WEEK - 1);
    return { end, start };
  }
  return {
    end: new Date(date.getFullYear(), date.getMonth() + 1, 0),
    start: new Date(date.getFullYear(), date.getMonth(), 1),
  };
};

/** Motif inscrit sur les paiements d'une vente annulée (voir `cancelSale`). */
const isSaleCancellation = (reason: string | null, saleReference: string | null) =>
  Boolean(reason && saleReference && reason.startsWith(`Vente ${saleReference} annulée : `));

/** Bornes facultatives sur une colonne de date ; `undefined` quand il n'y en a aucune. */
const within = (column: AnyColumn, from?: Date | null, to?: Date | null): SQL | undefined =>
  and(from ? gte(column, from) : undefined, to ? lte(column, to) : undefined);

/** Ordre chronologique ; à date égale, l'ordre d'enregistrement (identifiants UUID v7). */
const chronological = (a: CashEntry, b: CashEntry) =>
  a.date.getTime() - b.date.getTime() || a.id.localeCompare(b.id);

/**
 * Une vente reprise en partie (remboursée) puis annulée ne rend à l'annulation que ce qui restait :
 * les remboursements déjà faits sont déduits de l'argent rendu.
 */
const deductEarlierRefunds = async (
  executor: Executor,
  refunds: CashEntry[],
): Promise<CashEntry[]> => {
  const saleIds = [...new Set(refunds.map((entry) => entry.saleId).filter((id) => id !== null))];
  if (saleIds.length === 0) {
    return refunds;
  }
  const earlier = await executor
    .select({
      amountFcfa: saleReturns.amountFcfa,
      returnDate: saleReturns.returnDate,
      saleId: saleReturns.saleId,
    })
    .from(saleReturns)
    .where(and(inArray(saleReturns.saleId, saleIds), ne(saleReturns.refundMethod, "credit")));
  if (earlier.length === 0) {
    return refunds;
  }

  const kept: CashEntry[] = [];
  const remaining = new Map<string, number>();
  for (const entry of refunds.toSorted(chronological)) {
    const saleId = entry.saleId ?? "";
    const left =
      remaining.get(saleId) ??
      earlier
        .filter((row) => row.saleId === saleId && row.returnDate <= entry.date)
        .reduce((sum, row) => sum + row.amountFcfa, 0);
    const deducted = Math.min(left, -entry.amountFcfa);
    remaining.set(saleId, left - deducted);
    if (deducted < -entry.amountFcfa) {
      kept.push({ ...entry, amountFcfa: entry.amountFcfa + deducted });
    }
  }
  return kept;
};

/**
 * Toutes les opérations de caisse dont la date tombe dans la fenêtre, sans autre filtre.
 * Les paiements sont lus par date de paiement ou d'annulation, pour retrouver l'argent rendu
 * aujourd'hui sur une vente payée il y a longtemps.
 */
const loadEntries = async (
  executor: Executor,
  from?: Date | null,
  to?: Date | null,
): Promise<CashEntry[]> => {
  const paymentWindow =
    from || to
      ? or(
          within(payments.paymentDate, from, to),
          and(isNotNull(payments.cancelledAt), within(payments.cancelledAt, from, to)),
        )
      : undefined;

  const [paymentRows, returnRows] = await Promise.all([
    executor
      .select({
        amountFcfa: payments.amountFcfa,
        cancelReason: payments.cancelReason,
        cancelledAt: payments.cancelledAt,
        createdByName: user.name,
        customerId: payments.customerId,
        customerName: customers.name,
        id: payments.id,
        method: payments.method,
        notes: payments.notes,
        paymentDate: payments.paymentDate,
        saleDate: sales.saleDate,
        saleId: payments.saleId,
        saleReference: sales.reference,
      })
      .from(payments)
      .innerJoin(customers, eq(customers.id, payments.customerId))
      .leftJoin(sales, eq(sales.id, payments.saleId))
      .leftJoin(user, eq(user.id, payments.createdBy))
      .where(paymentWindow),
    executor
      .select({
        amountFcfa: saleReturns.amountFcfa,
        createdByName: user.name,
        customerId: sales.customerId,
        customerName: customers.name,
        id: saleReturns.id,
        reason: saleReturns.reason,
        refundMethod: saleReturns.refundMethod,
        returnDate: saleReturns.returnDate,
        saleId: saleReturns.saleId,
        saleReference: sales.reference,
      })
      .from(saleReturns)
      .innerJoin(sales, eq(sales.id, saleReturns.saleId))
      .innerJoin(customers, eq(customers.id, sales.customerId))
      .leftJoin(user, eq(user.id, saleReturns.createdBy))
      .where(and(ne(saleReturns.refundMethod, "credit"), within(saleReturns.returnDate, from, to))),
  ]);

  const entries: CashEntry[] = [];
  const cancelRefunds: CashEntry[] = [];
  for (const row of paymentRows) {
    const base = {
      createdByName: row.createdByName,
      customerId: row.customerId,
      customerName: row.customerName,
      method: row.method,
      saleId: row.saleId,
      saleReference: row.saleReference,
    };
    // Rendu à l'annulation de la vente, un autre jour que le paiement : l'argent est bien entré.
    const refundedLater =
      row.cancelledAt !== null &&
      isSaleCancellation(row.cancelReason, row.saleReference) &&
      dayKey(row.cancelledAt) !== dayKey(row.paymentDate);
    entries.push({
      ...base,
      amountFcfa: row.amountFcfa,
      cancelled: row.cancelledAt !== null && !refundedLater,
      date: row.paymentDate,
      id: row.id,
      kind: "payment",
      note: row.cancelledAt && !refundedLater ? row.cancelReason : row.notes,
      origin:
        row.saleDate && dayKey(row.saleDate) === dayKey(row.paymentDate) ? "sale" : "receivable",
    });
    if (refundedLater && row.cancelledAt) {
      cancelRefunds.push({
        ...base,
        amountFcfa: -row.amountFcfa,
        cancelled: false,
        date: row.cancelledAt,
        id: `cancel:${row.id}`,
        kind: "cancel_refund",
        note: row.cancelReason,
        origin: null,
      });
    }
  }

  entries.push(...(await deductEarlierRefunds(executor, cancelRefunds)));
  for (const row of returnRows) {
    if (row.refundMethod === "credit") {
      continue;
    }
    entries.push({
      amountFcfa: -row.amountFcfa,
      cancelled: false,
      createdByName: row.createdByName,
      customerId: row.customerId,
      customerName: row.customerName,
      date: row.returnDate,
      id: `return:${row.id}`,
      kind: "return_refund",
      method: row.refundMethod,
      note: row.reason,
      origin: null,
      saleId: row.saleId,
      saleReference: row.saleReference,
    });
  }

  return entries.filter((entry) => (!from || entry.date >= from) && (!to || entry.date <= to));
};

const emptyByMethod = (): Record<PaymentMethod, number> => ({
  bank: 0,
  cash: 0,
  mobile_money: 0,
});

/** Totaux de la fenêtre : reçu, rendu, net, par moyen, et part venant des créances. */
const summarize = (entries: readonly CashEntry[]) => {
  const byMethod = emptyByMethod();
  let receivedFcfa = 0;
  let refundedFcfa = 0;
  let receivablesFcfa = 0;
  let count = 0;
  for (const entry of entries) {
    if (entry.cancelled) {
      continue;
    }
    byMethod[entry.method] += entry.amountFcfa;
    if (entry.amountFcfa >= 0) {
      receivedFcfa += entry.amountFcfa;
      count += 1;
    } else {
      refundedFcfa -= entry.amountFcfa;
    }
    if (entry.origin === "receivable") {
      receivablesFcfa += entry.amountFcfa;
    }
  }
  return {
    byMethod,
    count,
    netFcfa: receivedFcfa - refundedFcfa,
    receivablesFcfa,
    receivedFcfa,
    refundedFcfa,
  };
};

/** Totaux par période, du plus ancien au plus récent, avec le cumul. */
const groupByPeriod = (
  entries: readonly CashEntry[],
  group: Exclude<CashbookGroup, "entry">,
): CashPeriod[] => {
  const periods = new Map<string, CashPeriod>();
  let cumulFcfa = 0;
  for (const entry of entries) {
    if (entry.cancelled) {
      continue;
    }
    const bounds = periodBounds(entry.date, group);
    const key = dayKey(bounds.start);
    const period = periods.get(key) ?? {
      byMethod: emptyByMethod(),
      count: 0,
      cumulFcfa: 0,
      end: dayKey(bounds.end),
      netFcfa: 0,
      receivablesFcfa: 0,
      receivedFcfa: 0,
      refundedFcfa: 0,
      start: key,
    };
    period.byMethod[entry.method] += entry.amountFcfa;
    period.netFcfa += entry.amountFcfa;
    if (entry.amountFcfa >= 0) {
      period.receivedFcfa += entry.amountFcfa;
      period.count += 1;
    } else {
      period.refundedFcfa -= entry.amountFcfa;
    }
    if (entry.origin === "receivable") {
      period.receivablesFcfa += entry.amountFcfa;
    }
    cumulFcfa += entry.amountFcfa;
    period.cumulFcfa = cumulFcfa;
    periods.set(key, period);
  }
  return [...periods.values()];
};

const MAX_DAILY_POINTS = 62;
const MAX_WEEKLY_POINTS = 53;
const MS_PER_DAY = 86_400_000;
const monthFormatter = new Intl.DateTimeFormat("fr-FR", {
  month: "short",
  year: "numeric",
});

/**
 * Courbe du cumul, d'un bout à l'autre de la fenêtre (jours sans encaissement compris), au jour,
 * à la semaine ou au mois selon la longueur de la fenêtre.
 */
const cumulSeries = (entries: readonly CashEntry[], start: Date, end: Date) => {
  const days = Math.round((startOfDay(end).getTime() - startOfDay(start).getTime()) / MS_PER_DAY);
  let group: Exclude<CashbookGroup, "entry"> = "month";
  if (days < MAX_DAILY_POINTS) {
    group = "day";
  } else if (days < MAX_WEEKLY_POINTS * DAYS_PER_WEEK) {
    group = "week";
  }
  const cumulByPeriod = new Map(
    groupByPeriod(entries, group).map((period) => [period.start, period.cumulFcfa]),
  );
  const labelOf = (date: Date) => {
    if (group === "month") {
      return monthFormatter.format(date);
    }
    return group === "week" ? `Semaine du ${formatDate(date)}` : formatDate(date);
  };

  const series: { label: string; value: number }[] = [];
  let cumul = 0;
  let cursor = periodBounds(start, group).start;
  while (cursor <= end) {
    cumul = cumulByPeriod.get(dayKey(cursor)) ?? cumul;
    series.push({ label: labelOf(cursor), value: cumul });
    const next = periodBounds(cursor, group).end;
    cursor = new Date(next.getFullYear(), next.getMonth(), next.getDate() + 1);
  }
  return series;
};

/** Même longueur, juste avant : la période à laquelle on compare. */
const previousWindow = (from: Date, to: Date) => {
  const previousTo = new Date(from.getTime() - 1);
  return {
    from: new Date(previousTo.getTime() - (to.getTime() - from.getTime())),
    to: previousTo,
  };
};

const matches = (entry: CashEntry, method: PaymentMethod | null, needle: string) =>
  (!method || entry.method === method) &&
  (!needle ||
    entry.customerName.toLowerCase().includes(needle) ||
    (entry.saleReference?.toLowerCase().includes(needle) ?? false));

/** Opérations de la fenêtre qui passent les filtres (moyen, client ou vente), dans l'ordre. */
const filteredEntries = async (
  executor: Executor,
  input: Pick<CashbookInput, "method" | "search">,
  from?: Date | null,
  to?: Date | null,
) => {
  const method = input.method ?? null;
  const needle = input.search?.toLowerCase() ?? "";
  const entries = await loadEntries(executor, from, to);
  return entries.filter((entry) => matches(entry, method, needle)).toSorted(chronological);
};

/** Encaissé net de la fenêtre précédente, de même longueur ; `null` sans fenêtre fermée. */
const previousNet = async (executor: Executor, input: CashbookInput) => {
  if (!(input.from && input.to)) {
    return null;
  }
  const previous = previousWindow(input.from, input.to);
  const entries = await filteredEntries(executor, input, previous.from, previous.to);
  return summarize(entries).netFcfa;
};

/** La courbe va du début de la fenêtre (ou du premier encaissement) à aujourd'hui. */
const seriesFor = (counted: readonly CashEntry[], input: CashbookInput, now: Date) => {
  const first = counted[0]?.date;
  const byMethod: Record<PaymentMethod, { label: string; value: number }[]> = {
    bank: [],
    cash: [],
    mobile_money: [],
  };
  if (!first) {
    return { all: [], byMethod };
  }
  const last = counted.at(-1)?.date ?? first;
  const end = input.to && input.to < now ? input.to : now;
  const start = input.from ?? first;
  const stop = last > end ? last : end;
  for (const method of PAYMENT_METHODS) {
    byMethod[method] = cumulSeries(
      counted.filter((entry) => entry.method === method),
      start,
      stop,
    );
  }
  return { all: cumulSeries(counted, start, stop), byMethod };
};

/** Chaque opération avec le cumul juste après elle ; un paiement annulé ne le change pas. */
const withCumul = (entries: readonly CashEntry[]) => {
  let cumulFcfa = 0;
  return entries.map((entry) => {
    cumulFcfa += entry.cancelled ? 0 : entry.amountFcfa;
    return { ...entry, cumulFcfa };
  });
};

/**
 * Journal des encaissements du magasin, filtré et paginé : le détail des opérations ou les totaux
 * par période, avec la colonne de cumul (depuis le début de la fenêtre choisie), les totaux de la
 * fenêtre comparés à la fenêtre précédente, et la courbe du cumul.
 */
export const cashbook = async (executor: Executor, input: CashbookInput, now = new Date()) => {
  const all = await filteredEntries(executor, input, input.from, input.to);
  const counted = all.filter((entry) => !entry.cancelled);
  const previousNetFcfa = await previousNet(executor, input);

  const descending = input.sort ? input.sort.desc : true;
  const offset = (input.page - 1) * input.pageSize;
  const pageOf = <T>(rows: T[]) =>
    (descending ? rows.toReversed() : rows).slice(offset, offset + input.pageSize);

  const byEntry = input.groupBy === "entry";
  const entries = byEntry ? withCumul(input.showCancelled ? all : counted) : [];
  const periods = input.groupBy === "entry" ? [] : groupByPeriod(counted, input.groupBy);

  return {
    entries: pageOf(entries),
    firstDate: counted[0]?.date ?? null,
    /** Regroupement de ces données : l'écran s'y fie pendant qu'un autre se charge. */
    groupBy: input.groupBy,
    periods: pageOf(periods),
    series: seriesFor(counted, input, now),
    summary: { ...summarize(counted), previousNetFcfa },
    total: byEntry ? entries.length : periods.length,
  };
};
