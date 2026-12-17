import { roundFcfa } from "@G-stock/core/currency";
import type { AllocationMethod, FeeCurrency, PurchaseCurrency } from "@G-stock/core/enums";
import {
  formatCurrency,
  formatDate,
  formatFcfa,
  formatOrderRates,
  formatQty,
  formatUsd,
} from "@G-stock/core/format";
import {
  ALLOCATION_METHOD_LABELS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_TYPE_LABELS,
  PURCHASE_ORDER_STATUS_LABELS,
} from "@G-stock/core/labels";
import { amountPerPiece, computeFeesFcfa } from "@G-stock/core/purchasing";
import type { Content, TableCell, TDocumentDefinitions } from "pdfmake/interfaces";

import type { getPurchaseOrder } from "../services/purchases";
import type { getSale } from "../services/sales";
import type { getSimulation } from "../services/simulations";
import {
  articleTable,
  costBreakdown,
  countOf,
  figureCell,
  keyFigures,
  percentText,
  priceCards,
  printable,
  purchasePriceCell,
  quantitiesOf,
  sheetDocument,
  sheetNotes,
} from "./import-sheet";
import type { PriceCard, SheetArticle } from "./import-sheet";
import type { Company } from "./theme";
import {
  COLORS,
  dataTable,
  documentFrame,
  infoGrid,
  money,
  pdfText,
  sectionTitle,
  summaryBox,
} from "./theme";

type SimulationDetail = Awaited<ReturnType<typeof getSimulation>>;
type SaleDetail = Awaited<ReturnType<typeof getSale>>;
type PurchaseOrderDetail = Awaited<ReturnType<typeof getPurchaseOrder>>;
type SimulationItem = SimulationDetail["data"]["lines"][number];

/** Ce que le catalogue sait d'un article ; sa photo n'accompagne pas les listes de produits. */
export interface CatalogDetail {
  category: string | null;
  reference: string | null;
  /** Image en `data:`. */
  photo: string | null;
}
export type CatalogDetails = ReadonlyMap<string, CatalogDetail>;

const qty = (value: number, unit?: string | null) => pdfText(formatQty(value, unit));

const supplierPriceFormatter = new Intl.NumberFormat("fr-FR", {
  maximumFractionDigits: 4,
  minimumFractionDigits: 2,
});
const SUPPLIER_SYMBOLS = { rmb: "¥", usd: "$" } as const satisfies Record<PurchaseCurrency, string>;
const supplierAmount = (amount: number, currency: PurchaseCurrency): string =>
  pdfText(`${supplierPriceFormatter.format(amount)} ${SUPPLIER_SYMBOLS[currency]}`);

/** FCFA payés pour une unité de la devise d'achat, versements compris. */
const fcfaRateOf = (costs: { goodsAmount: number; goodsFcfa: number }): number =>
  costs.goodsAmount > 0 ? costs.goodsFcfa / costs.goodsAmount : 0;

/** Prix d'achat : celui du fournisseur, puis le même en FCFA au taux du document. */
const supplierPriceCell = (
  line: Pick<SimulationItem, "pricingBasis" | "unit" | "unitPrice">,
  currency: PurchaseCurrency,
  fcfaRate: number,
): TableCell => {
  const per = { piece: "pièce", unit: line.unit, weight: "T" }[line.pricingBasis ?? "unit"];
  return purchasePriceCell(
    supplierAmount(line.unitPrice, currency),
    per,
    roundFcfa(line.unitPrice * fcfaRate),
  );
};

interface PackedLine {
  qty: number;
  unit: string;
  piecesPerUnit?: number | null;
}

/** Montant d'une unité : la pièce en grand et le carton dessous, ou seulement l'unité. */
const unitAmountCell = (
  amountFcfa: number,
  line: Pick<PackedLine, "piecesPerUnit" | "unit">,
  color?: string,
): TableCell => {
  const perPiece = amountPerPiece(amountFcfa, line.piecesPerUnit);
  return figureCell(
    { amountFcfa: perPiece ?? amountFcfa, style: { color, size: 10.5 } },
    perPiece === null ? `/ ${line.unit}` : `${money(amountFcfa)} / ${line.unit}`,
  );
};

