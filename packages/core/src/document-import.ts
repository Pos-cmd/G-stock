import { normalizeLabel } from "./comparison";
import type { FeeCurrency, PricingBasis, PurchaseCurrency } from "./enums";
import { lineGoodsAmount } from "./purchasing";

/**
 * Import d'un document fournisseur lu par l'IA. L'IA recopie ce qui est écrit ; tout ce qui se
 * calcule (base du prix, totaux, rapprochement avec le catalogue) se fait ici, sans elle.
 */

/** D'où vient le nom proposé pour un article. */
export const IMPORT_NAME_SOURCES = ["printed", "translated", "photo", "code"] as const;
export type ImportNameSource = (typeof IMPORT_NAME_SOURCES)[number];

export const IMPORT_NAME_SOURCE_LABELS: Record<ImportNameSource, string> = {
  code: "Code seul, nom à donner",
  photo: "Nom proposé d'après la photo",
  printed: "Nom du document",
  translated: "Nom traduit",
};

/** Point à vérifier sur une ligne lue. */
export type ImportIssue =
  | "name_missing"
  | "pieces_missing"
  | "price_missing"
  | "qty_missing"
  | "total_mismatch"
  | "unit_mismatch"
  | "weight_missing";

export const IMPORT_ISSUE_LABELS: Record<ImportIssue, string> = {
  name_missing: "Nom à compléter",
  pieces_missing: "Pièces par unité à compléter",
  price_missing: "Prix introuvable",
  qty_missing: "Quantité introuvable",
  total_mismatch: "Différent du total imprimé",
  unit_mismatch: "Unité différente de celle du catalogue : vérifiez la quantité",
  weight_missing: "Poids à compléter",
};

/** Une ligne telle que l'IA l'a recopiée ; chaîne vide ou `null` : absent du document. */
export interface ReadLine {
  code: string;
  printedName: string;
  name: string;
  nameSource: ImportNameSource;
  catalogName: string;
  /** Catégorie proposée, de préférence parmi celles du catalogue. */
  category: string;
  qty: number | null;
  unit: string;
  unitPrice: number | null;
  pricingBasis: PricingBasis;
  piecesPerUnit: number | null;
  /** Poids total de la ligne, en kg. */
  weightKg: number | null;
  lineTotal: number | null;
  unsure: boolean;
  comment: string;
  /** Numéro du document où la ligne est lue, tel que donné à l'IA (1, 2…). */
  source: number | null;
  /** Où se trouve la photo de l'article sur la page, si elle y est. */
  photoBox: PhotoBox | null;
}

/** Place d'une photo sur l'image d'une page, en millièmes de sa largeur et de sa hauteur. */
export interface PhotoBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ReadFee {
  label: string;
  amount: number;
  currency: FeeCurrency | "unknown";
}

export interface ReadDocument {
  supplierName: string;
  documentNumber: string;
  currency: PurchaseCurrency | "unknown";
  goodsTotal: number | null;
  totalCbm: number | null;
  totalWeightKg: number | null;
  lines: readonly ReadLine[];
  fees: readonly ReadFee[];
  remarks: readonly string[];
}

export interface CatalogProduct {
  id: string;
  name: string;
  reference: string | null;
  category: string | null;
  unit: string;
}

/** Ce qui a fait reconnaître un produit du catalogue : son code, son nom, ou l'avis de l'IA. */
export type CatalogMatchReason = "code" | "name" | "ai";

export interface CatalogMatch {
  product: CatalogProduct;
  reason: CatalogMatchReason;
}

/** Quantité et prix d'une ligne, dans une unité donnée. */
export type LineQuantities = Pick<
  ImportedLine,
  "piecesPerUnit" | "pricingBasis" | "qty" | "unit" | "unitPrice"
>;

