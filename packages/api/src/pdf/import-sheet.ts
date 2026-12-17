import { formatDateTime, formatFcfa, formatQty } from "@G-stock/core/format";
import type {
  Content,
  ContentTable,
  CustomTableLayout,
  TableCell,
  TDocumentDefinitions,
} from "pdfmake/interfaces";

import { COLORS, pdfText } from "./theme";
import type { Company } from "./theme";

/**
 * Fiche illustrée commune aux simulations, aux commandes et aux listes de prix : un titre, les
 * chiffres clés, la composition du coût, puis les articles rangés par catégorie.
 */
const PAGE_WIDTH = 595.28;
const PAGE_MARGIN = 24;
const CONTENT_WIDTH = PAGE_WIDTH - 2 * PAGE_MARGIN;
const TOP_MARGIN = 56;
const BOTTOM_MARGIN = 38;
const PHOTO_SIZE = 32;
const DARK = "#0f172a";
const SOFT = "#f1f5f9";
const LINE = "#e2e8f0";
const ON_DARK_MUTED = "#94a3b8";
const NBSP = " ";

type Margins = [number, number, number, number];

/** La police du PDF n'a ni les caractères chinois ni les émojis : ils sortiraient en carrés vides. */
const UNPRINTABLE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}]+/gu;
const ARROWS = /[→⇒➔➜]/gu;
const EMPTY_BRACKETS = /\(\s*\)/gu;
const DANGLING_DASH = /[\s-]+$/u;

/** Texte sans les caractères que le PDF ne sait pas écrire (« SC-009黑 » donne « SC-009 »). */
export const printable = (value: string | null | undefined): string => {
  const normalized = pdfText((value ?? "").normalize("NFKC").replace(ARROWS, "-"));
  const kept = normalized.replaceAll(UNPRINTABLE, "");
  return kept === normalized
    ? normalized.trim()
    : kept.replaceAll(EMPTY_BRACKETS, "").replace(DANGLING_DASH, "").trim();
};

/** Les unités abrégées (m², kg, T) restent invariables. */
const COUNTABLE_UNIT = /^\p{Ll}{3,}$/u;
const INVARIABLE_ENDING = /[sxz]$/u;
const PLURAL_IN_X = /eau$/u;

/** « 2 cartons », « 1 rouleau », « 12 kg » */
export const countOf = (count: number, unit: string): string => {
  const isPlural = count >= 2 && COUNTABLE_UNIT.test(unit) && !INVARIABLE_ENDING.test(unit);
  const suffix = PLURAL_IN_X.test(unit) ? "x" : "s";
  return pdfText(`${formatQty(count)}${NBSP}${unit}${isPlural ? suffix : ""}`);
};

/** Quantités totales par unité (« 78 cartons · 12 rouleaux ») ; au-delà de deux unités, rien. */
export const quantitiesOf = (lines: readonly { qty: number; unit: string }[]): string | null => {
  const totals = new Map<string, number>();
  for (const { qty, unit } of lines) {
    totals.set(unit, (totals.get(unit) ?? 0) + qty);
  }
  return totals.size > 2
    ? null
    : [...totals].map(([unit, total]) => countOf(total, unit)).join(" · ");
};

const percentFormatter = new Intl.NumberFormat("fr-FR", {
  maximumFractionDigits: 1,
  style: "percent",
});
export const percentText = (value: number | null): string =>
  value === null ? "—" : pdfText(percentFormatter.format(value));

interface AmountStyle {
  color?: string;
  size?: number;
  currencyColor?: string;
}

/** Montant en FCFA : le nombre en gras, la devise en plus petit derrière. */
const amountText = (
  amountFcfa: number,
  { color = COLORS.text, currencyColor = COLORS.muted, size = 9 }: AmountStyle = {},
) => [
  {
    bold: true,
    color,
    fontSize: size,
    text: pdfText(formatFcfa(amountFcfa).replace(" FCFA", "")),
  },
  {
    color: currencyColor,
    fontSize: Math.max(size * 0.6, 6.5),
    text: `${NBSP}FCFA`,
  },
];

/** Prix d'achat : dans la devise du fournisseur, puis en FCFA. */
export const purchasePriceCell = (
  supplierPrice: string,
  per: string,
  amountFcfa: number,
): TableCell => ({
  alignment: "right",
  stack: [
    {
      text: [
        { bold: true, fontSize: 9, text: supplierPrice },
        { color: COLORS.muted, fontSize: 7, text: `${NBSP}/${NBSP}${per}` },
      ],
    },
    { text: amountText(amountFcfa) },
  ],
});

