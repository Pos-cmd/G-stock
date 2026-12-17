import { describe, expect, it } from "vite-plus/test";

import {
  distinctProductName,
  importedLineAmount,
  importedLineIssues,
  toImportedDocument,
  withCatalogProduct,
  withoutCatalogProduct,
} from "./document-import";
import type { CatalogProduct, ReadDocument, ReadLine } from "./document-import";

const line = (values: Partial<ReadLine> = {}): ReadLine => ({
  catalogName: "",
  category: "",
  code: "",
  comment: "",
  lineTotal: null,
  name: "Robinet chromé",
  nameSource: "translated",
  photoBox: null,
  piecesPerUnit: null,
  pricingBasis: "unit",
  printedName: "",
  qty: 10,
  source: null,
  unit: "carton",
  unitPrice: 5,
  unsure: false,
  weightKg: null,
  ...values,
});

const read = (
  lines: readonly ReadLine[],
  catalog: readonly CatalogProduct[] = [],
  values: Partial<ReadDocument> = {},
) =>
  toImportedDocument(
    {
      currency: "rmb",
      documentNumber: "",
      fees: [],
      goodsTotal: null,
      lines,
      remarks: [],
      supplierName: "",
      totalCbm: null,
      totalWeightKg: null,
      ...values,
    },
    catalog,
  );

describe("catégorie proposée", () => {
  const product = { category: "Robinetterie", id: "p1", reference: "R1", unit: "carton" };

  it("reprend l'écriture du catalogue, et une seule pour les nouvelles", () => {
    const { lines } = read(
      [
        line({ category: "robinetterie ", name: "A" }),
        line({ category: "douche", name: "B" }),
        line({ category: "Douche", name: "C" }),
        line({ name: "D" }),
      ],
      [{ ...product, name: "Robinet laiton" }],
    );
    expect(lines.map(({ category }) => category)).toEqual([
      "Robinetterie",
      "Douche",
      "Douche",
      null,
    ]);
  });

  it("garde celle du produit reconnu, et n'en propose une que s'il n'en a pas", () => {
    const { lines } = read(
      [line({ category: "Douche", code: "R1" }), line({ category: "Douche", code: "R2" })],
      [
        { ...product, name: "Robinet laiton" },
        { ...product, category: null, id: "p2", name: "Pommeau", reference: "R2" },
      ],
    );
    expect(lines.map(({ category, productId }) => [productId, category])).toEqual([
      ["p1", "Robinetterie"],
      ["p2", "Douche"],
    ]);
  });
});

describe("lecture d'une ligne", () => {
  it("corrige la base du prix quand le total imprimé la contredit", () => {
    // 20 cartons × 24 pièces × 1,5 RMB = 720 : le prix lu est celui d'une pièce.
    const { lines } = read([line({ lineTotal: 720, piecesPerUnit: 24, qty: 20, unitPrice: 1.5 })]);
    expect(lines[0]?.pricingBasis).toBe("piece");
    expect(lines[0] && importedLineIssues(lines[0])).toEqual([]);
  });

  it("garde la base lue et signale l'écart quand aucun calcul ne retombe juste", () => {
    const { lines } = read([line({ lineTotal: 999, qty: 20, unitPrice: 1.5 })]);
    expect(lines[0]?.pricingBasis).toBe("unit");
    expect(lines[0] && importedLineIssues(lines[0])).toEqual(["total_mismatch"]);
  });

  it("accepte les arrondis du fournisseur", () => {
    const { lines } = read([line({ lineTotal: 33.3, qty: 3, unitPrice: 11.11 })]);
    expect(lines[0] && importedLineIssues(lines[0])).toEqual([]);
  });

  it("écarte les valeurs impossibles et les signale à compléter", () => {
    const { lines } = read([line({ qty: -3, unitPrice: Number.NaN })]);
    expect(lines[0]).toMatchObject({ qty: null, unitPrice: null });
    expect(lines[0] && importedLineIssues(lines[0])).toEqual(["qty_missing", "price_missing"]);
  });

  it("convertit le poids en tonnes pour un prix à la tonne", () => {
    const { lines } = read([
      line({ lineTotal: 11_000, pricingBasis: "weight", unitPrice: 4400, weightKg: 2500 }),
    ]);
    expect(lines[0]?.weightTons).toBe(2.5);
    expect(lines[0] && importedLineAmount(lines[0])).toBe(11_000);
  });

  it("prend le code comme nom quand rien d'autre n'est lisible", () => {
    const { lines } = read([line({ code: "K-102", name: " ", nameSource: "photo", source: 2 })]);
    expect(lines[0]).toMatchObject({
      name: "K-102",
      nameSource: "code",
      sourceIndex: 1,
      supplierCode: "K-102",
    });
  });
});

