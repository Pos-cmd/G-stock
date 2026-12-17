import type { Context as ApiContext } from "@G-stock/api/context";

import { ENV } from "./env.server";
import { db } from "./services";
import { auth } from "./services";

export type CreateContextOptions = {
  headers: Headers;
};

export async function createContext({ headers }: CreateContextOptions): Promise<ApiContext> {
  const session = await auth.api.getSession({ headers });
  return {
    db,
    secret: ENV.BETTER_AUTH_SECRET,
    session,
  };
}

export type Context = Awaited<ReturnType<typeof createContext>>;
