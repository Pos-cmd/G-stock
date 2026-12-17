import { strFromU8, unzip } from "fflate";
import type { Unzipped } from "fflate";

/**
 * Lecture d'un classeur Excel (.xlsx) dans le navigateur : le texte des cellules, et les photos
 * avec la ligne où elles sont posées. Trois façons de mettre une photo dans un classeur sont
 * reconnues : image flottante, image « dans la cellule » d'Excel, et celle de WPS (DISPIMG), très
 * courante dans les devis chinois.
 */

export interface SheetImage {
  row: number;
  /** Dernière ligne couverte : une photo peut s'étendre sur une cellule fusionnée. */
  lastRow: number;
  bytes: Uint8Array;
  mimeType: string;
}

export interface SheetRow {
  number: number;
  /** Cellules non vides, avec leur colonne (« B : Robinet »). */
  cells: string[];
  /** Les mêmes, sans leur colonne. */
  values: string[];
}

export interface WorkbookSheet {
  name: string;
  rows: SheetRow[];
  images: SheetImage[];
}

/** Au-delà, un fichier décompressé n'est pas un devis (ou cherche à saturer la mémoire). */
const MAX_ENTRY_BYTES = 80 * 1024 * 1024;
const SIGNIFICANT_DIGITS = 12;

const IMAGE_TYPES: Record<string, string> = {
  bmp: "image/bmp",
  gif: "image/gif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

const extract = (data: ArrayBuffer): Promise<Unzipped> =>
  // oxlint-disable-next-line promise/avoid-new -- fflate n'a qu'une interface à rappel
  new Promise((resolve, reject) => {
    unzip(
      new Uint8Array(data),
      {
        filter: (file) => file.name.startsWith("xl/") && file.originalSize <= MAX_ENTRY_BYTES,
      },
      (error, entries) => {
        if (error) {
          reject(new Error("Ce classeur Excel est illisible"));
        } else {
          resolve(entries);
        }
      },
    );
  });

/** Éléments d'un nom donné, quel que soit le préfixe d'espace de noms (« x:row », « row »). */
const elements = (parent: Document | Element, name: string): Element[] => [
  ...parent.getElementsByTagNameNS("*", name),
];
const first = (parent: Document | Element, name: string): Element | null =>
  parent.getElementsByTagNameNS("*", name).item(0);

/** Attribut par son nom local : « r:embed », « r:id »… quel que soit le préfixe choisi. */
const attribute = (element: Element, localName: string): string | null =>
  [...element.attributes].find((item) => item.localName === localName)?.value ?? null;

const relationId = (element: Element): string | null =>
  [...element.attributes].find((item) => item.localName === "id" && item.prefix)?.value ?? null;

/** Chemin d'une cible dans l'archive, relative au fichier qui la cite ou absolue. */
const resolveTarget = (from: string, target: string): string =>
  decodeURIComponent(new URL(target, `http://classeur/${from}`).pathname.slice(1));

const createReader = (entries: Unzipped) => {
  const xml = (path: string): Document | null => {
    const bytes = entries[path];
    return bytes ? new DOMParser().parseFromString(strFromU8(bytes), "application/xml") : null;
  };
  /** Liens d'un fichier vers les autres : identifiant → chemin. */
  const relations = (path: string): Map<string, string> => {
    const slash = path.lastIndexOf("/") + 1;
    const document = xml(`${path.slice(0, slash)}_rels/${path.slice(slash)}.rels`);
    return new Map(
      (document ? elements(document, "Relationship") : [])
        .filter((item) => item.getAttribute("TargetMode") !== "External")
        .map((item) => [
          item.getAttribute("Id") ?? "",
          resolveTarget(path, item.getAttribute("Target") ?? ""),
        ]),
    );
  };
  const image = (path: string | undefined): Omit<SheetImage, "lastRow" | "row"> | null => {
    const bytes = path ? entries[path] : undefined;
    const mimeType = IMAGE_TYPES[path?.split(".").at(-1)?.toLowerCase() ?? ""];
    return bytes && mimeType ? { bytes, mimeType } : null;
  };
  return { image, relations, xml };
};
type WorkbookReader = ReturnType<typeof createReader>;

/** Texte d'une chaîne, sans la prononciation ajoutée par Excel aux caractères asiatiques. */
const stringText = (parent: Element): string =>
  elements(parent, "t")
    .filter((item) => item.parentElement?.localName !== "rPh")
    .map((item) => item.textContent ?? "")
    .join("");

/** Images de WPS : identifiant cité par la formule DISPIMG → chemin du fichier. */
const readWpsImages = (reader: WorkbookReader): Map<string, string> => {
  const path = "xl/cellimages.xml";
  const document = reader.xml(path);
  const images = new Map<string, string>();
  if (!document) {
    return images;
  }
  const relations = reader.relations(path);
  for (const item of elements(document, "cellImage")) {
    const name = first(item, "cNvPr")?.getAttribute("name");
    const blip = first(item, "blip");
    const target = relations.get((blip && attribute(blip, "embed")) ?? "");
    if (name && target) {
      images.set(name, target);
    }
  }
  return images;
};

/** Images « dans la cellule » d'Excel : numéro `vm` de la cellule → chemin du fichier. */
const readRichImages = (reader: WorkbookReader): Map<string, string> => {
  const images = new Map<string, string>();
  const metadata = reader.xml("xl/metadata.xml");
  const values = reader.xml("xl/richData/rdrichvalue.xml");
  const links = reader.xml("xl/richData/richValueRel.xml");
  if (!metadata || !values || !links) {
    return images;
  }
  const relations = reader.relations("xl/richData/richValueRel.xml");
  const targets = elements(links, "rel").map((item) => relations.get(relationId(item) ?? ""));
  const richValues = elements(values, "rv");
  const futureIndexes = elements(metadata, "rvb").map((item) => Number(item.getAttribute("i")));
  const valueMetadata = first(metadata, "valueMetadata");
  for (const [index, block] of (valueMetadata ? elements(valueMetadata, "bk") : []).entries()) {
    const futureIndex = Number(first(block, "rc")?.getAttribute("v"));
    const richValue = richValues[futureIndexes[futureIndex] ?? -1];
    const link = richValue ? Number(first(richValue, "v")?.textContent) : Number.NaN;
    const target = targets[link];
    if (target) {
      images.set(String(index + 1), target);
    }
  }
  return images;
};

const WPS_IMAGE = /DISPIMG\("(?<id>[^"]+)"/u;
const COLUMN = /^[A-Z]+/u;