const isPacked = ({ piecesPerUnit }: Pick<PackedLine, "piecesPerUnit">): boolean =>
  (piecesPerUnit ?? 1) > 1;

/** « × 100 pièces » */
const packingOf = (line: PackedLine): string | null =>
  isPacked(line) ? `× ${countOf(line.piecesPerUnit ?? 1, "pièce")}` : null;

/** « 78 cartons · 8 392 pièces » */
const volumeOf = (lines: readonly PackedLine[]): string => {
  const pieces = lines.reduce((sum, line) => sum + line.qty * (line.piecesPerUnit ?? 1), 0);
  return [quantitiesOf(lines), lines.every(isPacked) ? countOf(pieces, "pièce") : null]
    .filter(Boolean)
    .join(" · ");
};

/** Montant d'origine et répartition d'un frais. */
const feeNote = (fee: {
  amount: number;
  currency: FeeCurrency;
  allocationMethod: AllocationMethod;
}): string =>
  [
    fee.currency === "fcfa" ? null : formatCurrency(fee.amount, fee.currency),
    ALLOCATION_METHOD_LABELS[fee.allocationMethod],
  ]
    .filter(Boolean)
    .join(" · ");

const freightPart = (
  freight: { freightCbm: number; freightRatePerCbmFcfa: number },
  method: AllocationMethod,
  amountFcfa: number,
) => ({
  amountFcfa,
  label: `Fret (${qty(freight.freightCbm, "CBM")})`,
  note: `${formatFcfa(freight.freightRatePerCbmFcfa)} / CBM · ${ALLOCATION_METHOD_LABELS[method]}`,
});

const marginColor = (marginFcfa: number): string =>
  marginFcfa < 0 ? COLORS.danger : COLORS.primary;

type SimulationLine = SimulationItem &
  SheetArticle & { computed: SimulationDetail["result"]["lines"][number] };

/** Lignes d'une simulation avec leur calcul et ce que le catalogue sait de l'article. */
const simulationLines = (
  { data, result }: SimulationDetail,
  catalog: CatalogDetails,
): SimulationLine[] =>
  data.lines.flatMap((line, index) => {
    const computed = result.lines[index];
    const product = line.productId ? catalog.get(line.productId) : undefined;
    return computed
      ? [
          {
            ...line,
            category: product?.category ?? line.category ?? null,
            code: line.supplierCode || product?.reference || null,
            computed,
            photo: product?.photo ?? null,
          },
        ]
      : [];
  });

