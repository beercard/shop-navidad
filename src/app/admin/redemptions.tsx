"use client";

// Premios canjeados: cada canje con la persona, el local y quién lo validó, agrupado por local o por persona.
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errorText, formatDateTime, matches } from "./ui";

type Redemption = {
  id: string; redeemedAt: string | null; prize: string; merchantId: string | null; merchant: string; validatedBy: string | null;
  coupon: string; participantId: string; person: string; phone: string | null;
};
type Group = { key: string; title: string; subtitle?: string; rows: Redemption[] };

export function RedemptionsList({ shopping }: { shopping: string }) {
  const [rows, setRows] = useState<Redemption[] | null>(null);
  const [error, setError] = useState("");
  const [view, setView] = useState<"merchant" | "person">("merchant");
  const [merchant, setMerchant] = useState("");
  const [query, setQuery] = useState("");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<{ redemptions: Redemption[] }>(`/api/admin/redemptions?shoppingSlug=${encodeURIComponent(shopping)}`);
      setRows(data.redemptions); setError(""); setUpdatedAt(new Date());
    } catch (cause) { setError(errorText(cause, "No pudimos cargar los canjes.")); }
  }, [shopping]);

  // Se actualiza sola cada 30 segundos mientras el panel está a la vista.
  useEffect(() => {
    void load();
    const tick = () => { if (document.visibilityState === "visible") void load(); };
    const timer = window.setInterval(tick, 30_000);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [load]);

  const merchants = useMemo(() => {
    const counts = new Map<string, { name: string; count: number }>();
    for (const row of rows ?? []) {
      const key = row.merchantId ?? "panel";
      counts.set(key, { name: row.merchant, count: (counts.get(key)?.count ?? 0) + 1 });
    }
    return [...counts.entries()].map(([id, value]) => ({ id, ...value })).sort((a, b) => a.name.localeCompare(b.name, "es"));
  }, [rows]);

  const filtered = useMemo(() => (rows ?? []).filter((row) =>
    (!merchant || (row.merchantId ?? "panel") === merchant)
    && (!query || matches(`${row.person} ${row.participantId} ${row.phone ?? ""} ${row.prize} ${row.merchant}`, query))), [rows, merchant, query]);

  const groups = useMemo<Group[]>(() => {
    const map = new Map<string, Group>();
    for (const row of filtered) {
      const key = view === "merchant" ? row.merchantId ?? "panel" : row.participantId;
      const group = map.get(key) ?? (view === "merchant"
        ? { key, title: row.merchant, rows: [] }
        : { key, title: row.person, subtitle: [row.participantId, row.phone].filter(Boolean).join(" · "), rows: [] });
      group.rows.push(row);
      map.set(key, group);
    }
    return [...map.values()].sort((a, b) => b.rows.length - a.rows.length || a.title.localeCompare(b.title, "es"));
  }, [filtered, view]);

  const people = useMemo(() => new Set(filtered.map((row) => row.participantId)).size, [filtered]);
  const csvHref = `/api/admin/redemptions?shoppingSlug=${encodeURIComponent(shopping)}&format=csv${merchant && merchant !== "panel" ? `&merchantId=${encodeURIComponent(merchant)}` : ""}`;

  return <section className="panel redemptions">
    <div className="panel-head"><h2>Premios canjeados</h2><a className="secondary" href={csvHref}>Descargar CSV</a></div>
    <p className="pending-note">{rows === null ? "Cargando…" : `${filtered.length} ${filtered.length === 1 ? "canje" : "canjes"} · ${people} ${people === 1 ? "persona" : "personas"} · ${merchants.length} ${merchants.length === 1 ? "local" : "locales"}`}{updatedAt && ` · Actualizado a las ${updatedAt.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })}`}</p>
    <div className="form-grid redemptions-filters">
      <label>Ver por<select value={view} onChange={(event) => setView(event.target.value as "merchant" | "person")}><option value="merchant">Local</option><option value="person">Persona</option></select></label>
      <label>Local<select value={merchant} onChange={(event) => setMerchant(event.target.value)}><option value="">Todos los locales</option>{merchants.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.count})</option>)}</select></label>
      <label>Buscar<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Nombre, celular, premio o ID" /></label>
    </div>
    {error && <div className="notice error" role="alert">{error}<button onClick={() => void load()}>Reintentar</button></div>}
    {rows !== null && !filtered.length && <div className="empty">{rows.length ? "No hay canjes que coincidan con el filtro." : "Todavía no se canjeó ningún premio."}</div>}
    {groups.length > 0 && <div className="table-wrap stack-sm" role="region" aria-label="Premios canjeados" tabIndex={0}><table>
      <thead><tr><th>Fecha</th>{view === "merchant" ? <th>Persona</th> : <th>Local</th>}<th>Premio</th><th>Cupón</th><th>Validado por</th></tr></thead>
      {groups.map((group) => <tbody key={group.key}>
        <tr className="redemptions-group"><th colSpan={5} scope="rowgroup">{group.title} <span className="badge on">{group.rows.length}</span>{group.subtitle && <small className="table-sub">{group.subtitle}</small>}</th></tr>
        {group.rows.map((row) => <tr key={row.id}>
          <td data-label="Fecha">{row.redeemedAt ? formatDateTime(row.redeemedAt) : "—"}</td>
          {view === "merchant"
            ? <td data-label="Persona">{row.person}<small className="table-sub">{[row.participantId, row.phone].filter(Boolean).join(" · ")}</small></td>
            : <td data-label="Local">{row.merchant}</td>}
          <td data-label="Premio">{row.prize}</td>
          <td data-label="Cupón"><code>{row.coupon}</code></td>
          <td data-label="Validado por">{row.validatedBy ?? "—"}</td>
        </tr>)}
      </tbody>)}
    </table></div>}
  </section>;
}