const cellText = (cell: Element, sharedStrings: readonly string[]): string => {
  const type = cell.getAttribute("t");
  if (type === "inlineStr") {
    return stringText(cell);
  }
  const value = first(cell, "v")?.textContent ?? "";
  if (type === "s") {
    return sharedStrings[Number(value)] ?? "";
  }
  if (type === "e") {
    return "";
  }
  if (type === null || type === "n") {
    // 12.300000000000001 → 12.3 : les arrondis binaires d'Excel ne sont pas des prix.
    return value && Number.isFinite(Number(value))
      ? String(Number(Number(value).toPrecision(SIGNIFICANT_DIGITS)))
      : value;
  }
  return value;
};

/** En dessous, une image ne fait que déborder sur la ligne suivante (environ 4 mm). */
const MIN_ROW_OVERLAP_EMU = 150_000;

const lastCoveredRow = (anchor: Element, firstRow: number): number => {
  const to = first(anchor, "to");
  if (!to) {
    return firstRow;
  }
  const row = Number(first(to, "row")?.textContent ?? 0);
  const overlap = Number(first(to, "rowOff")?.textContent ?? 0);
  return Math.max(overlap >= MIN_ROW_OVERLAP_EMU ? row + 1 : row, firstRow);
};

/** Images flottantes d'une feuille, rattachées à la ligne de leur coin supérieur. */
const readDrawingImages = (reader: WorkbookReader, sheet: Document, path: string): SheetImage[] => {
  const drawing = first(sheet, "drawing");
  const drawingPath = reader.relations(path).get((drawing && relationId(drawing)) ?? "");
  const document = drawingPath ? reader.xml(drawingPath) : null;
  if (!document || !drawingPath) {
    return [];
  }
  const relations = reader.relations(drawingPath);
  return [...elements(document, "twoCellAnchor"), ...elements(document, "oneCellAnchor")].flatMap(
    (anchor) => {
      const from = first(anchor, "from");
      const row = Number((from && first(from, "row")?.textContent) ?? 0) + 1;
      return elements(anchor, "blip").flatMap((blip) => {
        const image = reader.image(relations.get(attribute(blip, "embed") ?? ""));
        return image ? [{ ...image, lastRow: lastCoveredRow(anchor, row), row }] : [];
      });
    },
  );
};

interface SharedParts {
  strings: string[];
  wpsImages: Map<string, string>;
  richImages: Map<string, string>;
}

const readSheet = (
  reader: WorkbookReader,
  name: string,
  path: string,
  shared: SharedParts,
): WorkbookSheet | null => {
  const document = reader.xml(path);
  if (!document) {
    return null;
  }
  const images = readDrawingImages(reader, document, path);
  const rows: SheetRow[] = [];
  let previousRow = 0;
  for (const row of elements(document, "row")) {
    const number = Number(row.getAttribute("r")) || previousRow + 1;
    previousRow = number;
    const cells: string[] = [];
    const values: string[] = [];
    for (const cell of elements(row, "c")) {
      const formula = first(cell, "f")?.textContent ?? "";
      const value = cellText(cell, shared.strings).trim();
      const wpsImage = WPS_IMAGE.exec(formula || value)?.groups?.id;
      const cellImage = wpsImage
        ? shared.wpsImages.get(wpsImage)
        : shared.richImages.get(cell.getAttribute("vm") ?? "");
      const image = reader.image(cellImage);
      if (image) {
        images.push({ ...image, lastRow: number, row: number });
      }
      if (value && !wpsImage) {
        const column = COLUMN.exec(cell.getAttribute("r") ?? "")?.[0];
        cells.push(column ? `${column} : ${value}` : value);
        values.push(value);
      }
    }
    if (cells.length > 0) {
      rows.push({ cells, number, values });
    }
  }
  return { images: images.toSorted((a, b) => a.row - b.row), name, rows };
};

/** Feuilles visibles et non vides d'un classeur. */
export const readWorkbook = async (data: ArrayBuffer): Promise<WorkbookSheet[]> => {
  const reader = createReader(await extract(data));
  const workbookPath = "xl/workbook.xml";
  const workbook = reader.xml(workbookPath);
  if (!workbook) {
    throw new Error("Ce classeur Excel est illisible");
  }
  const strings = reader.xml("xl/sharedStrings.xml");
  const shared: SharedParts = {
    richImages: readRichImages(reader),
    strings: strings ? elements(strings, "si").map(stringText) : [],
    wpsImages: readWpsImages(reader),
  };
  const relations = reader.relations(workbookPath);
  return elements(workbook, "sheet").flatMap((item) => {
    const path = relations.get(relationId(item) ?? "");
    if (!path || (item.getAttribute("state") ?? "visible") !== "visible") {
      return [];
    }
    const sheet = readSheet(reader, item.getAttribute("name") ?? "Feuille", path, shared);
    return sheet && (sheet.rows.length > 0 || sheet.images.length > 0) ? [sheet] : [];
  });
};
