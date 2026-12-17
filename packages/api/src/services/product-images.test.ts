import type { Database } from "@G-stock/db";
import { productImages } from "@G-stock/db/schema/catalog";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { useTestDatabase } from "../testing/database";
import {
  addMissingProductImages,
  getProductImage,
  removeProductImage,
  setProductImage,
} from "./product-images";
import { ensureProducts, getProduct, listProducts, removeProduct } from "./products";

let db: Database;
const getDb = useTestDatabase();
beforeEach(() => {
  db = getDb();
});

const jpeg = (marker: number) =>
  new File([new Uint8Array([0xff, 0xd8, 0xff, marker])], "photo.jpg", { type: "image/jpeg" });

const createProducts = async (...names: string[]) => {
  const { ids } = await ensureProducts(
    db,
    names.map((name) => ({
      name,
      piecesPerUnit: null,
      reference: null,
      referencePriceRmb: null,
      unit: "carton",
    })),
  );
  return ids as [string, ...string[]];
};

describe("photo d'un produit", () => {
  it("se pose, se remplace et se retire ; la liste dit seulement qu'elle existe", async () => {
    const [id] = await createProducts("Robinet");
    expect((await getProduct(db, id)).imageVersion).toBeNull();

    await setProductImage(db, { id, photo: jpeg(1) });
    await setProductImage(db, { id, photo: jpeg(2) });
    const image = await getProductImage(db, id);
    expect(image?.mimeType).toBe("image/jpeg");
    expect(image?.data.at(3)).toBe(2);
    const [listed] = await listProducts(db, { includeArchived: false });
    expect(listed?.imageVersion).toBeGreaterThan(0);

    await removeProductImage(db, id);
    expect(await getProductImage(db, id)).toBeNull();
  });

  it("refuse un fichier qui n'est pas une image", async () => {
    const [id] = await createProducts("Robinet");
    const fake = new File(["<script>"], "photo.jpg", { type: "image/jpeg" });
    await expect(setProductImage(db, { id, photo: fake })).rejects.toThrow("Photo refusée");
  });

  it("n'ajoute à l'import que les photos manquantes", async () => {
    const [first, second = ""] = await createProducts("Robinet", "Vanne");
    await setProductImage(db, { id: first, photo: jpeg(1) });
    const { added } = await addMissingProductImages(db, [
      { id: first, photo: jpeg(9) },
      { id: second, photo: jpeg(2) },
      { id: second, photo: jpeg(3) },
    ]);
    expect(added).toBe(1);
    expect((await getProductImage(db, first))?.data.at(3)).toBe(1);
    expect((await getProductImage(db, second))?.data.at(3)).toBe(2);
  });

  it("disparaît avec le produit", async () => {
    const [id] = await createProducts("Robinet");
    await setProductImage(db, { id, photo: jpeg(1) });
    await removeProduct(db, id);
    expect(await db.select().from(productImages)).toEqual([]);
  });
});
