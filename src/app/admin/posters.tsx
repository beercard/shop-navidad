"use client";

// Esferas y ubicaciones: los carteles impresos del shopping, con el lugar donde está colgado cada uno.
import { useCallback, useEffect, useState } from "react";
import type { ShoppingBrandId } from "@/lib/brand";
import { toqueNumber, wishForCard } from "@/lib/toques";
import { EmptyState, ErrorNote, PageIntro, StatusBadge, api, errorText, formatNumber, useToast } from "./ui";

type Card = { id: string; publicId: string; location?: string | null; status: string; campaign?: { name: string }; _count?: { participations: number } };

export function PostersSection({ shopping, shoppingName, onOpenAdvanced }: { shopping: string; shoppingName: string; onOpenAdvanced: () => void }) {
  const [cards, setCards] = useState<Card[] | null>(null);
  const [error, setError] = useState("");
  const { toast, notify } = useToast();
  const load = useCallback(async () => {
    try { setError(""); setCards((await api<{ cards: Card[] }>(`/api/admin/cards?shoppingSlug=${shopping}`)).cards); }
    catch (cause) { setError(errorText(cause, "No pudimos cargar las esferas.")); }
  }, [shopping]);
  useEffect(() => { void load(); }, [load]);

  const brand = shopping as ShoppingBrandId;
  const posters = (cards ?? []).map((card) => ({ card, number: toqueNumber(brand, card.publicId) })).filter((item): item is { card: Card; number: number } => item.number !== null).sort((a, b) => a.number - b.number);
  const others = (cards ?? []).length - posters.length;
  const missing = posters.filter(({ card }) => !card.location?.trim() || /^esfera \d+/i.test(card.location.trim())).length;

  return <>
    <PageIntro title="Esferas y ubicaciones" description={`Los ${posters.length || 10} carteles con QR y NFC de ${shoppingName}. Anotá dónde está colgado cada uno para saber qué lugares funcionan mejor.`} />
    <ErrorNote message={error} onRetry={() => void load()} />
    {cards === null && !error && <div className="loading" role="status">Cargando esferas…</div>}
    {cards !== null && <section className="panel adm-list">
      {posters.length > 0 && missing > 0 && <p className="notice stats-info" role="status">{missing === 1 ? "Falta anotar la ubicación de 1 esfera." : `Falta anotar la ubicación de ${missing} esferas.`} Escribí el lugar (por ejemplo «Planta baja, frente al patio de comidas») y tocá Guardar.</p>}
      {posters.length === 0 ? <EmptyState title="Este shopping todavía no tiene carteles cargados" hint="Los carteles se cargan una sola vez al preparar la campaña." />
        : <div className="table-wrap adm-table" role="region" aria-label="Lista de esferas" tabIndex={0}><table>
          <thead><tr><th scope="col">Cartel</th><th scope="col">Ubicación (dónde está colgado)</th><th scope="col">Toques</th><th scope="col">Estado</th><th scope="col"><span className="adm-sr">Acciones</span></th></tr></thead>
          <tbody>{posters.map(({ card, number }) => <PosterRow key={card.id} card={card} number={number} wish={wishForCard(brand, card.publicId)} shopping={shopping} onSaved={(text) => { notify(text); void load(); }} onError={setError} />)}</tbody>
        </table></div>}
      <p className="adm-footnote">Una esfera pausada deja de entregar premios hasta que la actives de nuevo.{others > 0 && <> Hay {others} {others === 1 ? "tarjeta" : "tarjetas"} de otras campañas en <button type="button" className="adm-link" onClick={onOpenAdvanced}>Avanzado → Tarjetas</button>.</>}</p>
    </section>}
    {toast}
  </>;
}

function PosterRow({ card, number, wish, shopping, onSaved, onError }: { card: Card; number: number; wish: string; shopping: string; onSaved: (text: string) => void; onError: (text: string) => void }) {
  const [location, setLocation] = useState(card.location ?? "");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setLocation(card.location ?? ""); }, [card.location]);
  const active = card.status === "ACTIVE";
  const dirty = location.trim() !== (card.location ?? "").trim();
  async function patch(body: Record<string, unknown>, done: string) {
    setBusy(true); onError("");
    try { await api(`/api/admin/cards/${card.id}`, { method: "PATCH", body: JSON.stringify({ shoppingSlug: shopping, ...body }) }); onSaved(done); }
    catch (cause) { onError(errorText(cause, "No pudimos guardar el cambio.")); }
    finally { setBusy(false); }
  }
  return <tr className={active ? undefined : "adm-row-off"}>
    <th scope="row" className="adm-cell-main"><b>Cartel {number} · {wish}</b><small>Código {card.publicId}</small></th>
    <td className="adm-cell-edit"><form onSubmit={(event) => { event.preventDefault(); if (dirty) void patch({ location: location.trim() || null }, `Guardamos la ubicación del cartel ${number}.`); }}>
      <input value={location} onChange={(event) => setLocation(event.target.value)} maxLength={120} placeholder="Ej.: Planta baja, frente al patio de comidas" aria-label={`Ubicación del cartel ${number}`} />
      {dirty && <button type="submit" className="primary adm-small" disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button>}
    </form></td>
    <td className="adm-cell-num">{formatNumber(card._count?.participations ?? 0)}</td>
    <td><StatusBadge on={active} onLabel="Activa" offLabel={card.status === "RETIRED" ? "Retirada" : "Pausada"} /></td>
    <td className="adm-actions"><button type="button" className="secondary adm-small" disabled={busy} onClick={() => void patch({ status: active ? "INACTIVE" : "ACTIVE" }, active ? `Pausamos el cartel ${number}.` : `El cartel ${number} está activo otra vez.`)}>{active ? "Pausar" : "Activar"}</button></td>
  </tr>;
}