describe("rapprochement avec le catalogue", () => {
  const catalog: CatalogProduct[] = [
    { id: "p1", name: "Robinet de puisage laiton", reference: "k 102", unit: "pièce" },
    { id: "p2", name: "Seau 10 L", reference: null, unit: "carton" },
    { id: "p3", name: "Cuvette bleue", reference: "X1", unit: "pièce" },
    { id: "p4", name: "Cuvette rouge", reference: "X1", unit: "pièce" },
  ];

  it("retrouve un produit par son code, même écrit autrement", () => {
    const { lines } = read([line({ code: "K102" })], catalog);
    expect(lines[0]).toMatchObject({
      name: "Robinet de puisage laiton",
      productId: "p1",
      unit: "pièce",
    });
  });

  it("ne choisit pas entre deux produits qui portent le même code", () => {
    const { lines } = read([line({ code: "X1" })], catalog);
    expect(lines[0]?.productId).toBeNull();
  });

  it("retrouve un produit par le nom reconnu, seulement s'il existe", () => {
    const { lines } = read(
      [line({ catalogName: "seau 10 l" }), line({ catalogName: "Produit inventé" })],
      catalog,
    );
    expect(lines.map((item) => item.productId)).toEqual(["p2", null]);
  });
});

describe("produit déjà au catalogue", () => {
  const tap: CatalogProduct = { id: "p1", name: "Robinet 1/2", reference: "6927", unit: "pièce" };
  const roll: CatalogProduct = { id: "p2", name: "Robinet 3/4", reference: "6928", unit: "lot" };
  const boxes = { lineTotal: 2700, piecesPerUnit: 100, qty: 2, unitPrice: 13.5 };

  it("compte en pièces un produit géré à la pièce, sans changer le montant", () => {
    const { lines } = read([line({ ...boxes, code: "6927" })], [tap]);
    expect(lines[0]).toMatchObject({ name: "Robinet 1/2", qty: 200, unit: "pièce" });
    expect(lines[0] && importedLineAmount(lines[0])).toBe(2700);
    expect(lines[0] && importedLineIssues(lines[0])).toEqual([]);
  });

  it("reprend la quantité du document quand le produit est écarté", () => {
    const { lines } = read([line({ ...boxes, code: "6927" })], [tap]);
    const [linked] = lines;
    const released = linked && withoutCatalogProduct(linked, "Robinet 1/2 6927");
    expect(released).toMatchObject({
      name: "Robinet 1/2 6927",
      pricingBasis: "piece",
      productId: null,
      qty: 2,
      unit: "carton",
    });
    expect(released && withCatalogProduct(released, tap)).toMatchObject({
      productId: "p1",
      qty: 200,
    });
  });

  it("signale une unité qu'on ne sait pas convertir", () => {
    const { lines } = read([line({ ...boxes, code: "6928" })], [roll]);
    expect(lines[0] && importedLineIssues(lines[0])).toEqual(["unit_mismatch"]);
  });

  it("n'écoute pas l'IA quand elle confond deux codes différents", () => {
    const { lines } = read(
      [
        line({ catalogName: "Robinet 1/2", code: "A" }),
        line({ catalogName: "Robinet 1/2", code: "B" }),
      ],
      [{ ...tap, reference: null }],
    );
    expect(lines.map((item) => item.productId)).toEqual([null, null]);
  });

  it("trouve un nom libre, avec le code puis un numéro", () => {
    expect(distinctProductName("Robinet", "K1", new Set())).toBe("Robinet");
    expect(distinctProductName("Robinet", "K1", new Set(["robinet"]))).toBe("Robinet K1");
    expect(distinctProductName("Robinet", "K1", new Set(["robinet", "robinet k1"]))).toBe(
      "Robinet 2",
    );
  });
});

describe("photo située par l'IA", () => {
  it("garde un cadre plausible et écarte les autres", () => {
    const box = { bottom: 300, left: -20, right: 400, top: 100 };
    const { lines } = read([line({ photoBox: box }), line({ photoBox: { ...box, bottom: 90 } })]);
    expect(lines.map((item) => item.photoBox)).toEqual([{ ...box, left: 0 }, null]);
  });
});

describe("noms proposés", () => {
  it("distingue par leur code deux articles au même nom", () => {
    const { lines } = read([line({ code: "A1" }), line({ code: "A2" })]);
    expect(lines.map((item) => item.name)).toEqual(["Robinet chromé A1", "Robinet chromé A2"]);
  });

  it("numérote deux articles au même nom et sans code", () => {
    const { lines } = read([line(), line()]);
    expect(lines.map((item) => item.name)).toEqual(["Robinet chromé 1", "Robinet chromé 2"]);
  });
});

describe("en-tête et frais", () => {
  it("donne aux frais la devise du document quand elle n'est pas écrite", () => {
    const document = read([line()], [], {
      currency: "usd",
      fees: [
        { amount: 120, currency: "unknown", label: "Emballage" },
        { amount: 0, currency: "usd", label: "Transport" },
      ],
      totalCbm: 12.4,
    });
    expect(document.fees).toEqual([{ amount: 120, currency: "usd", label: "Emballage" }]);
    expect(document.freightCbm).toBe(12.4);
  });

  it("laisse la devise à choisir quand elle est illisible", () => {
    expect(read([line()], [], { currency: "unknown" }).currency).toBeNull();
  });
});
