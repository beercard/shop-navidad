// Carteles físicos de la campaña "Toque Navideño" (QR + NFC), en el orden de la hoja de control.
// Cada esfera lleva uno de los cinco deseos; se repiten en el mismo orden cada cinco carteles.
import type { ShoppingBrandId } from './brand';

export const WISHES = ['Paz', 'Amor', 'Salud', 'Felicidad', 'Éxitos'] as const;
export type Wish = (typeof WISHES)[number];

export const TOQUE_IDS: Record<ShoppingBrandId, readonly string[]> = {
  "centenario": [
    "uaksn",
    "szeuc",
    "htt4j",
    "ze62m",
    "gnxt6",
    "23nah",
    "cv46u",
    "dfdyt",
    "4dd5j",
    "ut9gr"
  ],
  "uniplaza": [
    "jasnb",
    "59mda",
    "k8f2w",
    "mn4m6",
    "gw38d",
    "jh8pe",
    "z6p5q",
    "wvgja",
    "gvjvj",
    "hzsdw"
  ],
  "sarmiento": [
    "zu9ug",
    "4ry7c",
    "kwxyb",
    "xv6mt",
    "h7m2v",
    "9eavp",
    "2pjsn",
    "gbzcc",
    "uerbv",
    "2negx"
  ]
};

/** Número de cartel (1 a 10) según la hoja de control, o null si el código no es un cartel impreso. */
export function toqueNumber(shopping: ShoppingBrandId, publicId: string): number | null {
  const index = TOQUE_IDS[shopping]?.indexOf(publicId.trim().toLowerCase()) ?? -1;
  return index >= 0 ? index + 1 : null;
}

/** Deseo de la esfera. Los códigos que no son carteles impresos reciben uno estable según su texto. */
export function wishForCard(shopping: ShoppingBrandId, publicId: string): Wish {
  const number = toqueNumber(shopping, publicId);
  if (number) return WISHES[(number - 1) % WISHES.length];
  let sum = 0;
  for (const char of publicId) sum += char.charCodeAt(0);
  return WISHES[sum % WISHES.length];
}

/** Los carteles impresos llevan un código corto en minúsculas (uaksn); el resto de los códigos se guardan en mayúsculas. */
export function normalizeCardCode(raw: string): string {
  const code = raw.trim();
  return /^[a-z0-9]{5}$/i.test(code) && !code.includes('-') ? code.toLowerCase() : code.toUpperCase();
}
