import { z } from "zod";

import { protectedProcedure } from "../index";
import { attachmentOwnerSchema, attachmentUploadSchema } from "../schemas/attachments";
import { idSchema } from "../schemas/common";
import {
  addAttachment,
  deleteFiles,
  listAttachments,
  removeAttachment,
} from "../services/attachments";

export const attachmentsRouter = {
  add: protectedProcedure
    .input(attachmentUploadSchema)
    .handler(({ context, input }) => addAttachment(context.db, input, context.session.user.id)),

  list: protectedProcedure
    .input(attachmentOwnerSchema)
    .handler(({ context, input }) => listAttachments(context.db, input)),

  remove: protectedProcedure
    .input(z.object({ id: idSchema, owner: attachmentOwnerSchema }))
    .handler(async ({ context, input }) => {
      await deleteFiles(await context.db.transaction((tx) => removeAttachment(tx, input)));
      return { id: input.id };
    }),
};