/** Cellule chiffrée : une valeur, et ses précisions en gris dessous. */
export const figureCell = (
  main: { amountFcfa: number; style?: AmountStyle } | { text: string },
  ...details: (string | null)[]
): TableCell => ({
  alignment: "right",
  stack: [
    "text" in main
      ? { bold: true, fontSize: 9, text: main.text }
      : { text: amountText(main.amountFcfa, main.style) },
    ...details
      .filter((detail) => detail !== null)
      .map((detail) => ({ color: COLORS.muted, fontSize: 7, text: detail })),
  ],
});

export interface KeyFigure {
  label: string;
  value: number | { amountFcfa: number };
  hint: string;
  color?: string;
}

export const keyFigures = (figures: readonly KeyFigure[]): Content => ({
  layout: {
    fillColor: () => SOFT,
    hLineWidth: () => 0,
    paddingBottom: () => 8,
    paddingLeft: () => 9,
    paddingRight: () => 4,
    paddingTop: () => 8,
    vLineColor: () => "#ffffff",
    vLineWidth: (index) => (index === 0 || index === figures.length ? 0 : 6),
  },
  margin: [0, 0, 0, 12],
  table: {
    body: [
      figures.map(({ color = DARK, hint, label, value }) => ({
        stack: [
          { color: COLORS.muted, fontSize: 7.5, text: label },
          {
            margin: [0, 1, 0, 1] as Margins,
            text:
              typeof value === "number"
                ? [
                    {
                      bold: true,
                      color,
                      fontSize: 14,
                      text: pdfText(formatQty(value)),
                    },
                  ]
                : amountText(value.amountFcfa, { color, size: 14 }),
          },
          { color: COLORS.muted, fontSize: 7.5, text: pdfText(hint) },
        ],
      })),
    ],
    widths: figures.map(() => "*"),
  },
});

export interface CostPart {
  label: string;
  amountFcfa: number;
  /** Calcul ou répartition du montant, en petit. */
  note: string;
}

const PART_COLORS = ["#0f766e", "#d97706", "#2563eb", "#7c3aed", "#db2777", "#65a30d", "#64748b"];
const PARTS_PER_ROW = 4;
const PART_GAP = 1.5;

type ColoredPart = CostPart & { color: string | undefined; share: number };

const partLegend = (part: ColoredPart) => ({
  columnGap: 0,
  columns: [
    {
      canvas: [{ color: part.color, h: 6, type: "rect" as const, w: 6, x: 0, y: 2 }],
      width: 9,
    },
    {
      stack: [
        { color: COLORS.muted, fontSize: 7.5, text: printable(part.label) },
        {
          text: [
            ...amountText(part.amountFcfa, { size: 8.5 }),
            {
              color: COLORS.muted,
              fontSize: 7.5,
              text: ` ${NBSP}${percentText(part.share)}`,
            },
          ],
        },
        { color: COLORS.muted, fontSize: 6.5, text: pdfText(part.note) },
      ],
      width: "*",
    },
  ],
  width: "*",
});

/** De quoi est fait le prix de revient : une barre, et le détail de chaque part dessous. */
export const costBreakdown = (parts: readonly CostPart[]): Content[] => {
  const filled = parts.filter((part) => part.amountFcfa > 0);
  if (filled.length < 2) {
    return [];
  }
  const total = filled.reduce((sum, part) => sum + part.amountFcfa, 0);
  const colored = filled.map((part, index): ColoredPart => ({
    ...part,
    color: PART_COLORS[index % PART_COLORS.length],
    share: part.amountFcfa / total,
  }));
  let x = 0;
  const bar = colored.map(({ color, share }) => {
    const width = share * CONTENT_WIDTH;
    const rect = {
      color,
      h: 8,
      type: "rect" as const,
      w: Math.max(width - PART_GAP, 1),
      x,
      y: 0,
    };
    x += width;
    return rect;
  });
  const rows: Content[] = [];
  for (let start = 0; start < colored.length; start += PARTS_PER_ROW) {
    const row = colored.slice(start, start + PARTS_PER_ROW);
    rows.push({
      columnGap: 8,
      columns: [
        ...row.map(partLegend),
        ...Array.from({ length: PARTS_PER_ROW - row.length }, () => ({
          text: "",
          width: "*",
        })),
      ],
      margin: [0, 5, 0, 0],
    });
  }
  return [{ margin: [0, 0, 0, 12], stack: [{ canvas: bar }, ...rows] }];
};

