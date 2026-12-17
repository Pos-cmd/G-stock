/** Une vignette nette sur l'écran, en quelques dizaines de Ko. */
const PHOTO_MAX_SIDE = 720;
const PHOTO_QUALITY = 0.85;

/** Adresse de la photo d'un produit ; `null` s'il n'en a pas. */
export const productPhotoUrl = (
  productId: string | null | undefined,
  version: number | null | undefined,
): string | null => (productId && version ? `/api/produits/${productId}/photo?v=${version}` : null);

export interface PhotoArea {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Découpe une zone d'une image et la réduit à la taille d'une photo de produit. */
export const cropPhoto = (source: CanvasImageSource, area: PhotoArea): Promise<File> => {
  const scale = Math.min(PHOTO_MAX_SIDE / Math.max(area.width, area.height), 1);
  const canvas = window.document.createElement("canvas");
  canvas.width = Math.max(Math.round(area.width * scale), 1);
  canvas.height = Math.max(Math.round(area.height * scale), 1);
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Ce navigateur ne peut pas préparer les images");
  }
  // Fond blanc : une image transparente deviendrait noire en JPEG.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(
    source,
    area.left,
    area.top,
    area.width,
    area.height,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  // oxlint-disable-next-line promise/avoid-new -- toBlob n'a qu'une interface à rappel
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(new File([blob], "photo.jpg", { type: "image/jpeg" }));
        } else {
          reject(new Error("Photo impossible à préparer"));
        }
      },
      "image/jpeg",
      PHOTO_QUALITY,
    );
  });
};

/** Photo choisie par l'utilisateur, redressée et réduite avant l'envoi. */
export const toProductPhoto = async (file: Blob): Promise<File> => {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch (error) {
    throw new Error("Cette image est illisible : essayez un PNG ou un JPG", { cause: error });
  }
  try {
    return await cropPhoto(bitmap, {
      height: bitmap.height,
      left: 0,
      top: 0,
      width: bitmap.width,
    });
  } finally {
    bitmap.close();
  }
};
