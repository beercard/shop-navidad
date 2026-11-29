// Corrige el nombre del shopping cuando alguien escribe la dirección a mano y se equivoca
// ("centenari", "sarmient", "unipla", "Uni-Plaza"…), para llevarlo a la página correcta en vez de un 404.

const SHOPPINGS = ['centenario', 'uniplaza', 'sarmiento'] as const;

/** Rutas propias de la aplicación: nunca se interpretan como un shopping mal escrito. */
const RESERVED = new Set(['admin', 'merchant', 'api', 'qa', 'nfc', 'participar', 'offline', 'brand', 'campaign', 'pwa', 'demo-prizes', '_next']);

/** Distancia de edición (inserciones, borrados, cambios y letras vecinas invertidas). */
function distance(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const d: number[][] = Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[rows - 1][cols - 1];
}

/**
 * Devuelve el shopping que la persona quiso escribir, o null si el texto ya es correcto o no se parece a ninguno.
 * Acepta mayúsculas, acentos, guiones, el agregado "shopping", nombres cortados y hasta tres letras de diferencia.
 */
export function resolveShoppingAlias(segment: string): string | null {
  let raw: string;
  try { raw = decodeURIComponent(segment); } catch { return null; }
  if ((SHOPPINGS as readonly string[]).includes(raw)) return null;
  const clean = raw.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/shop+ing?s?$/, '');
  if (clean.length < 3 || RESERVED.has(raw.toLowerCase())) return null;
  if ((SHOPPINGS as readonly string[]).includes(clean)) return clean;

  // Nombre cortado o con letras de más: "cente", "sarmient", "uniplazaa".
  const byPrefix = SHOPPINGS.filter((slug) => slug.startsWith(clean) || (clean.startsWith(slug) && clean.length - slug.length <= 3));
  if (byPrefix.length === 1) return byPrefix[0];

  // Errores de tipeo: se elige el más parecido si la diferencia es chica y no hay empate.
  const ranked = SHOPPINGS.map((slug) => ({ slug, d: distance(clean, slug) })).sort((x, y) => x.d - y.d);
  const limit = clean.length <= 5 ? 1 : 3;
  if (ranked[0].d <= limit && ranked[0].d < ranked[1].d) return ranked[0].slug;
  return null;
}
