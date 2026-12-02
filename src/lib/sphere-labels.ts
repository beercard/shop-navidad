// Nombre corto de cada esfera para el panel: "Esfera 07 · Amor" → "Amor 2".
// Cada nombre se repite en el recorrido (hay dos esferas de Amor, dos de Paz…), así que se numeran
// en el orden de las esferas: la de número más bajo es la 1.
type CardLike = { publicId: string; location?: string | null; place?: { name: string } | null };

function baseName(card: CardLike) {
  const raw = card.place?.name || card.location || '';
  const name = raw.includes('·') ? raw.split('·').pop()!.trim() : raw.trim();
  return name || card.publicId;
}

function order(card: CardLike) {
  const match = (card.location ?? '').match(/(\d+)/);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

/** Mapa publicId → nombre corto ("Amor 1", "Amor 2"); si el nombre no se repite queda sin número. */
export function sphereLabels(cards: CardLike[]) {
  const sorted = [...cards].sort((a, b) => order(a) - order(b) || a.publicId.localeCompare(b.publicId));
  const totals = new Map<string, number>();
  for (const card of sorted) totals.set(baseName(card), (totals.get(baseName(card)) ?? 0) + 1);
  const seen = new Map<string, number>();
  const labels = new Map<string, string>();
  for (const card of sorted) {
    const name = baseName(card);
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    labels.set(card.publicId, (totals.get(name) ?? 1) > 1 ? `${name} ${n}` : name);
  }
  return labels;
}
