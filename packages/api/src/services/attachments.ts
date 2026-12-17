import { access, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { detectMimeType, displayFileName } from "@G-stock/core/files";
import { uuidv7 } from "@G-stock/core/ids";
import type { Executor } from "@G-stock/db";
import { attachments } from "@G-stock/db/schema/attachments";
import { purchaseOrders } from "@G-stock/db/schema/purchasing";
import { simulations } from "@G-stock/db/schema/simulations";
import { ORPCError } from "@orpc/server";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";

import { safeFileName, shortId } from "../file-names";
import type { AttachmentOwner, AttachmentUpload } from "../schemas/attachments";
import { getSettings } from "./settings";

const ownerColumn = (owner: AttachmentOwner) =>
  owner.type === "simulation" ? attachments.simulationId : attachments.purchaseOrderId;

/** Sous-dossier des documents où ranger le fichier ; refuse un objet qui n'existe plus. */
const ownerFolder = async (executor: Executor, owner: AttachmentOwner): Promise<string> => {
  if (owner.type === "simulation") {
    const [simulation] = await executor
      .select({ id: simulations.id })
      .from(simulations)
      .where(eq(simulations.id, owner.id));
    if (!simulation) {
      throw new ORPCError("NOT_FOUND", { message: "Simulation introuvable" });
    }
    return path.join("Simulations", "Fichiers joints");
  }
  const [order] = await executor
    .select({ reference: purchaseOrders.reference })
    .from(purchaseOrders)
    .where(eq(purchaseOrders.id, owner.id));
  if (!order) {
    throw new ORPCError("NOT_FOUND", { message: "Commande introuvable" });
  }
  return path.join("Commandes", order.reference);
};

/**
 * Joint un fichier : type réel vérifié, rangé dans le dossier des documents (Paramètres). Si
 * l'enregistrement échoue, le fichier écrit est effacé.
 */
export const addAttachment = async (
  executor: Executor,
  input: AttachmentUpload,
  userId?: string | null,
) => {
  const bytes = new Uint8Array(await input.file.arrayBuffer());
  const fileName = displayFileName(input.file.name);
  const mimeType = detectMimeType(fileName, bytes);
  if (!mimeType) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Type de fichier refusé : PDF, image (PNG, JPG, GIF, WebP) ou Excel (.xlsx) seulement",
    });
  }
  const folder = await ownerFolder(executor, input.owner);
  const { documentsFolder } = await getSettings(executor);
  const directory = path.join(documentsFolder, folder);
  const id = uuidv7();
  const { ext, name } = path.parse(fileName);
  const filePath = path.join(directory, `${safeFileName(name)}-${shortId(id)}${ext.toLowerCase()}`);
  try {
    await mkdir(directory, { recursive: true });
    await writeFile(filePath, bytes);
  } catch (error) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      cause: error,
      message: `Impossible d'écrire dans le dossier « ${directory} » : vérifiez le dossier des documents dans les Paramètres`,
    });
  }
  try {
    const [created] = await executor
      .insert(attachments)
      .values({
        createdBy: userId ?? null,
        fileName,
        filePath,
        id,
        mimeType,
        purchaseOrderId: input.owner.type === "purchase_order" ? input.owner.id : null,
        simulationId: input.owner.type === "simulation" ? input.owner.id : null,
        sizeBytes: bytes.byteLength,
      })
      .returning();
    if (!created) {
      throw new Error("L'insertion du fichier joint n'a renvoyé aucune ligne");
    }
    return created;
  } catch (error) {
    await rm(filePath, { force: true });
    throw error;
  }
};

const fileExists = async (filePath: string): Promise<boolean> => {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
};

/** Fichiers joints à une simulation ou à une commande, dans l'ordre d'ajout. */
export const listAttachments = async (executor: Executor, owner: AttachmentOwner) => {
  const rows = await executor
    .select()
    .from(attachments)
    .where(eq(ownerColumn(owner), owner.id))
    .orderBy(asc(attachments.createdAt), asc(attachments.id));
  return Promise.all(rows.map(async (row) => ({ ...row, exists: await fileExists(row.filePath) })));
};

const findAttachment = async (executor: Executor, id: string) => {
  const [attachment] = await executor.select().from(attachments).where(eq(attachments.id, id));
  if (!attachment) {
    throw new ORPCError("NOT_FOUND", { message: "Fichier joint introuvable" });
  }
  return attachment;
};

