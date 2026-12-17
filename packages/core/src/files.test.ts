import { describe, expect, it } from "vite-plus/test";

import { XLSX_MIME_TYPE, detectMimeType, displayFileName, formatFileSize } from "./files";

const bytes = (...values: number[]) => new Uint8Array(values);

describe("fichiers joints", () => {
  it("reconnaît le type par le contenu, pas par le nom", () => {
    expect(detectMimeType("photo.txt", bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(detectMimeType("devis.pdf", bytes(0x25, 0x50, 0x44, 0x46, 0x2d))).toBe(
      "application/pdf",
    );
    expect(detectMimeType("devis.pdf", bytes(0x4d, 0x5a, 0x90))).toBeNull();
  });

  it("n'accepte un ZIP que pour un classeur Excel", () => {
    const zip = bytes(0x50, 0x4b, 0x03, 0x04);
    expect(detectMimeType("devis.xlsx", zip)).toBe(XLSX_MIME_TYPE);
    expect(detectMimeType("archive.zip", zip)).toBeNull();
  });

  it("retire le dossier du nom affiché", () => {
    expect(displayFileName(String.raw`C:\Users\x\devis 12.pdf`)).toBe("devis 12.pdf");
    expect(displayFileName("../../secret.pdf")).toBe("secret.pdf");
    expect(displayFileName("")).toBe("fichier");
  });

  it("affiche une taille lisible", () => {
    expect(formatFileSize(820)).toBe("820 o");
    expect(formatFileSize(3.2 * 1024 * 1024)).toBe("3,2 Mo");
  });
});
