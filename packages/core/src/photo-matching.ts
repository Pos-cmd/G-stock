/**
 * Rattache les photos d'un document à ses lignes par leur position : la photo d'un article est à
 * la hauteur de son code. Plus sûr que de demander à l'IA où elle se trouve.
 */

/** Texte d'une page et hauteur de son milieu (en points), ou numéro de ligne d'un classeur. */
export interface PageText {
  text: string;
  y: number;
}

/** Photo et place qu'elle occupe, sur le même axe que les textes (de haut en bas). */
export interface PagePhoto<T> {
  top: number;
  bottom: number;
  file: T;
}

export interface PhotoPage<T> {
  /** Dans l'ordre de lecture : un code coupé sur deux lignes donne deux textes voisins. */
  texts: readonly PageText[];
  photos: readonly PagePhoto<T>[];
}

export interface PhotoTarget {
  code: string | null;
  printedName: string | null;
}

const WHITESPACE = /\s+/gu;
/** Un code s'étale rarement sur plus de textes que cela. */
const MAX_JOINED_TEXTS = 4;
const MIN_PARTIAL_LENGTH = 4;
const MIN_PARTIAL_RATIO = 0.6;
/** Une photo plus éloignée que la moitié de sa hauteur appartient à un autre article. */
const MAX_DISTANCE_RATIO = 0.5;

/** Les documents chinois mêlent caractères pleine chasse et ordinaires : « （ » vaut « ( ». */
const normalize = (text: string): string =>
  text.normalize("NFKC").replaceAll(WHITESPACE, "").toUpperCase();

interface Position {
  index: number;
  score: number;
  y: number;
}

const EXACT = 3;
const CONTAINED = 2;
const PARTIAL = 1;

const scoreOf = (joined: string, wanted: string): number => {
  if (joined === wanted) {
    return EXACT;
  }
  if (joined.includes(wanted)) {
    return CONTAINED;
  }
  const isLongEnough =
    joined.length >= MIN_PARTIAL_LENGTH && joined.length >= wanted.length * MIN_PARTIAL_RATIO;
  return isLongEnough && wanted.startsWith(joined) ? PARTIAL : 0;
};

/** Endroits de la page où le texte cherché est écrit, du plus sûr au moins sûr. */
const findPositions = (texts: readonly PageText[], wanted: string): Position[] => {
  const positions: Position[] = [];
  for (const [index, first] of texts.entries()) {
    let joined = "";
    let best: Position | null = null;
    for (const item of texts.slice(index, index + MAX_JOINED_TEXTS)) {
      joined += normalize(item.text);
      const score = scoreOf(joined, wanted);
      // Au-delà du premier texte, seule une égalité compte : sinon tout début de page
      // « contiendrait » le code de la ligne suivante.
      const isUsable = item === first || score === EXACT;
      if (isUsable && score > (best?.score ?? 0)) {
        best = { index, score, y: (first.y + item.y) / 2 };
      }
    }
    if (best) {
      positions.push(best);
    }
  }
  return positions.toSorted((a, b) => b.score - a.score || a.index - b.index);
};

/** Photo à la hauteur `y`, ou assez proche. */
const photoAt = <T>(photos: readonly PagePhoto<T>[], y: number): T | null => {
  const [nearest] = photos
    .map((photo) => ({
      centerDistance: Math.abs((photo.top + photo.bottom) / 2 - y),
      distance: Math.max(photo.top - y, y - photo.bottom, 0),
      photo,
    }))
    .filter(({ distance, photo }) => distance <= (photo.bottom - photo.top) * MAX_DISTANCE_RATIO)
    .toSorted((a, b) => a.distance - b.distance || a.centerDistance - b.centerDistance);
  return nearest?.photo.file ?? null;
};

/**
 * Photo de chaque ligne, dans l'ordre ; `null` si rien n'est sûr. Deux lignes peuvent partager la
 * même photo (cellule fusionnée : un robinet en 1/2 et en 3/4).
 */
export const matchPhotos = <T>(
  targets: readonly PhotoTarget[],
  pages: readonly PhotoPage<T>[],
): (T | null)[] => {
  const used = new Set<string>();
  const illustrated = pages.filter((page) => page.photos.length > 0);
  return targets.map((target) => {
    for (const wanted of [target.code, target.printedName]) {
      const text = normalize(wanted ?? "");
      const positions = text
        ? illustrated.flatMap((page, pageIndex) =>
            findPositions(page.texts, text).map((position) => ({
              ...position,
              key: `${pageIndex}-${position.index}`,
              page,
            })),
          )
        : [];
      const ranked = positions.toSorted((a, b) => b.score - a.score);
      // Un même code écrit deux fois désigne deux lignes : la suivante prend la place libre.
      const found = ranked.find((position) => !used.has(position.key)) ?? ranked[0];
      if (found) {
        used.add(found.key);
        return photoAt(found.page.photos, found.y);
      }
    }
    return null;
  });
};
