import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Database } from "@G-stock/db";
import { settings } from "@G-stock/db/schema/settings";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import type { SimulationSaveInput } from "../schemas/simulations";
import { useTestDatabase } from "../testing/database";
import {
  addAttachment,
  deleteFiles,
  getAttachmentFile,
  listAttachments,
  removeAttachment,
} from "./attachments";
import { removePurchaseOrder } from "./purchases";
import {
  convertSimulationToOrder,
  createSimulation,
  duplicateSimulation,
  removeSimulation,
} from "./simulations";

let db: Database;
let folder = "";
const getDb = useTestDatabase();
beforeEach(async () => {
  db = getDb();
  folder = mkdtempSync(path.join(tmpdir(), "gstock-fichiers-"));
  await db.insert(settings).values({ key: "documents_folder", value: folder });
});
afterEach(() => {
  rmSync(folder, { force: true, recursive: true });
});

const simulationInput: SimulationSaveInput = {
  data: {
    currency: "rmb",
    fees: [],
    freightAllocation: "equal",
    freightCbm: 0,
    freightRatePerCbmFcfa: 0,
    lines: [
      {
        label: "Robinet chromé",
        pricing: { mode: "markup", value: 30 },
        pricingBasis: "unit",
        qty: 10,
        trips: 1,
        unit: "carton",
        unitPrice: 50,
      },
    ],
    rates: { fcfaPerUsd: 598, rmbPerUsd: 7.2 },
  },
  name: "Yiwu",
  notes: null,
};
const PDF_BYTES = new TextEncoder().encode("%PDF-1.7 devis");
const devis = () => new File([PDF_BYTES], "Devis été 12.PDF", { type: "application/pdf" });
const simulationOwner = (id: string) => ({ id, type: "simulation" as const });
const orderOwner = (id: string) => ({ id, type: "purchase_order" as const });

describe("fichiers joints", () => {
  it("range le fichier dans le dossier des documents et le retrouve", async () => {
    const simulation = await createSimulation(db, simulationInput);
    const owner = simulationOwner(simulation.id);
    const added = await addAttachment(db, { file: devis(), owner });
    expect(added).toMatchObject({ fileName: "Devis été 12.PDF", mimeType: "application/pdf" });
    expect(path.relative(folder, added.filePath)).toMatch(
      /^Simulations.Fichiers joints.Devis-ete-12-/u,
    );
    expect(await listAttachments(db, owner)).toMatchObject([{ exists: true, id: added.id }]);
    expect((await getAttachmentFile(db, added.id)).filePath).toBe(added.filePath);
  });

  it("refuse un fichier d'un autre type, quel que soit son nom", async () => {
    const simulation = await createSimulation(db, simulationInput);
    await expect(
      addAttachment(db, {
        file: new File(["MZ programme"], "devis.pdf"),
        owner: simulationOwner(simulation.id),
      }),
    ).rejects.toThrow("Type de fichier refusé");
  });

  it("suit la commande née de la simulation, et lui reste après la suppression", async () => {
    const simulation = await createSimulation(db, simulationInput);
    const added = await addAttachment(db, {
      file: devis(),
      owner: simulationOwner(simulation.id),
    });
    const { orderId } = await convertSimulationToOrder(db, simulation.id);
    expect(await listAttachments(db, orderOwner(orderId))).toHaveLength(1);

    const removed = await removeSimulation(db, simulation.id);
    expect(removed.orphanFiles).toEqual([]);
    expect(await listAttachments(db, orderOwner(orderId))).toHaveLength(1);

    // Plus de simulation : supprimer la commande libère le fichier.
    expect((await removePurchaseOrder(db, orderId)).orphanFiles).toEqual([added.filePath]);
  });

  it("partage le fichier avec une copie, et ne l'efface qu'avec la dernière", async () => {
    const simulation = await createSimulation(db, simulationInput);
    const owner = simulationOwner(simulation.id);
    const added = await addAttachment(db, { file: devis(), owner });
    const copy = await duplicateSimulation(db, simulation.id);
    const copyOwner = simulationOwner(copy.id);
    const [copied] = await listAttachments(db, copyOwner);

    expect(await removeAttachment(db, { id: added.id, owner })).toEqual([]);
    const orphans = await removeAttachment(db, { id: copied?.id ?? "", owner: copyOwner });
    expect(orphans).toEqual([added.filePath]);
    await deleteFiles(orphans);
    expect(existsSync(added.filePath)).toBe(false);
  });
});
