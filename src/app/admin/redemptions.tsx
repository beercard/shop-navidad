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

  // Se actualiza sola cada 2 minutos mientras el panel está a la vista.
  useEffect(() => {
    void load();
    const tick = () => { if (document.visibilityState === "visible") void load(); };
    const timer = window.setInterval(tick, 120_000);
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

type ActivityRow = {
  id: string; name: string; accounts: number; status: "today" | "before" | "never"; lastSeen: string | null; daysOpened: number;
  lookups: number; failedLookups: number; issued: number; pending: number; redeemed: number; lastRedeemedAt: string | null;
};
type ActivityTotals = { merchants: number; today: number; before: number; never: number; neverWithPending: number; pendingAtNever: number };
const STATUS_LABEL: Record<ActivityRow["status"], string> = { today: "Abrió hoy", before: "Abrió antes", never: "Nunca abrió" };
const STATUS_ORDER: Record<ActivityRow["status"], number> = { never: 0, before: 1, today: 2 };

/** Qué locales abren el portal para canjear y cuáles no, con sus cupones pendientes. */
export function MerchantActivity({ shopping }: { shopping: string }) {
  const [data, setData] = useState<{ totals: ActivityTotals; merchants: ActivityRow[] } | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<"" | ActivityRow["status"]>("");

  const load = useCallback(async () => {
    try { setData(await api(`/api/admin/merchant-activity?shoppingSlug=${encodeURIComponent(shopping)}`)); setError(""); }
    catch (cause) { setError(errorText(cause, "No pudimos cargar la actividad de los locales.")); }
  }, [shopping]);
  useEffect(() => {
    void load();
    const tick = () => { if (document.visibilityState === "visible") void load(); };
    const timer = window.setInterval(tick, 120_000);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [load]);

  const rows = useMemo(() => (data?.merchants ?? [])
    .filter((row) => !filter || row.status === filter)
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.pending - a.pending || a.name.localeCompare(b.name, "es")), [data, filter]);

  const csv = () => {
    const esc = (v: string | number) => `"${String(v).replaceAll('"', '""')}"`;
    const lines = ["Local,Estado,Última vez,Días que abrió,Cupones consultados,Consultas rechazadas,Cupones pendientes,Canjeados,Cuentas",
      ...(data?.merchants ?? []).map((r) => [r.name, STATUS_LABEL[r.status], r.lastSeen ? formatDateTime(r.lastSeen) : "Nunca", r.daysOpened, r.lookups, r.failedLookups, r.pending, r.redeemed, r.accounts].map(esc).join(","))];
    const url = URL.createObjectURL(new Blob([`﻿${lines.join("\r\n")}`], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = `${shopping}-actividad-locales.csv`; link.click(); URL.revokeObjectURL(url);
  };

  const t = data?.totals;
  return <section className="panel merchant-activity">
    <div className="panel-head"><h2>Actividad de locales en el portal</h2><button className="secondary" onClick={csv} disabled={!data}>Descargar CSV</button></div>
    {error && <div className="notice error" role="alert">{error}<button onClick={() => void load()}>Reintentar</button></div>}
    {!data && !error && <div className="loading" role="status">Cargando…</div>}
    {t && <>
      <div className="activity-chips" role="group" aria-label="Filtrar por estado">
        <button className={filter === "" ? "chip active" : "chip"} onClick={() => setFilter("")}><b>{t.merchants}</b> locales con premios</button>
        <button className={filter === "today" ? "chip ok active" : "chip ok"} onClick={() => setFilter("today")}><b>{t.today}</b> abrieron hoy</button>
        <button className={filter === "before" ? "chip mid active" : "chip mid"} onClick={() => setFilter("before")}><b>{t.before}</b> abrieron antes</button>
        <button className={filter === "never" ? "chip bad active" : "chip bad"} onClick={() => setFilter("never")}><b>{t.never}</b> nunca abrieron</button>
      </div>
      {t.neverWithPending > 0 && <p className="notice warn">{t.neverWithPending} {t.neverWithPending === 1 ? "local que nunca abrió el portal tiene" : "locales que nunca abrieron el portal tienen"} {t.pendingAtNever} {t.pendingAtNever === 1 ? "cupón pendiente" : "cupones pendientes"}. Si entregan premios sin validarlos, no quedan registrados.</p>}
      <div className="table-wrap stack-sm" role="region" aria-label="Actividad de locales" tabIndex={0}><table>
        <thead><tr><th>Local</th><th>Estado</th><th>Última vez</th><th className="stats-num">Días que abrió</th><th className="stats-num">Cupones consultados</th><th className="stats-num">Pendientes</th><th className="stats-num">Canjeados</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.id}>
          <th scope="row" data-label="Local">{row.name}{row.accounts === 0 && <small className="table-sub">Sin cuenta activa</small>}</th>
          <td data-label="Estado"><span className={`activity-status ${row.status}`}>{STATUS_LABEL[row.status]}</span></td>
          <td data-label="Última vez">{row.lastSeen ? formatDateTime(row.lastSeen) : "—"}</td>
          <td data-label="Días que abrió" className="stats-num">{row.daysOpened || "—"}</td>
          <td data-label="Cupones consultados" className="stats-num">{row.lookups}{row.failedLookups > 0 && <small className="table-sub">{row.failedLookups} rechazados</small>}</td>
          <td data-label="Pendientes" className="stats-num">{row.pending > 0 ? <b>{row.pending}</b> : 0}</td>
          <td data-label="Canjeados" className="stats-num">{row.redeemed}</td>
        </tr>)}</tbody>
      </table></div>
      <p className="pending-note">«Abrió» cuenta cada vez que el local entra al portal o valida un cupón. Las aperturas se registran día por día desde el 1/12 a la noche; para antes se usa el último ingreso de sus cuentas y sus canjes. «Pendientes» son cupones de premios de ese local que todavía no se canjearon.</p>
    </>}
  </section>;
}

type StockLoad = { id: string; at: string; merchant: string; prize: string; quantity: number; by: string; remainingNow: number | null; totalNow: number | null };

/** Stock que los locales sumaron desde su portal: cada carga con local, premio, cantidad y cómo quedó el premio. */
export function MerchantStockLoads({ shopping }: { shopping: string }) {
  const [data, setData] = useState<{ loads: StockLoad[]; total: number } | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setData(await api(`/api/admin/merchant-stock?shoppingSlug=${encodeURIComponent(shopping)}`)); setError(""); }
    catch (cause) { setError(errorText(cause, "No pudimos cargar el stock sumado por los locales.")); }
  }, [shopping]);
  useEffect(() => {
    void load();
    const tick = () => { if (document.visibilityState === "visible") void load(); };
    const timer = window.setInterval(tick, 120_000);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [load]);
  return <section className="panel merchant-stock">
    <div className="panel-head"><h2>Stock cargado por los locales</h2></div>
    <p className="pending-note">Los locales pueden sumar unidades a sus premios desde su portal (pestaña Premios). Cada carga se suma al stock del premio y queda registrada acá.</p>
    {error && <div className="notice error" role="alert">{error}<button onClick={() => void load()}>Reintentar</button></div>}
    {!data && !error && <div className="loading" role="status">Cargando…</div>}
    {data && !data.loads.length && <div className="empty">Ningún local sumó stock todavía.</div>}
    {data && data.loads.length > 0 && <>
      <p className="pending-note"><b>{data.loads.length}</b> {data.loads.length === 1 ? "carga" : "cargas"} · <b>{data.total}</b> unidades sumadas en total</p>
      <div className="table-wrap stack-sm" role="region" aria-label="Stock cargado por los locales" tabIndex={0}><table>
        <thead><tr><th>Fecha</th><th>Local</th><th>Premio</th><th className="stats-num">Unidades</th><th>Cargó</th><th className="stats-num">Stock actual</th></tr></thead>
        <tbody>{data.loads.map((row) => <tr key={row.id}>
          <td data-label="Fecha">{formatDateTime(row.at)}</td>
          <td data-label="Local">{row.merchant}</td>
          <td data-label="Premio">{row.prize}</td>
          <td data-label="Unidades" className="stats-num"><b>+{row.quantity}</b></td>
          <td data-label="Cargó">{row.by}</td>
          <td data-label="Stock actual" className="stats-num">{row.remainingNow ?? "—"}{row.totalNow !== null && <small className="table-sub">de {row.totalNow}</small>}</td>
        </tr>)}</tbody>
      </table></div>
    </>}
  </section>;
}