/** Simulation d'import : chaque article sur une ligne, de l'achat à la marge. */
export const simulationDocument = (
  simulation: SimulationDetail,
  company: Company,
  catalog: CatalogDetails,
): TDocumentDefinitions => {
  const { data, result } = simulation;
  const lines = simulationLines(simulation, catalog);
  const fcfaRate = fcfaRateOf(result);
  const { content, titles } = articleTable(
    lines,
    [
      {
        cell: (line) => supplierPriceCell(line, data.currency, fcfaRate),
        header: "Achat",
        width: 70,
      },
      {
        amount: ({ computed }) => computed.totalFcfa,
        cell: (line) => unitAmountCell(line.computed.unitCostFcfa, line),
        header: "Revient",
        width: 80,
      },
      {
        amount: ({ computed }) => computed.revenueFcfa,
        cell: (line) => unitAmountCell(line.computed.salePriceFcfa, line, COLORS.primary),
        header: "Prix de vente",
        width: 80,
      },
      {
        amount: ({ computed }) => computed.marginFcfa,
        cell: ({ computed }) =>
          figureCell(
            { amountFcfa: computed.marginFcfa, style: { color: marginColor(computed.marginFcfa) } },
            percentText(computed.markupRate),
          ),
        color: marginColor(result.marginFcfa),
        header: "Marge totale",
        width: 70,
      },
    ],
    (line) => [
      [countOf(line.qty, line.unit), packingOf(line)].filter(Boolean).join(" "),
      line.weightTons ? qty(line.weightTons, "T") : null,
      line.computed.lostQty > 0 ? `perte prévue ${qty(line.lossPercent ?? 0)}\u00A0%` : null,
    ],
  );
  const goodsAmount = supplierAmount(result.goodsAmount, data.currency);

  return sheetDocument(
    {
      company,
      kind: "Simulation d'import",
      meta: [
        [
          formatDate(simulation.updatedAt),
          formatOrderRates({ ...data.rates, currency: data.currency }),
          result.totalWeightTons > 0 ? qty(result.totalWeightTons, "T") : null,
          simulation.orderReference ? `commande ${simulation.orderReference}` : null,
        ],
      ],
      title: simulation.name,
      titles,
    },
    [
      keyFigures([
        {
          hint:
            result.lossFcfa > 0
              ? `dont ${formatFcfa(result.lossFcfa)} de pertes prévues`
              : "marchandise et frais",
          label: "Prix de revient total",
          value: { amountFcfa: result.totalCostFcfa },
        },
        {
          hint: "si tout est vendu au prix prévu",
          label: "Chiffre d'affaires prévu",
          value: { amountFcfa: result.revenueFcfa },
        },
        {
          color: marginColor(result.marginFcfa),
          hint: `${percentText(result.markupRate)} du revient · ${percentText(result.marginRate)} du CA`,
          label: "Marge prévue",
          value: { amountFcfa: result.marginFcfa },
        },
        { hint: volumeOf(lines), label: "Articles", value: lines.length },
      ]),
      ...costBreakdown([
        { amountFcfa: result.goodsFcfa, label: "Marchandise", note: goodsAmount },
        freightPart(data, data.freightAllocation, result.freightFcfa),
        ...data.fees.map((fee, index) => ({
          amountFcfa: result.fees[index]?.amountFcfa ?? 0,
          label: fee.label,
          note: feeNote(fee),
        })),
      ]),
      ...sheetNotes(simulation.notes),
      ...content,
    ],
  );
};

/**
 * Liste de prix à montrer aux vendeurs et aux clients : ni coût, ni marge, ni nom de la simulation,
 * qui est souvent celui du fournisseur.
 */
export const priceListDocument = (
  simulation: SimulationDetail,
  company: Company,
  catalog: CatalogDetails,
): TDocumentDefinitions => {
  const cards = simulationLines(simulation, catalog).map((line): PriceCard => {
    const { salePriceFcfa } = line.computed;
    const perPiece = amountPerPiece(salePriceFcfa, line.piecesPerUnit);
    const unitPrice = { amountFcfa: salePriceFcfa, per: `/ ${line.unit}` };
    return {
      ...line,
      packPrice: perPiece === null ? null : unitPrice,
      packing: isPacked(line)
        ? `${line.unit} de ${countOf(line.piecesPerUnit ?? 1, "pièce")}`
        : null,
      price: perPiece === null ? unitPrice : { amountFcfa: perPiece, per: "la pièce" },
    };
  });
  return sheetDocument(
    {
      company,
      kind: "Prix de vente",
      meta: [[`au ${formatDate(new Date())}`, countOf(cards.length, "article")]],
      title: "Liste de prix",
    },
    priceCards(cards),
  );
};