export interface ImportedLine {
  /** Produit du catalogue qui ressemble à cet article ; `productId` dit s'il est employé. */
  match: CatalogMatch | null;
  /** Nom proposé pour un nouveau produit. */
  proposedName: string;
  /** Quantité et prix tels que lus, pour y revenir si le produit du catalogue est écarté. */
  asRead: LineQuantities;
  photoBox: PhotoBox | null;
  supplierCode: string | null;
  /** Désignation du document, dans sa langue. */
  printedName: string | null;
  name: string;
  nameSource: ImportNameSource;
  /** Catégorie du produit, ou celle proposée s'il n'en a pas. */
  category: string | null;
  /** Produit du catalogue proposé ; à confirmer par l'utilisateur. */
  productId: string | null;
  qty: number | null;
  unit: string;
  unitPrice: number | null;
  pricingBasis: PricingBasis;
  piecesPerUnit: number | null;
  weightTons: number | null;
  /** Total imprimé sur la ligne, s'il y en a un. */
  printedTotal: number | null;
  /** L'IA signale une lecture difficile. */
  unsure: boolean;
  comment: string | null;
  /** Rang (à partir de 0) du document où la ligne est lue, pour l'afficher à côté. */
  sourceIndex: number | null;
}

export interface ImportedFee {
  label: string;
  amount: number;
  currency: FeeCurrency;
}

export interface ImportedDocument {
  supplierName: string | null;
  documentNumber: string | null;
  /** `null` : devise illisible, à choisir. */
  currency: PurchaseCurrency | null;
  lines: ImportedLine[];
  fees: ImportedFee[];
  freightCbm: number | null;
  totalWeightKg: number | null;
  /** Total de la marchandise imprimé sur le document, pour le comparer au total calculé. */
  printedGoodsTotal: number | null;
  remarks: string[];
}

const KG_PER_TON = 1000;
const MAX_NAME_LENGTH = 120;
const MAX_CODE_LENGTH = 60;
const MAX_UNIT_LENGTH = 30;
const MAX_CATEGORY_LENGTH = 60;
const MAX_FEE_LABEL_LENGTH = 80;
const MAX_NOTE_LENGTH = 300;
const DEFAULT_UNIT = "unité";
/** Écart admis entre un total calculé et un total imprimé : arrondis du fournisseur. */
const TOTAL_TOLERANCE_RATIO = 0.005;
const TOTAL_TOLERANCE_AMOUNT = 0.05;
const WHITESPACE = /\s+/gu;

const text = (value: string, maxLength: number): string | null =>
  value.trim().slice(0, maxLength).trim() || null;

const positive = (value: number | null): number | null =>
  value !== null && Number.isFinite(value) && value > 0 ? value : null;

/** Deux totaux égaux, aux arrondis du fournisseur près. */
export const isSameTotal = (computed: number, printed: number): boolean =>
  Math.abs(computed - printed) <=
  Math.max(TOTAL_TOLERANCE_AMOUNT, Math.abs(printed) * TOTAL_TOLERANCE_RATIO);

type PricedLine = Pick<
  ImportedLine,
  "piecesPerUnit" | "pricingBasis" | "qty" | "unitPrice" | "weightTons"
>;

/** Montant d'une ligne importée, dans la devise du document. */
export const importedLineAmount = (line: PricedLine): number =>
  lineGoodsAmount({
    ...line,
    qty: line.qty ?? 0,
    trips: 1,
    unitPrice: line.unitPrice ?? 0,
  });

const BASES_BY_LIKELIHOOD: readonly PricingBasis[] = ["unit", "piece", "weight"];

/**
 * Base du prix : celle que l'IA a lue, sauf si seule une autre retombe sur le total imprimé de la
 * ligne (prix d'une pièce pris pour celui du carton, par exemple).
 */
const resolveBasis = (line: PricedLine, printedTotal: number | null): PricingBasis => {
  if (printedTotal === null || isSameTotal(importedLineAmount(line), printedTotal)) {
    return line.pricingBasis;
  }
  return (
    BASES_BY_LIKELIHOOD.find((pricingBasis) =>
      isSameTotal(importedLineAmount({ ...line, pricingBasis }), printedTotal),
    ) ?? line.pricingBasis
  );
};