/** Un article du document : ce que la ligne en dit, complété par le catalogue. */
export interface SheetArticle {
  label: string;
  code: string | null;
  category: string | null;
  /** Image en `data:` ; `null` sans photo. */
  photo: string | null;
  qty: number;
  unit: string;
}

const UNCLASSIFIED = "Sans catégorie";

/** Les catégories les plus fournies d'abord, les articles à classer en dernier. */
const groupByCategory = <T extends SheetArticle>(
  lines: readonly T[],
): { isClassified: boolean; groups: [string, T[]][] } => {
  const groups = [
    ...Map.groupBy(lines, (line) => printable(line.category) || UNCLASSIFIED),
  ].toSorted(
    ([a, first], [b, second]) =>
      Number(a === UNCLASSIFIED) - Number(b === UNCLASSIFIED) || second.length - first.length,
  );
  return {
    groups,
    isClassified: groups.some(([name]) => name !== UNCLASSIFIED),
  };
};

export interface SheetColumn<T> {
  header: string;
  width: number;
  cell: (line: T) => TableCell;
  /** Montant repris dans les totaux par catégorie et le total général. */
  amount?: (line: T) => number;
  /** Couleur de ces totaux. */
  color?: string;
}

const rowLayout: CustomTableLayout = {
  hLineColor: () => LINE,
  hLineWidth: (index) => (index === 0 ? 0 : 0.6),
  paddingBottom: () => 4,
  paddingLeft: () => 3,
  paddingRight: () => 3,
  paddingTop: () => 4,
  vLineWidth: () => 0,
};

const photoCell = (photo: string | null, width: number, height: number): TableCell =>
  photo ? { alignment: "center", fit: [width, height], image: photo } : { text: "" };

/**
 * Tableau des articles, une catégorie après l'autre. Chaque catégorie est un tableau dont la bande
 * est l'en-tête : elle ne reste jamais seule en bas d'une page et se répète sur la suivante.
 * `titles` donne les titres des colonnes, à rappeler en haut de chaque page.
 */
export const articleTable = <T extends SheetArticle>(
  lines: readonly T[],
  columns: readonly SheetColumn<T>[],
  detail: (line: T) => (string | null)[],
): { content: Content[]; titles: () => ContentTable } => {
  const hasPhotos = lines.some((line) => line.photo);
  const widths = () => [
    ...(hasPhotos ? [PHOTO_SIZE + 2] : []),
    "*",
    ...columns.map((column) => column.width),
  ];
  const firstTotal = columns.findIndex((column) => column.amount);
  const labelSpan = (hasPhotos ? 2 : 1) + firstTotal;

  /** Un libellé sur les premières colonnes, puis les totaux des autres. */
  const totalRow = (
    label: object,
    rows: readonly T[],
    style: (column: SheetColumn<T>) => AmountStyle,
  ): TableCell[] => [
    { ...label, colSpan: labelSpan } as TableCell,
    ...Array.from({ length: labelSpan - 1 }, () => ({ text: "" })),
    ...columns.slice(firstTotal).map((column): TableCell => {
      const total = rows.reduce((sum, row) => sum + (column.amount?.(row) ?? 0), 0);
      return { alignment: "right", text: amountText(total, style(column)) };
    }),
  ];

  const title = { bold: true, color: COLORS.muted, fontSize: 7 };
  const titles = (): ContentTable => ({
    layout: { ...rowLayout, hLineWidth: () => 0 },
    table: {
      body: [
        [
          ...(hasPhotos ? [{ text: "" }] : []),
          { ...title, text: "ARTICLE" },
          ...columns.map((column) => ({
            ...title,
            alignment: "right" as const,
            text: column.header.toUpperCase(),
          })),
        ],
      ],
      widths: widths(),
    },
  });

  const articleRow = (line: T): TableCell[] => [
    ...(hasPhotos ? [photoCell(line.photo, PHOTO_SIZE, PHOTO_SIZE)] : []),
    {
      stack: [
        { bold: true, fontSize: 9, text: printable(line.label) },
        {
          color: COLORS.muted,
          fontSize: 7.5,
          text: [printable(line.code), ...detail(line)].filter(Boolean).join("  ·  "),
        },
      ],
    },
    ...columns.map((column) => column.cell(line)),
  ];

  const { groups, isClassified } = groupByCategory(lines);
  const band = (name: string, rows: readonly T[]) => {
    const counts = [countOf(rows.length, "article"), quantitiesOf(rows)].filter(Boolean);
    const label = [
      { bold: true, color: COLORS.primary, fontSize: 9.5, text: name },
      { color: COLORS.muted, fontSize: 8, text: `   ${counts.join(" · ")}` },
    ];
    return totalRow({ text: label }, rows, ({ color }) => ({
      color,
      size: 8.5,
    }));
  };
  const tables = groups.map(([name, rows]): ContentTable => ({
    layout: {
      ...rowLayout,
      fillColor: (row) => (isClassified && row === 0 ? COLORS.primaryLight : null),
    },
    table: {
      body: [...(isClassified ? [band(name, rows)] : []), ...rows.map(articleRow)],
      dontBreakRows: true,
      ...(isClassified ? { headerRows: 1, keepWithHeaderRows: 1 } : {}),
      widths: widths(),
    },
  }));
  const total: ContentTable = {
    layout: { ...rowLayout, fillColor: () => DARK, hLineWidth: () => 0 },
    table: {
      body: [
        totalRow({ bold: true, color: "#ffffff", fontSize: 10, text: "Total" }, lines, () => ({
          color: "#ffffff",
          currencyColor: ON_DARK_MUTED,
          size: 9,
        })),
      ],
      dontBreakRows: true,
      widths: widths(),
    },
  };
  return { content: [titles(), ...tables, total], titles };
};