/** Reçu remis au client : ni coût ni marge, seulement ce qu'il achète et ce qu'il doit. */
export const saleReceiptDocument = (sale: SaleDetail, company: Company): TDocumentDefinitions => {
  const { summary } = sale;
  const activePayments = sale.payments.filter((payment) => !payment.cancelledAt);
  const content: Content[] = [
    {
      columnGap: 20,
      columns: [
        {
          stack: [
            { style: "label", text: "CLIENT" },
            {
              bold: true,
              fontSize: 11,
              margin: [0, 2, 0, 0],
              text: sale.customer.name,
            },
            ...[sale.customer.phone, sale.customer.address]
              .filter(Boolean)
              .map((line) => ({ color: COLORS.muted, text: line ?? "" })),
          ],
          width: "*",
        },
        infoGrid(
          [
            { label: "Date", value: formatDate(sale.saleDate) },
            { label: "Paiement", value: PAYMENT_TYPE_LABELS[sale.paymentType] },
          ],
          2,
        ),
      ],
      margin: [0, 0, 0, 10],
    },
    dataTable(
      [
        { header: "Désignation", width: "*" },
        { align: "right", header: "Quantité" },
        { align: "right", header: "Prix unitaire" },
        { align: "right", header: "Montant" },
      ],
      sale.items.map((item) => [
        item.productName,
        qty(item.qty, item.productUnit),
        money(item.unitPriceFcfa),
        { bold: true, text: money(item.amountFcfa) },
      ]),
    ),
    ...(sale.discounts.length > 0
      ? [
          sectionTitle("Remises accordées"),
          dataTable(
            [
              { header: "Date" },
              { header: "Motif", width: "*" },
              { align: "right", header: "Montant" },
            ],
            sale.discounts.map((discount) => [
              formatDate(discount.discountDate),
              discount.reason,
              `− ${money(discount.amountFcfa)}`,
            ]),
          ),
        ]
      : []),
    ...(activePayments.length > 0
      ? [
          sectionTitle("Paiements reçus"),
          dataTable(
            [
              { header: "Date" },
              { header: "Moyen", width: "*" },
              { align: "right", header: "Montant" },
            ],
            activePayments.map((payment) => [
              formatDate(payment.paymentDate),
              PAYMENT_METHOD_LABELS[payment.method],
              money(payment.amountFcfa),
            ]),
          ),
        ]
      : []),
    summaryBox([
      { label: "Total des articles", value: money(summary.totalFcfa) },
      ...(summary.discountFcfa > 0
        ? [{ label: "Remises", value: `− ${money(summary.discountFcfa)}` }]
        : []),
      { emphasis: true, label: "Net à payer", value: money(summary.netFcfa) },
      ...(sale.status === "active"
        ? [
            { label: "Payé", value: money(summary.paidFcfa) },
            {
              color: summary.dueFcfa > 0 ? COLORS.warning : COLORS.primary,
              label: "Reste dû",
              value: summary.dueFcfa > 0 ? money(summary.dueFcfa) : "Soldé",
            },
          ]
        : []),
    ]),
    ...(sale.status === "cancelled"
      ? [
          {
            bold: true,
            color: COLORS.danger,
            margin: [0, 16, 0, 0],
            text: pdfText(`Vente annulée : ${sale.cancelReason ?? ""}`),
          } as Content,
        ]
      : [
          {
            alignment: "center",
            color: COLORS.muted,
            italics: true,
            margin: [0, 28, 0, 0],
            text: "Merci de votre confiance.",
          } as Content,
        ]),
  ];

  return documentFrame(
    {
      company,
      reference: sale.reference,
      title: "REÇU DE VENTE",
      watermark: sale.status === "cancelled" ? "ANNULÉE" : undefined,
    },
    content,
  );
};

