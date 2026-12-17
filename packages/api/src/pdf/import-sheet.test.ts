import { describe, expect, it } from "vite-plus/test";

import { countOf, printable, quantitiesOf } from "./import-sheet";

describe("printable", () => {
  it("retire ce que la police du PDF ne sait pas écrire", () => {
    expect(printable("SC-009黑")).toBe("SC-009");
    expect(printable("8356-黑")).toBe("8356");
    expect(printable("63517（白）")).toBe("63517");
    expect(printable("Transport port → magasin")).toBe("Transport port - magasin");
  });

  it("laisse un texte français intact", () => {
    expect(printable("Soupape de chasse d'eau à câble")).toBe("Soupape de chasse d'eau à câble");
    expect(printable(null)).toBe("");
  });
});

describe("countOf", () => {
  it("accorde les unités entières, pas les abrégées", () => {
    expect(countOf(1, "carton")).toBe("1\u00A0carton");
    expect(countOf(2, "carton")).toBe("2\u00A0cartons");
    expect(countOf(3, "rouleau")).toBe("3\u00A0rouleaux");
    expect(countOf(12, "kg")).toBe("12\u00A0kg");
  });

  it("additionne les quantités par unité, sans mélanger plus de deux unités", () => {
    const lines = [
      { qty: 2, unit: "carton" },
      { qty: 3, unit: "carton" },
      { qty: 1, unit: "rouleau" },
    ];
    expect(quantitiesOf(lines)).toBe("5\u00A0cartons · 1\u00A0rouleau");
    expect(quantitiesOf([...lines, { qty: 1, unit: "kg" }])).toBeNull();
  });
});
