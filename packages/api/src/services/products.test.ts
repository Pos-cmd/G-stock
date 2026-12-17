import type { Database } from "@G-stock/db";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { useTestDatabase } from "../testing/database";
import {
  createProduct,
  ensureProducts,
  fillMissingCategories,
  listProducts,
  setProductArchived,
} from "./products";

let db: Database;
const getDb = useTestDatabase();
beforeEach(() => {
  db = getDb();
});

const item = (name: string, category: string | null = null) => ({
  category,
  name,
  piecesPerUnit: 24,
  reference: "K-102",
  referencePriceRmb: 36,
  unit: "carton",
});

describe("produits d'un document importé", () => {
  it("crée avec la catégorie proposée, et ne remplace jamais celle d'un produit", async () => {
    const { ids } = await ensureProducts(db, [item("Robinet", "Robinetterie"), item("Seau")]);
    const [robinet = "", seau = ""] = ids;
    const { filled } = await fillMissingCategories(db, [
      { category: "Douche", id: robinet },
      { category: "Ménage", id: seau },
    ]);
    expect(filled).toBe(1);
    const products = await listProducts(db, { includeArchived: false });
    expect(products.map(({ category, name }) => [name, category])).toEqual([
      ["Robinet", "Robinetterie"],
      ["Seau", "Ménage"],
    ]);
  });

  it("crée les inconnus, reprend les connus et garde l'ordre", async () => {
    const known = await createProduct(db, {
      alertThreshold: 5,
      category: null,
      name: "Seau 10 L",
      notes: null,
      reference: null,
      referencePriceRmb: null,
      suggestedSalePriceFcfa: null,
      unit: "pièce",
    });
    await setProductArchived(db, known.id, true);

    const { created, ids } = await ensureProducts(db, [
      item("Robinet chromé"),
      item("SEAU 10 L"),
      item("robinet chromé"),
    ]);
    expect(created).toBe(1);
    expect(ids[1]).toBe(known.id);
    expect(ids[2]).toBe(ids[0]);

    // Le produit archivé revient au catalogue, avec ses propres réglages.
    const products = await listProducts(db, { includeArchived: false });
    expect(products.map(({ name, unit }) => ({ name, unit }))).toEqual([
      { name: "Robinet chromé", unit: "carton" },
      { name: "Seau 10 L", unit: "pièce" },
    ]);
  });
});