/** Un fichier joint, pour l'ouvrir ou le télécharger. */
export const getAttachmentFile = async (executor: Executor, id: string) => {
  const attachment = await findAttachment(executor, id);
  if (!(await fileExists(attachment.filePath))) {
    throw new ORPCError("NOT_FOUND", {
      message: `Le fichier a été déplacé ou supprimé : ${attachment.filePath}`,
    });
  }
  return attachment;
};

/** Chemins que plus aucune ligne n'utilise : une copie de simulation partage le même fichier. */
const unusedFiles = async (executor: Executor, filePaths: readonly string[]): Promise<string[]> => {
  if (filePaths.length === 0) {
    return [];
  }
  const used = await executor
    .select({ filePath: attachments.filePath })
    .from(attachments)
    .where(inArray(attachments.filePath, [...filePaths]));
  const usedPaths = new Set(used.map((row) => row.filePath));
  return filePaths.filter((filePath) => !usedPaths.has(filePath));
};

/**
 * Détache un fichier de la simulation ou de la commande où il est affiché. Il reste sur l'autre
 * s'il y en a une. Rend les fichiers à effacer du disque une fois la transaction validée.
 */
export const removeAttachment = async (
  executor: Executor,
  input: { id: string; owner: AttachmentOwner },
): Promise<string[]> => {
  const attachment = await findAttachment(executor, input.id);
  const fromSimulation = input.owner.type === "simulation";
  const keptElsewhere = fromSimulation ? attachment.purchaseOrderId : attachment.simulationId;
  if (keptElsewhere) {
    await executor
      .update(attachments)
      .set(fromSimulation ? { simulationId: null } : { purchaseOrderId: null })
      .where(eq(attachments.id, attachment.id));
    return [];
  }
  await executor.delete(attachments).where(eq(attachments.id, attachment.id));
  return unusedFiles(executor, [attachment.filePath]);
};

/** Efface du disque des fichiers détachés ; un fichier déjà absent ou verrouillé est ignoré. */
export const deleteFiles = async (filePaths: readonly string[]): Promise<void> => {
  await Promise.allSettled(filePaths.map((filePath) => rm(filePath, { force: true })));
};

/** Avant la suppression d'une simulation : ses fichiers ne survivent que sur une commande. */
export const detachFromSimulation = async (
  executor: Executor,
  simulationId: string,
): Promise<string[]> => {
  const removed = await executor
    .delete(attachments)
    .where(and(eq(attachments.simulationId, simulationId), isNull(attachments.purchaseOrderId)))
    .returning({ filePath: attachments.filePath });
  return unusedFiles(
    executor,
    removed.map((row) => row.filePath),
  );
};

/** Avant la suppression d'une commande : ses fichiers ne survivent que sur sa simulation. */
export const detachFromPurchaseOrder = async (
  executor: Executor,
  orderId: string,
): Promise<string[]> => {
  const removed = await executor
    .delete(attachments)
    .where(and(eq(attachments.purchaseOrderId, orderId), isNull(attachments.simulationId)))
    .returning({ filePath: attachments.filePath });
  return unusedFiles(
    executor,
    removed.map((row) => row.filePath),
  );
};

/** Les fichiers d'une simulation suivent la commande qu'elle devient. */
export const linkSimulationAttachments = async (
  executor: Executor,
  simulationId: string,
  purchaseOrderId: string,
): Promise<void> => {
  await executor
    .update(attachments)
    .set({ purchaseOrderId })
    .where(eq(attachments.simulationId, simulationId));
};

/** La copie d'une simulation garde ses fichiers, sans les dupliquer sur le disque. */
export const copySimulationAttachments = async (
  executor: Executor,
  sourceId: string,
  copyId: string,
): Promise<void> => {
  const rows = await executor
    .select()
    .from(attachments)
    .where(eq(attachments.simulationId, sourceId))
    .orderBy(asc(attachments.createdAt), asc(attachments.id));
  if (rows.length === 0) {
    return;
  }
  await executor.insert(attachments).values(
    rows.map(({ id: _id, purchaseOrderId: _order, ...row }) => ({
      ...row,
      simulationId: copyId,
    })),
  );
};
