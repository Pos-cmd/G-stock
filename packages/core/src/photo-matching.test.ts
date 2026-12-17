import { describe, expect, it } from "vite-plus/test";

import { matchPhotos } from "./photo-matching";
import type { PhotoPage } from "./photo-matching";

const target = (code: string, printedName = "") => ({ code, printedName });

describe("matchPhotos", () => {
  // Extrait d'un vrai bon de livraison : deux tailles partagent la photo d'une cellule fusionnée.
  const page: PhotoPage<string> = {
    photos: [
      { bottom: 100, file: "flotteur", top: 60 },
      { bottom: 170, file: "vanne", top: 135 },
      { bottom: 230, file: "robinet", top: 190 },
      { bottom: 300, file: "pommeau", top: 260 },
    ],
    texts: [
      { text: "61246-BOX", y: 98 },
      { text: "20", y: 80 },
      { text: "6927--1/2", y: 138 },
      { text: "6927--3/4", y: 166 },
      { text: "6928--3/4-", y: 205 },
      { text: "250", y: 219 },
      { text: "63517(白）", y: 280 },
      { text: "63513", y: 400 },
    ],
  };

  it("prend la photo à la hauteur du code, partagée par une cellule fusionnée", () => {
    expect(
      matchPhotos([target("61246-BOX"), target("6927--1/2"), target("6927--3/4")], [page]),
    ).toEqual(["flotteur", "vanne", "vanne"]);
  });

  it("retrouve un code coupé sur deux lignes ou en caractères pleine chasse", () => {
    expect(matchPhotos([target("6928--3/4-250"), target("63517(白)")], [page])).toEqual([
      "robinet",
      "pommeau",
    ]);
  });

  it("ne donne pas la photo d'un article éloigné, ni d'un code absent", () => {
    expect(matchPhotos([target("63513"), target("ZZ-99")], [page])).toEqual([null, null]);
  });

  it("ne confond pas un code et le début d'un autre", () => {
    const codes: PhotoPage<string> = {
      photos: [
        { bottom: 40, file: "coffret", top: 0 },
        { bottom: 90, file: "barre", top: 50 },
      ],
      texts: [
        { text: "63311-1252", y: 20 },
        { text: "63311", y: 70 },
      ],
    };
    expect(matchPhotos([target("63311-1252"), target("63311")], [codes])).toEqual([
      "coffret",
      "barre",
    ]);
  });

  it("cherche le nom imprimé sans code, et le numéro de ligne d'un classeur", () => {
    const sheet: PhotoPage<string> = {
      photos: [
        { bottom: 2, file: "a", top: 2 },
        { bottom: 3, file: "b", top: 3 },
      ],
      texts: [
        { text: "塑料水桶", y: 2 },
        { text: "单冷水龙头", y: 3 },
        { text: "无图", y: 4 },
      ],
    };
    expect(
      matchPhotos([target("", "单冷水龙头"), target("", "塑料水桶"), target("", "无图")], [sheet]),
    ).toEqual(["b", "a", null]);
  });
});
