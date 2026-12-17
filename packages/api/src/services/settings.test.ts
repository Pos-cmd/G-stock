import { describe, expect, it } from "vite-plus/test";

import { useTestDatabase } from "../testing/database";
import { getSettings, updateSettings } from "./settings";

const getDb = useTestDatabase();

describe("updateSettings", () => {
  it("passe par le dollar tant que rien n'est choisi", async () => {
    const settings = await getSettings(getDb());
    expect(settings.rmbConversion).toBe("usd");
    expect(settings.fcfaPerRmb).toBeGreaterThan(0);
  });

  it("garde le choix de la conversion directe et son taux", async () => {
    const db = getDb();
    const current = await getSettings(db);
    await updateSettings(db, { ...current, fcfaPerRmb: 84.5, rmbConversion: "direct" });
    const saved = await getSettings(db);
    expect(saved).toEqual({ ...current, fcfaPerRmb: 84.5, rmbConversion: "direct" });
  });
});