const SINGLE_UNITS = new Set(["pièce", "piece", "pcs", "unité", "unite"]);
const isSingleUnit = (unit: string): boolean => SINGLE_UNITS.has(normalizeLabel(unit));
const isSameUnit = (a: string, b: string): boolean =>
  normalizeLabel(a) === normalizeLabel(b) || (isSingleUnit(a) && isSingleUnit(b));

/** Le produit se compte en rouleaux et le document en cartons : la quantité n'est pas la même. */
const hasUnitMismatch = (
  line: Partial<Pick<ImportedLine, "asRead" | "match" | "productId" | "unit">> &
    Pick<ImportedLine, "qty">,
): boolean =>
  Boolean(line.productId && line.asRead && line.unit) &&
  !isSameUnit(line.asRead?.unit ?? "", line.unit ?? "") &&
  line.qty === line.asRead?.qty;

/** Points à vérifier d'une ligne, recalculés après chaque correction de l'utilisateur. */
export const importedLineIssues = (
  line: PricedLine &
    Pick<ImportedLine, "name" | "printedTotal"> &
    Partial<Pick<ImportedLine, "asRead" | "match" | "productId" | "unit">>,
): ImportIssue[] => {
  const checks: readonly [ImportIssue, boolean][] = [
    ["name_missing", !line.name.trim()],
    ["qty_missing", !line.qty],
    ["price_missing", !line.unitPrice],
    ["pieces_missing", line.pricingBasis === "piece" && !line.piecesPerUnit],
    ["weight_missing", line.pricingBasis === "weight" && !line.weightTons],
  ];
  const issues = checks.flatMap(([issue, present]) => (present ? [issue] : []));
  const totalDiffers =
    line.printedTotal !== null && !isSameTotal(importedLineAmount(line), line.printedTotal);
  // Un montant incomplet diffère forcément : on ne signale l'écart que sur une ligne complète.
  if (issues.length === 0 && totalDiffers) {
    issues.push("total_mismatch");
  }
  if (hasUnitMismatch(line)) {
    issues.push("unit_mismatch");
  }
  return issues;
};

const normalizeCode = (code: string): string => code.replaceAll(WHITESPACE, "").toUpperCase();

/**
 * Emploie un produit du catalogue pour la ligne. Un produit compté à la pièce reçoit des pièces :
 * 2 cartons de 100 deviennent 200 pièces, au prix d'une pièce.
 */
export const withCatalogProduct = <T extends ImportedLine>(line: T, product: CatalogProduct): T => {
  const { asRead } = line;
  const linked = {
    ...line,
    category: product.category || line.category,
    name: product.name,
    productId: product.id,
    unit: product.unit,
  };
  const pieces = asRead.piecesPerUnit;
  const countsPieces = isSingleUnit(product.unit) && !isSingleUnit(asRead.unit);
  if (!countsPieces || !pieces || !asRead.qty || asRead.pricingBasis === "weight") {
    return linked;
  }
  const unitPrice =
    asRead.unitPrice !== null && asRead.pricingBasis === "unit"
      ? asRead.unitPrice / pieces
      : asRead.unitPrice;
  return {
    ...linked,
    piecesPerUnit: null,
    pricingBasis: "unit",
    qty: asRead.qty * pieces,
    unitPrice,
  };
};

/** Écarte le produit du catalogue : la ligne redevient un nouvel article, sous `name`. */
export const withoutCatalogProduct = <T extends ImportedLine>(line: T, name: string): T => {
  const released = { ...line, name, productId: null };
  // Une quantité convertie en pièces reprend celle du document ; sinon les corrections restent.
  return isSameUnit(line.unit, line.asRead.unit) ? released : { ...released, ...line.asRead };
};

/** Nom libre le plus proche : avec le code de l'article, sinon avec un numéro. */
export const distinctProductName = (
  name: string,
  supplierCode: string | null,
  takenNames: ReadonlySet<string>,
): string => {
  const isFree = (candidate: string) => !takenNames.has(normalizeLabel(candidate));
  const withSuffix = (suffix: string) =>
    `${name.slice(0, MAX_NAME_LENGTH - suffix.length - 1)} ${suffix}`;
  if (isFree(name)) {
    return name;
  }
  if (supplierCode && isFree(withSuffix(supplierCode))) {
    return withSuffix(supplierCode);
  }
  let rank = 2;
  while (!isFree(withSuffix(String(rank)))) {
    rank += 1;
  }
  return withSuffix(String(rank));
};