/** Remarques, avant les articles : à la fin, elles se perdraient seules sur une page. */
export const sheetNotes = (notes: string | null): Content[] => {
  const text = printable(notes);
  return text
    ? [
        {
          color: COLORS.muted,
          fontSize: 8,
          margin: [0, 0, 0, 10],
          text: [{ bold: true, color: COLORS.text, text: "Notes  " }, text],
        },
      ]
    : [];
};

interface Price {
  amountFcfa: number;
  /** Ce qu'il achète : « la pièce », « / carton ». */
  per: string;
}

export interface PriceCard extends SheetArticle {
  price: Price;
  /** Second prix : celui du carton quand le premier est à la pièce. */
  packPrice: Price | null;
  packing: string | null;
}

const CARDS_PER_ROW = 3;
const CARD_PHOTO_WIDTH = 150;
const CARD_PHOTO_HEIGHT = 70;

const priceText = ({ amountFcfa, per }: Price, style: AmountStyle): Content => ({
  margin: [4, 0, 4, 1],
  text: [
    ...amountText(amountFcfa, style),
    { color: COLORS.muted, fontSize: 8, text: ` ${per.replaceAll(" ", NBSP)}` },
  ],
});

const priceCard = (card: PriceCard, hasPhotos: boolean): TableCell => ({
  stack: [
    ...(hasPhotos
      ? [
          {
            layout: "noBorders",
            table: {
              body: [[photoCell(card.photo, CARD_PHOTO_WIDTH, CARD_PHOTO_HEIGHT)]],
              heights: CARD_PHOTO_HEIGHT + 4,
              widths: ["*"],
            },
          },
        ]
      : []),
    {
      bold: true,
      fontSize: 10,
      margin: [4, 3, 4, 0] as Margins,
      text: printable(card.label),
    },
    {
      color: COLORS.muted,
      fontSize: 7.5,
      margin: [4, 1, 4, 3] as Margins,
      text: [printable(card.code), card.packing].filter(Boolean).join("  ·  "),
    },
    ...(card.price.amountFcfa > 0
      ? [
          priceText(card.price, { color: COLORS.primary, size: 15 }),
          ...(card.packPrice ? [priceText(card.packPrice, { size: 9 })] : []),
        ]
      : [
          {
            bold: true,
            margin: [4, 2, 4, 2] as Margins,
            text: "Prix à confirmer",
          },
        ]),
  ],
});

const cardRow = (row: TableCell[]): ContentTable => ({
  layout: {
    hLineColor: () => LINE,
    // Les rangées se touchent : leurs deux traits n'en font qu'un.
    hLineWidth: () => 0.4,
    paddingBottom: () => 5,
    paddingLeft: () => 3,
    paddingRight: () => 3,
    paddingTop: () => 3,
    vLineColor: () => LINE,
    vLineWidth: () => 0.8,
  },
  table: { body: [row], dontBreakRows: true, widths: ["*", "*", "*"] },
});

