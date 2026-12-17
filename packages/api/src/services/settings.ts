import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import { DEFAULT_EXCHANGE_RATES } from "@G-stock/core/currency";
import { RMB_CONVERSIONS } from "@G-stock/core/enums";
import type { RmbConversion } from "@G-stock/core/enums";
import type { Executor } from "@G-stock/db";
import { settings } from "@G-stock/db/schema/settings";
import { sql } from "drizzle-orm";

import type { AppSettings } from "../schemas/settings";

type NumericSetting = {
  [K in keyof AppSettings]: AppSettings[K] extends number ? K : never;
}[keyof AppSettings];
type TextSetting = Exclude<keyof AppSettings, NumericSetting | "rmbConversion">;

const NUMERIC_KEYS = {
  backupKeep: "backup_keep",
  fcfaPerRmb: "fcfa_per_rmb",
  fcfaPerUsd: "fcfa_per_usd",
  receivableAlertDays: "receivable_alert_days",
  receivableCriticalDays: "receivable_critical_days",
  receivableWarningDays: "receivable_warning_days",
  rmbPerUsd: "rmb_per_usd",
} as const satisfies Record<NumericSetting, string>;

const TEXT_KEYS = {
  backupFolder: "backup_folder",
  companyAddress: "company_address",
  companyName: "company_name",
  companyPhone: "company_phone",
  documentsFolder: "documents_folder",
  phoneCountryCode: "phone_country_code",
} as const satisfies Record<TextSetting, string>;

const RMB_CONVERSION_KEY = "rmb_conversion";

const isRmbConversion = (value: string | undefined): value is RmbConversion =>
  (RMB_CONVERSIONS as readonly (string | undefined)[]).includes(value);

/** Nombre de sauvegardes conservées par défaut : un mois de sauvegardes quotidiennes. */
const DEFAULT_BACKUP_KEEP = 30;

/** Dossier par défaut des PDF : Documents/G-stock de l'utilisateur. */
export const defaultDocumentsFolder = (): string => path.join(homedir(), "Documents", "G-stock");

/** Dossiers créés par Google Drive pour ordinateur (lecteur G: ou dossier de l'utilisateur). */
const driveCandidates = (): string[] => [
  "G:\\Mon Drive",
  "G:\\My Drive",
  path.join(homedir(), "Google Drive"),
  path.join(homedir(), "Mon Drive"),
  path.join(homedir(), "My Drive"),
];

/** Dossier G-stock dans Google Drive, si Google Drive pour ordinateur est installé. */
export const detectDriveFolder = (): string | null => {
  const drive = driveCandidates().find((candidate) => existsSync(candidate));
  return drive ? path.join(drive, "G-stock", "Sauvegardes") : null;
};

/** Google Drive s'il est présent, sinon Documents/G-stock/Sauvegardes. */
export const defaultBackupFolder = (): string =>
  detectDriveFolder() ?? path.join(defaultDocumentsFolder(), "Sauvegardes");

const defaultSettings = (): AppSettings => ({
  backupFolder: defaultBackupFolder(),
  backupKeep: DEFAULT_BACKUP_KEEP,
  companyAddress: "",
  companyName: "",
  companyPhone: "",
  documentsFolder: defaultDocumentsFolder(),
  // 598 ÷ 7,2 ≈ 83,06 : le taux direct part de l'équivalent des taux par défaut.
  fcfaPerRmb: 83.06,
  fcfaPerUsd: DEFAULT_EXCHANGE_RATES.fcfaPerUsd,
  phoneCountryCode: "",
  receivableAlertDays: 60,
  receivableCriticalDays: 90,
  receivableWarningDays: 30,
  rmbConversion: "usd",
  rmbPerUsd: DEFAULT_EXCHANGE_RATES.rmbPerUsd,
});

const numericNames = Object.keys(NUMERIC_KEYS) as NumericSetting[];
const textNames = Object.keys(TEXT_KEYS) as TextSetting[];

export const getSettings = async (executor: Executor): Promise<AppSettings> => {
  const rows = await executor.select().from(settings);
  const values = new Map(rows.map((row) => [row.key, row.value]));
  const result = defaultSettings();
  for (const name of numericNames) {
    const parsed = Number(values.get(NUMERIC_KEYS[name]));
    if (Number.isFinite(parsed) && parsed > 0) {
      result[name] = parsed;
    }
  }
  for (const name of textNames) {
    const value = values.get(TEXT_KEYS[name]);
    if (value) {
      result[name] = value;
    }
  }
  const conversion = values.get(RMB_CONVERSION_KEY);
  if (isRmbConversion(conversion)) {
    result.rmbConversion = conversion;
  }
  return result;
};

export const updateSettings = async (
  executor: Executor,
  input: AppSettings,
): Promise<AppSettings> => {
  await executor
    .insert(settings)
    .values([
      ...numericNames.map((name) => ({
        key: NUMERIC_KEYS[name],
        value: String(input[name]),
      })),
      ...textNames.map((name) => ({
        key: TEXT_KEYS[name],
        value: input[name],
      })),
      { key: RMB_CONVERSION_KEY, value: input.rmbConversion },
    ])
    .onConflictDoUpdate({
      set: { updatedAt: new Date(), value: sql`excluded.value` },
      target: settings.key,
    });
  return getSettings(executor);
};