/**
 * Produit du catalogue correspondant à une ligne : par référence si elle est unique, puis par nom,
 * puis par le nom que l'IA a reconnu dans le catalogue.
 */
const createMatcher = (catalog: readonly CatalogProduct[]) => {
  const byName = new Map(catalog.map((product) => [normalizeLabel(product.name), product]));
  const byCode = Map.groupBy(
    catalog.filter((product) => product.reference?.trim()),
    (product) => normalizeCode(product.reference ?? ""),
  );
  return (line: ReadLine): CatalogMatch | null => {
    const sameCode = line.code.trim() ? (byCode.get(normalizeCode(line.code)) ?? []) : [];
    const [onlyMatch] = sameCode;
    if (onlyMatch && sameCode.length === 1) {
      return { product: onlyMatch, reason: "code" };
    }
    for (const [name, reason] of [
      [line.printedName, "name"],
      [line.name, "name"],
      [line.catalogName, "ai"],
    ] as const) {
      const product = name.trim() ? byName.get(normalizeLabel(name)) : undefined;
      if (product) {
        return { product, reason };
      }
    }
    return null;
  };
};

/**
 * L'IA rattache parfois deux articles voisins (un robinet en 1/2 et en 3/4) au même produit. Quand
 * leurs codes diffèrent, son avis ne suffit pas : mieux vaut un article à part qu'un stock mêlé.
 */
const withoutDoubtfulMatches = (
  lines: readonly ReadLine[],
  matches: readonly (CatalogMatch | null)[],
): (CatalogMatch | null)[] =>
  matches.map((match, index) => {
    const code = normalizeCode(lines[index]?.code ?? "");
    const isShared = matches.some(
      (other, position) =>
        other?.product.id === match?.product.id &&
        normalizeCode(lines[position]?.code ?? "") !== code,
    );
    return match?.reason === "ai" && isShared ? null : match;
  });

/**
 * Le nom d'un produit est unique : deux articles différents qui recevraient le même nom prennent
 * leur code en plus (« Robinet chromé K-102 »), sinon un numéro.
 */
const withDistinctNames = (lines: readonly ImportedLine[]): ImportedLine[] => {
  const groups = Map.groupBy(
    lines.filter((line) => !line.productId && line.name),
    (line) => normalizeLabel(line.name),
  );
  return lines.map((line) => {
    const key = normalizeLabel(line.name);
    const group = groups.get(key) ?? [];
    const rank = group.indexOf(line);
    if (rank === -1 || group.length < 2) {
      return line;
    }
    const { supplierCode } = line;
    const codeIsDistinct =
      supplierCode !== null &&
      !key.includes(normalizeLabel(supplierCode)) &&
      group.every((other) => other === line || other.supplierCode !== supplierCode);
    const suffix = codeIsDistinct ? supplierCode : String(rank + 1);
    const name = `${line.name.slice(0, MAX_NAME_LENGTH - suffix.length - 1)} ${suffix}`;
    return { ...line, name, proposedName: name };
  });
};

/**
 * Une seule écriture par catégorie : « robinetterie » et « Robinetterie » n'en font qu'une, dans
 * l'écriture du catalogue si elle y est déjà.
 */
const createCategoryReader = (catalog: readonly CatalogProduct[]) => {
  const spellings = new Map(
    catalog.flatMap(({ category }) => (category ? [[normalizeLabel(category), category]] : [])),
  );
  return (value: string): string | null => {
    const category = text(value, MAX_CATEGORY_LENGTH);
    if (!category) {
      return null;
    }
    const key = normalizeLabel(category);
    const known = spellings.get(key);
    if (known) {
      return known;
    }
    const spelling = category.charAt(0).toUpperCase() + category.slice(1);
    spellings.set(key, spelling);
    return spelling;
  };
};