/** Articles en cartes, trois de front, une catégorie après l'autre. */
export const priceCards = (cards: readonly PriceCard[]): Content[] => {
  const hasPhotos = cards.some((card) => card.photo);
  const { groups, isClassified } = groupByCategory(cards);
  return groups.flatMap(([name, items], groupIndex): Content[] => {
    const rows: TableCell[][] = [];
    for (let start = 0; start < items.length; start += CARDS_PER_ROW) {
      const row = items.slice(start, start + CARDS_PER_ROW);
      rows.push([
        ...row.map((card) => priceCard(card, hasPhotos)),
        ...Array.from({ length: CARDS_PER_ROW - row.length }, () => ({
          border: [false, false, false, false] as [boolean, boolean, boolean, boolean],
          text: "",
        })),
      ]);
    }
    const heading = {
      bold: true,
      color: COLORS.primary,
      fontSize: 12,
      margin: [0, groupIndex === 0 ? 0 : 12, 0, 6] as Margins,
      text: name,
    };
    return [
      // Le nom d'une catégorie reste avec ses premiers articles.
      {
        stack: [...(isClassified ? [heading] : []), ...rows.slice(0, 1).map(cardRow)],
        unbreakable: true,
      },
      ...rows.slice(1).map(cardRow),
    ];
  });
};

export interface SheetFrame {
  company: Company;
  /** Ex. : « Simulation d'import ». */
  kind: string;
  title: string;
  /** Lignes grises sous le titre : date, taux, volume… */
  meta: readonly (readonly (string | null | undefined)[])[];
  watermark?: string;
  /** Titres des colonnes, rappelés en haut des pages suivantes. */
  titles?: () => ContentTable;
}

const sheetTitle = (frame: SheetFrame, companyName: string): Content => ({
  columns: [
    {
      stack: [
        {
          bold: true,
          characterSpacing: 0.8,
          color: COLORS.primary,
          fontSize: 8,
          text: frame.kind.toUpperCase(),
        },
        {
          bold: true,
          color: DARK,
          fontSize: 18,
          margin: [0, 2, 0, 2],
          text: printable(frame.title),
        },
        ...frame.meta
          .map((items) => items.filter(Boolean).join("  ·  "))
          .filter(Boolean)
          .map((line) => ({
            color: COLORS.muted,
            fontSize: 8.5,
            text: printable(line),
          })),
      ],
      width: "*",
    },
    {
      alignment: "right",
      stack: [
        { bold: true, fontSize: 10, text: companyName },
        ...[frame.company.companyPhone, frame.company.companyAddress]
          .filter(Boolean)
          .map((line) => ({ color: COLORS.muted, fontSize: 8, text: line })),
      ],
      width: 170,
    },
  ],
  // Le haut de page laisse la place au rappel des pages suivantes, inutile sur la première.
  margin: [0, -22, 0, 12],
});

/** Page A4 : le titre sur la première, le rappel du document et des colonnes sur les suivantes. */
export const sheetDocument = (frame: SheetFrame, content: Content[]): TDocumentDefinitions => {
  const companyName = frame.company.companyName || "G-stock";
  const generatedAt = pdfText(formatDateTime(new Date()));
  const small = { color: COLORS.muted, fontSize: 7 };
  return {
    content: [sheetTitle(frame, companyName), ...content],
    defaultStyle: {
      color: COLORS.text,
      font: "Roboto",
      fontSize: 9,
      lineHeight: 1.15,
    },
    footer: (page, count) => ({
      columns: [
        { ...small, text: `Document généré par G-stock le ${generatedAt}` },
        { ...small, alignment: "right", text: `Page ${page} / ${count}` },
      ],
      margin: [PAGE_MARGIN, 14, PAGE_MARGIN, 0],
    }),
    header: (page) =>
      page === 1
        ? null
        : {
            margin: [PAGE_MARGIN, 18, PAGE_MARGIN, 0],
            stack: [
              {
                columns: [
                  { bold: true, fontSize: 8, text: printable(frame.title) },
                  {
                    alignment: "right",
                    color: COLORS.muted,
                    fontSize: 8,
                    text: `${frame.kind} · ${companyName}`,
                  },
                ],
                margin: [0, 0, 0, 6],
              },
              ...(frame.titles ? [frame.titles()] : []),
            ],
          },
    info: {
      creator: "G-stock",
      title: `${frame.kind} ${printable(frame.title)}`,
    },
    pageMargins: [PAGE_MARGIN, TOP_MARGIN, PAGE_MARGIN, BOTTOM_MARGIN],
    pageSize: "A4",
    ...(frame.watermark
      ? {
          watermark: {
            bold: true,
            color: COLORS.danger,
            opacity: 0.12,
            text: frame.watermark,
          },
        }
      : {}),
  };
};