/** Fiche de commande fournisseur : chaque article, ses frais (réels si reçue) et son revient. */
export const purchaseOrderDocument = (
  order: PurchaseOrderDetail,
  company: Company,
  catalog: CatalogDetails,
): TDocumentDefinitions => {
  const { costs } = order;
  const received = order.status === "received";
  const lines = order.items.map((item) => {
    const product = catalog.get(item.productId);
    return {
      ...item,
      category: product?.category ?? null,
      code: product?.reference ?? null,
      label: item.productName,
      orderedQty: item.qty,
      photo: product?.photo ?? null,
      qty: received ? (item.qtyReceived ?? item.qty) : item.qty,
      unit: item.productUnit,
    };
  });
  const fcfaRate = fcfaRateOf(costs);
  const { content, titles } = articleTable(
    lines,
    [
      {
        cell: (line) =>
          figureCell(
            { text: countOf(line.qty, line.unit) },
            packingOf(line),
            line.qty === line.orderedQty ? null : `sur ${qty(line.orderedQty)} commandés`,
          ),
        header: received ? "Reçu" : "Quantité",
        width: 48,
      },
      {
        cell: (line) => supplierPriceCell(line, order.currency, fcfaRate),
        header: "Achat",
        width: 64,
      },
      {
        amount: (line) => line.goodsFcfa,
        cell: (line) => figureCell({ amountFcfa: line.goodsFcfa }),
        header: "Montant",
        width: 66,
      },
      {
        amount: (line) => line.transportShareFcfa,
        cell: (line) => figureCell({ amountFcfa: line.transportShareFcfa }),
        header: "Frais",
        width: 60,
      },
      {
        amount: (line) => line.totalFcfa,
        cell: (line) => unitAmountCell(line.unitCostFcfa, line, COLORS.primary),
        header: "Revient",
        width: 76,
      },
    ],
    (line) => [line.weightTons ? qty(line.weightTons, "T") : null],
  );

  const allocation = ALLOCATION_METHOD_LABELS[order.allocationMethod];
  const feeParts = received
    ? order.fees.map((fee) => ({
        amountFcfa: fee.amountFcfa,
        label: fee.label,
        note: feeNote(fee),
      }))
    : [
        freightPart(order, order.allocationMethod, computeFeesFcfa(order).freightFcfa),
        { amountFcfa: order.localTransportFcfa, label: "Transport local", note: allocation },
        { amountFcfa: order.otherFeesFcfa, label: "Autres frais", note: allocation },
      ];
  const goodsAmounts = [
    supplierAmount(costs.goodsAmount, order.currency),
    order.currency === "usd" || costs.goodsUsd === null ? null : formatUsd(costs.goodsUsd),
  ]
    .filter(Boolean)
    .join(" · ");

  return sheetDocument(
    {
      company,
      kind: "Commande fournisseur",
      meta: [
        [
          printable(order.supplier?.name),
          PURCHASE_ORDER_STATUS_LABELS[order.status],
          `commandée le ${formatDate(order.orderDate)}`,
          formatOrderRates(order),
        ],
        [
          order.arrivedAt ? `au port le ${formatDate(order.arrivedAt)}` : null,
          order.receivedAt ? `en stock le ${formatDate(order.receivedAt)}` : null,
          order.containerNumber ? `conteneur ${order.containerNumber}` : null,
          order.billOfLading ? `BL ${order.billOfLading}` : null,
          order.forwarder ? `transitaire ${order.forwarder}` : null,
        ],
      ],
      title: order.reference,
      titles,
      watermark: order.status === "cancelled" ? "ANNULÉE" : undefined,
    },
    [
      keyFigures([
        {
          hint: received
            ? `estimé : ${formatFcfa(order.estimate.totalFcfa)}`
            : "marchandise et frais",
          label: received ? "Prix de revient réel" : "Prix de revient estimé",
          value: { amountFcfa: costs.totalFcfa },
        },
        { hint: goodsAmounts, label: "Marchandise", value: { amountFcfa: costs.goodsFcfa } },
        {
          hint: `${percentText(costs.totalFcfa > 0 ? costs.feesFcfa / costs.totalFcfa : null)} du prix de revient`,
          label: received ? "Frais réels" : "Frais estimés",
          value: { amountFcfa: costs.feesFcfa },
        },
        { hint: volumeOf(lines), label: "Articles", value: lines.length },
      ]),
      ...costBreakdown([
        { amountFcfa: costs.goodsFcfa, label: "Marchandise", note: goodsAmounts },
        ...feeParts,
      ]),
      ...sheetNotes(order.notes),
      ...content,
    ],
  );
};