const PHOTO_BOX_SCALE = 1000;
const MIN_PHOTO_BOX_SIDE = 25;

/** Cadre exploitable : dans la page, à l'endroit, et plus grand qu'une puce. */
const toPhotoBox = (box: PhotoBox | null): PhotoBox | null => {
  if (!box || !Object.values(box).every(Number.isFinite)) {
    return null;
  }
  const clamp = (value: number) => Math.min(Math.max(value, 0), PHOTO_BOX_SCALE);
  const clamped = {
    bottom: clamp(box.bottom),
    left: clamp(box.left),
    right: clamp(box.right),
    top: clamp(box.top),
  };
  const isUsable =
    clamped.right - clamped.left >= MIN_PHOTO_BOX_SIDE &&
    clamped.bottom - clamped.top >= MIN_PHOTO_BOX_SIDE;
  return isUsable ? clamped : null;
};

const importLine = (
  line: ReadLine,
  match: CatalogMatch | null,
  category: string | null,
): ImportedLine => {
  const weightKg = positive(line.weightKg);
  const printedTotal = positive(line.lineTotal);
  const supplierCode = text(line.code, MAX_CODE_LENGTH);
  const proposedName = text(line.name, MAX_NAME_LENGTH);
  const priced = {
    piecesPerUnit: positive(line.piecesPerUnit),
    pricingBasis: line.pricingBasis,
    qty: positive(line.qty),
    unitPrice: positive(line.unitPrice),
    weightTons: weightKg === null ? null : weightKg / KG_PER_TON,
  };
  const asRead: LineQuantities = {
    ...priced,
    pricingBasis: resolveBasis(priced, printedTotal),
    unit: text(line.unit, MAX_UNIT_LENGTH) ?? DEFAULT_UNIT,
  };
  const name = proposedName ?? supplierCode ?? "";
  const imported: ImportedLine = {
    ...asRead,
    asRead,
    category,
    comment: text(line.comment, MAX_NOTE_LENGTH),
    match,
    name,
    nameSource: proposedName ? line.nameSource : "code",
    photoBox: toPhotoBox(line.photoBox),
    printedName: text(line.printedName, MAX_NOTE_LENGTH),
    printedTotal,
    productId: null,
    proposedName: name,
    sourceIndex: line.source !== null && line.source >= 1 ? Math.trunc(line.source) - 1 : null,
    supplierCode,
    unsure: line.unsure,
    weightTons: priced.weightTons,
  };
  return match ? withCatalogProduct(imported, match.product) : imported;
};

/** Met au propre un document lu par l'IA : valeurs contrôlées, catalogue rapproché. */
export const toImportedDocument = (
  document: ReadDocument,
  catalog: readonly CatalogProduct[],
): ImportedDocument => {
  const currency = document.currency === "unknown" ? null : document.currency;
  const readCategory = createCategoryReader(catalog);
  const matches = withoutDoubtfulMatches(
    document.lines,
    document.lines.map(createMatcher(catalog)),
  );
  return {
    currency,
    documentNumber: text(document.documentNumber, MAX_FEE_LABEL_LENGTH),
    fees: document.fees.flatMap((fee): ImportedFee[] => {
      const label = text(fee.label, MAX_FEE_LABEL_LENGTH);
      const amount = positive(fee.amount);
      const feeCurrency = fee.currency === "unknown" ? (currency ?? "rmb") : fee.currency;
      return label && amount ? [{ amount, currency: feeCurrency, label }] : [];
    }),
    freightCbm: positive(document.totalCbm),
    lines: withDistinctNames(
      document.lines.map((line, index) =>
        importLine(line, matches[index] ?? null, readCategory(line.category)),
      ),
    ),
    printedGoodsTotal: positive(document.goodsTotal),
    remarks: document.remarks.flatMap((remark) => text(remark, MAX_NOTE_LENGTH) ?? []),
    supplierName: text(document.supplierName, MAX_NAME_LENGTH),
    totalWeightKg: positive(document.totalWeightKg),
  };
};
