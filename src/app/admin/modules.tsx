"use client";

import { ReactNode, useEffect, useState } from "react";
import type { CampaignStats, PosterChannel } from "@/lib/campaign-stats";

export type AdminRole = "SUPERADMIN" | "SHOPPING_OPERATOR" | "MERCHANT_VALIDATOR";
export type ModuleCampaign = { id: string; name: string };
type ShopOption = { slug: string; name: string };
type MerchantOption = { id: string; slug: string; name: string; shopping: { slug: string; name: string } };
type Save = (body: unknown) => void;

function PanelHead({ title, action }: { title: string; action?: ReactNode }) { return <div className="panel-head"><h2>{title}</h2>{action}</div>; }
function Empty({ message }: { message: string }) { return <div className="empty">{message}</div>; }
function Field({ name, label, type = "text", required, defaultValue, minLength, maxLength }: { name: string; label: string; type?: string; required?: boolean; defaultValue?: string; minLength?: number; maxLength?: number }) { return <label>{label}<input name={name} type={type} required={required} defaultValue={defaultValue} minLength={minLength} maxLength={maxLength}/></label>; }
function asDateInput(date: Date) { return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }
function toIso(data: FormData, key: string) { const value = data.get(key); return value ? new Date(String(value)).toISOString() : ""; }

export function roleName(role: AdminRole) { return ({ SUPERADMIN: "Administrador general", SHOPPING_OPERATOR: "Operador de shopping", MERCHANT_VALIDATOR: "Comercio validador" })[role]; }

export function CreateAdminUser({ shops, merchants = [], onSave }: { shops: ShopOption[]; merchants?: MerchantOption[]; onSave: Save }) {
  const [role, setRole] = useState<AdminRole>("SHOPPING_OPERATOR");
  return <details className="panel create-panel"><summary>＋ Crear usuario administrativo</summary><form action={(data) => { const merchantIds = data.getAll("merchantIds").map(String); const selectedMerchants = merchants.filter((merchant) => merchantIds.includes(merchant.id)); const shoppingSlugs = role === "SUPERADMIN" ? [] : role === "MERCHANT_VALIDATOR" ? Array.from(new Set(selectedMerchants.map((merchant) => merchant.shopping.slug))) : data.getAll("shoppingSlugs"); onSave({ name: data.get("name"), email: data.get("email"), password: data.get("password"), role, shoppingSlugs, merchantIds: role === "MERCHANT_VALIDATOR" ? merchantIds : [] }); }}>
    <div className="form-grid"><Field name="name" label="Nombre" required/><Field name="email" label="Correo" type="email" required/><Field name="password" label="Contraseña temporal (mínimo 12 caracteres)" type="password" required minLength={12}/><label>Rol<select value={role} onChange={(event) => setRole(event.target.value as AdminRole)}><option value="SUPERADMIN">Administrador general</option><option value="SHOPPING_OPERATOR">Operador de shopping</option><option value="MERCHANT_VALIDATOR">Comercio validador</option></select></label></div>
    {role === "SHOPPING_OPERATOR" && <fieldset className="scope-options"><legend>Acceso a shopping</legend>{shops.map((shop) => <label key={shop.slug}><input type="checkbox" name="shoppingSlugs" value={shop.slug}/>{shop.name}</label>)}</fieldset>}
    {role === "MERCHANT_VALIDATOR" && <label>Comercio asignado<select name="merchantIds" required defaultValue=""><option value="" disabled>Elegí el comercio de esta cuenta</option>{merchants.map((merchant) => <option key={merchant.id} value={merchant.id}>{merchant.name} · {merchant.shopping.name}</option>)}</select><small className="hint">Cada cuenta validadora queda vinculada a un único comercio.</small></label>}
    <button className="primary">Crear usuario</button>
  </form></details>;
}

export function ExperienceSettings({ shopping, initial, onSave }: { shopping: string; initial: Record<string, unknown>; onSave: Save }) {
  return <section className="panel"><PanelHead title="Experiencia pública y marca"/><p className="pending-note">Ajustes independientes de {({ centenario: "Centenario Shopping", uniplaza: "UniPlaza Shopping", sarmiento: "Sarmiento Shopping" } as Record<string, string>)[shopping] ?? shopping}. Los valores se guardan en la configuración del shopping.</p>
    <form action={(data) => { const brandSettings: Record<string, string> = {}; for (const key of ["primary", "accent", "surface", "text", "fontPreset", "publicMessage", "collectionUnlockText"]) { const value = data.get(key); if (value !== null && String(value).trim()) brandSettings[key] = String(value).trim(); } onSave({ shoppingSlug: shopping, brandSettings }); }}>
      <div className="form-grid"><Field name="primary" label="Color principal (HEX)" defaultValue={String(initial.primary ?? "")}/><Field name="accent" label="Color de acento (HEX)" defaultValue={String(initial.accent ?? "")}/><Field name="surface" label="Color de fondo (HEX)" defaultValue={String(initial.surface ?? "")}/><Field name="text" label="Color de texto (HEX)" defaultValue={String(initial.text ?? "")}/><label>Tipografía<select name="fontPreset" defaultValue={String(initial.fontPreset ?? "classic")}><option value="classic">Clásica</option><option value="urban">Urbana</option></select></label><Field name="publicMessage" label="Mensaje público" defaultValue={String(initial.publicMessage ?? "")}/><Field name="collectionUnlockText" label="Mensaje de colección" defaultValue={String(initial.collectionUnlockText ?? "")}/></div><button className="primary">Guardar experiencia</button>
    </form>
  </section>;
}

export function CreateClue({ shopping, campaigns, ensureCampaigns, onSave }: { shopping: string; campaigns: ModuleCampaign[]; ensureCampaigns: () => void; onSave: Save }) {
  useEffect(() => { if (!campaigns.length) ensureCampaigns(); }, [campaigns.length, ensureCampaigns]);
  return <details className="panel create-panel"><summary>＋ Programar pista</summary><form action={(data) => onSave({ shoppingSlug: shopping, campaignId: data.get("campaignId"), text: data.get("text"), startsAt: toIso(data, "startsAt"), endsAt: toIso(data, "endsAt"), active: true })}>
    <div className="form-grid"><label>Campaña<select name="campaignId" required defaultValue=""><option value="" disabled>Elegí una campaña</option>{campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}</select></label><Field name="startsAt" label="Visible desde" type="datetime-local" defaultValue={asDateInput(new Date())}/><Field name="endsAt" label="Visible hasta" type="datetime-local" defaultValue={asDateInput(new Date(Date.now() + 86400000))}/><label className="wide-field">Texto de la pista<textarea name="text" required minLength={5} maxLength={1000} rows={3}/></label></div>
    <button className="primary" disabled={!campaigns.length}>Programar pista</button>{!campaigns.length && <small className="hint">Creá primero una campaña.</small>}
  </form></details>;
}

/* ---------- Estadísticas de campaña ---------- */
type DailyMetric = "toques" | "newParticipants" | "prizesAwarded" | "prizesRedeemed" | "views";
const DAILY_METRICS: { key: DailyMetric; label: string }[] = [
  { key: "toques", label: "Toques" },
  { key: "newParticipants", label: "Participantes nuevos" },
  { key: "prizesAwarded", label: "Premios entregados" },
  { key: "prizesRedeemed", label: "Premios canjeados" },
  { key: "views", label: "Visitas a carteles" },
];
const CHANNELS: { key: PosterChannel; label: string }[] = [{ key: "qr", label: "QR" }, { key: "nfc", label: "NFC" }, { key: "direct", label: "Directo" }];
const statNumber = (value: number) => value.toLocaleString("es-AR", { maximumFractionDigits: 1 });
const statPercent = (value: number | null) => (value === null ? "—" : `${(value * 100).toLocaleString("es-AR", { maximumFractionDigits: 1 })}%`);
const statShare = (part: number, total: number) => (total > 0 ? part / total : null);
const shortDay = (day: string | null) => (day ? `${Number(day.slice(8, 10))}/${Number(day.slice(5, 7))}` : "—");
const barWidth = (value: number, max: number) => `${max > 0 && value > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0}%`;

function StatBar({ value, max, tone }: { value: number; max: number; tone?: "warn" }) {
  return <span className="stats-bar" aria-hidden="true"><span className={tone === "warn" ? "stats-bar-fill warn" : "stats-bar-fill"} style={{ width: barWidth(value, max) }} /></span>;
}
function ChannelSplit({ counts }: { counts: Record<PosterChannel, number> }) {
  const total = counts.qr + counts.nfc + counts.direct;
  if (!total) return <span className="stats-muted">Sin datos</span>;
  return <span className="stats-split">
    <span className="stats-split-bar" aria-hidden="true">{CHANNELS.filter(({ key }) => counts[key] > 0).map(({ key }) => <span key={key} className={`stats-ch-${key}`} style={{ flexGrow: counts[key] }} />)}</span>
    <span className="stats-split-text">{CHANNELS.map(({ key, label }) => <span key={key}><i className={`stats-dot stats-ch-${key}`} aria-hidden="true" />{label} {statNumber(counts[key])}</span>)}</span>
  </span>;
}
function StatTile({ label, value, detail }: { label: string; value: string; detail: string }) {
  return <article className="metric stats-tile"><span>{label}</span><strong>{value}</strong><small>{detail}</small></article>;
}

export function StatsDashboard({ shopping, shoppingName }: { shopping: string; shoppingName: string }) {
  const [stats, setStats] = useState<CampaignStats | null>(null);
  const [campaign, setCampaign] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [metric, setMetric] = useState<DailyMetric>("toques");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    fetch(`/api/admin/analytics/stats?shoppingSlug=${encodeURIComponent(shopping)}${campaign ? `&campaign=${encodeURIComponent(campaign)}` : ""}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(response.status === 404 ? (payload.error || "Este shopping todavía no tiene campañas.") : "No pudimos cargar las estadísticas. Probá de nuevo en unos segundos.");
        setStats(payload as CampaignStats);
      })
      .catch((cause) => { if (controller.signal.aborted) return; setError(cause instanceof Error ? cause.message : "No pudimos cargar las estadísticas."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [shopping, campaign, refresh]);

  const reload = () => setRefresh((value) => value + 1);
  // Tiempo real: se actualiza sola cada 2 minutos mientras la pestaña está a la vista, y al volver a ella.
  useEffect(() => {
    const tick = () => { if (document.visibilityState === "visible") setRefresh((value) => value + 1); };
    const timer = window.setInterval(tick, 120_000);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, []);
  if (!stats) {
    return <section className="panel stats-state">
      {loading && <div className="loading" role="status">Cargando estadísticas de {shoppingName}…</div>}
      {!loading && error && <div className="notice error" role="alert">{error}<button onClick={reload}>Reintentar</button></div>}
      {!loading && !error && <Empty message="No hay estadísticas para mostrar."/>}
    </section>;
  }

  const { headline, funnel, completion, posters, prizes, daily, merchants } = stats;
  const endLabel = shortDay(stats.campaign.endDate);
  const csvBase = `/api/admin/reports?shoppingSlug=${encodeURIComponent(shopping)}&campaign=${encodeURIComponent(stats.campaign.id)}`;
  const noActivity = headline.uniqueVisitors === 0 && headline.toques === 0 && headline.participants === 0;
  const funnelBase = Math.max(funnel.visited, funnel.registered, funnel.played, 1);
  const funnelSteps = [
    { label: "Visitaron un cartel", value: funnel.visited, previous: null as number | null },
    { label: "Se registraron", value: funnel.registered, previous: funnel.visited },
    { label: "Hicieron al menos un toque", value: funnel.played, previous: funnel.registered },
    { label: `Completaron las ${funnel.totalPosters} esferas`, value: funnel.completedAll, previous: funnel.played },
  ];
  const maxViews = Math.max(1, ...posters.map((poster) => poster.views));
  const maxToques = Math.max(1, ...posters.map((poster) => poster.toques));
  const atRisk = prizes.filter((prize) => prize.status === "risk");
  const maxDaily = Math.max(1, ...daily.map((day) => day[metric]));
  const metricLabel = DAILY_METRICS.find((item) => item.key === metric)!.label;
  const maxDistribution = Math.max(1, ...completion.distribution.map((row) => row.participants));
  const redeemingMerchants = merchants.filter((merchant) => merchant.id && merchant.redemptions > 0);
  const maxMerchant = Math.max(1, ...merchants.map((merchant) => merchant.redemptions));
  const campaignPhase = stats.today < stats.campaign.startDate ? `Empieza el ${shortDay(stats.campaign.startDate)}` : stats.today > stats.campaign.endDate ? "Campaña finalizada" : `Quedan ${stats.campaign.daysRemaining} ${stats.campaign.daysRemaining === 1 ? "día" : "días"}, contando hoy`;

  return <div className="stats" aria-busy={loading}>
    <section className="panel stats-toolbar">
      <div className="stats-toolbar-title"><h2>{stats.campaign.name}</h2><p>Del {shortDay(stats.campaign.startDate)} al {endLabel} · {campaignPhase} · Días según la hora de Argentina</p></div>
      {stats.campaigns.length > 1 && <label className="stats-campaign">Campaña<select value={stats.campaign.id} onChange={(event) => setCampaign(event.target.value)}>{stats.campaigns.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
      <div className="stats-toolbar-actions"><p className="stats-updated" role="status">{loading ? "Actualizando…" : `Actualizado a las ${new Date(stats.generatedAt).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })}`}</p><button className="secondary" onClick={reload} disabled={loading}>Actualizar</button></div>
    </section>
    {error && <div className="notice error" role="alert">{error} Se muestran los últimos datos cargados.<button onClick={reload}>Reintentar</button></div>}
    {noActivity && <div className="notice stats-info" role="status">Todavía no hay actividad en esta campaña. Los números aparecen cuando alguien abre un cartel.</div>}
    {!noActivity && !stats.tracking.posterViewsSince && <div className="notice stats-info" role="status">Todavía no hay visitas a carteles registradas. Las visitas y el canal (QR o NFC) se miden desde que se publica esta versión.</div>}

    <div className="metric-grid stats-tiles">
      <StatTile label="Participantes" value={statNumber(headline.participants)} detail={`${statNumber(headline.uniqueVisitors)} personas visitaron un cartel`}/>
      <StatTile label="Toques" value={statNumber(headline.toques)} detail={headline.participants > 0 ? `${statNumber(headline.toques / headline.participants)} por participante` : "Sin participantes todavía"}/>
      <StatTile label="Premios entregados" value={statNumber(headline.prizesAwarded)} detail={headline.toques > 0 ? `${statPercent(statShare(headline.prizesAwarded, headline.toques))} de los toques` : "Sin toques todavía"}/>
      <StatTile label="Tasa de canje" value={statPercent(headline.redemptionRate)} detail={`${statNumber(headline.prizesRedeemed)} de ${statNumber(headline.prizesAwarded)} premios canjeados`}/>
    </div>
    <h3 className="stats-subhead">Estado de los premios</h3>
    <div className="metric-grid stats-tiles">
      <StatTile label="Quedan por entregar" value={statNumber(stats.coupons.available)} detail={stats.coupons.available === 0 ? "Sin stock: los toques nuevos no dan premio instantáneo" : "Unidades en juego de premios activos"}/>
      <StatTile label="Canjeados en el local" value={statNumber(stats.coupons.redeemedInStore)} detail="Validados por el comercio"/>
      <StatTile label="Sin canjear todavía" value={statNumber(stats.coupons.pending)} detail="Cupones vigentes en manos de la gente"/>
      <StatTile label="En plataforma del local" value={statNumber(stats.coupons.redeemedOnPlatform)} detail={`Se marcan solos (Riccollini y similares)${stats.coupons.expired ? ` · ${statNumber(stats.coupons.expired)} vencidos` : ""}`}/>
    </div>
    <section className="panel">
      <PanelHead title="Canjes por esfera"/>
      <p className="pending-note">De los premios que salieron en cada esfera: cuántos ya se canjearon en el local, cuántos se marcaron solos por canjearse en la plataforma del local y cuántos siguen sin canjear.</p>
      {posters.length === 0 ? <Empty message="Esta campaña no tiene carteles cargados."/> : <div className="table-wrap stats-table" role="region" aria-label="Tabla de canjes por esfera" tabIndex={0}><table>
        <caption className="stats-sr">Premios entregados y canjeados por esfera</caption>
        <thead><tr><th scope="col">Esfera</th><th scope="col" className="stats-num">Premios entregados</th><th scope="col" className="stats-num">Canjeados en el local</th><th scope="col" className="stats-num">En plataforma del local</th><th scope="col" className="stats-num">Sin canjear</th><th scope="col" className="stats-num">Vencidos</th><th scope="col" className="stats-num">% canjeado en el local</th></tr></thead>
        <tbody>{[...posters].sort((a, b) => (a.number ?? 999) - (b.number ?? 999) || a.publicId.localeCompare(b.publicId)).map((poster) => <tr key={poster.cardId}>
          <th scope="row" className="stats-poster"><b>{poster.number ? `Cartel ${poster.number}` : poster.publicId} · {poster.wish}</b><small>{poster.location || "Sin ubicación cargada"}</small></th>
          <td className="stats-num">{statNumber(poster.prizesAwarded)}</td>
          <td className="stats-num"><b>{statNumber(poster.redeemedInStore)}</b></td>
          <td className="stats-num">{statNumber(poster.redeemedOnPlatform)}</td>
          <td className="stats-num">{statNumber(poster.pendingCoupons)}</td>
          <td className="stats-num">{statNumber(poster.expiredCoupons)}</td>
          <td className="stats-num">{statPercent(statShare(poster.redeemedInStore, poster.redeemedInStore + poster.redeemedOnPlatform + poster.pendingCoupons + poster.expiredCoupons))}</td>
        </tr>)}</tbody>
        <tfoot><tr><th scope="row">Total</th><td className="stats-num">{statNumber(posters.reduce((s, p) => s + p.prizesAwarded, 0))}</td><td className="stats-num"><b>{statNumber(posters.reduce((s, p) => s + p.redeemedInStore, 0))}</b></td><td className="stats-num">{statNumber(posters.reduce((s, p) => s + p.redeemedOnPlatform, 0))}</td><td className="stats-num">{statNumber(posters.reduce((s, p) => s + p.pendingCoupons, 0))}</td><td className="stats-num">{statNumber(posters.reduce((s, p) => s + p.expiredCoupons, 0))}</td><td/></tr></tfoot>
      </table></div>}
    </section>

    <section className="panel">
      <PanelHead title="Embudo de participación"/>
      <ol className="stats-funnel">
        {funnelSteps.map((step, index) => <li key={step.label}>
          <div className="stats-funnel-head"><span>{index + 1}. {step.label}</span><strong>{statNumber(step.value)}</strong></div>
          <StatBar value={step.value} max={funnelBase}/>
          <small>{index === 0 ? "Punto de partida" : `${statPercent(statShare(step.value, funnel.visited))} de quienes visitaron · ${statPercent(statShare(step.value, step.previous ?? 0))} del paso anterior`}</small>
        </li>)}
      </ol>
      <div className="stats-drops">
        <p><b>{statNumber(funnel.droppedBeforeRegistering)}</b> abrieron un cartel y no se registraron{funnel.visited > 0 ? ` (${statPercent(statShare(funnel.droppedBeforeRegistering, funnel.visited))} de las visitas)` : ""}.</p>
        <p><b>{statNumber(funnel.registeredWithoutPlaying)}</b> se registraron y no hicieron ningún toque{funnel.registered > 0 ? ` (${statPercent(statShare(funnel.registeredWithoutPlaying, funnel.registered))} de los registrados)` : ""}.</p>
      </div>
    </section>

    <section className="panel">
      <PanelHead title="Esferas: puntos estratégicos" action={<a className="secondary" href={`${csvBase}&type=posters`}>Descargar CSV</a>}/>
      <p className="pending-note">Ordenadas por toques. Una visita es una persona que abrió ese cartel en un día; el canal de cada toque es el de la última visita de esa persona al cartel.</p>
      {posters.length === 0 ? <Empty message="Esta campaña no tiene carteles cargados."/> : <div className="table-wrap stats-table wide" role="region" aria-label="Tabla de esferas" tabIndex={0}><table>
        <caption className="stats-sr">Visitas, toques y premios por esfera</caption>
        <thead><tr><th scope="col">#</th><th scope="col">Esfera</th><th scope="col">Visitas</th><th scope="col">Canal de las visitas</th><th scope="col">Toques</th><th scope="col">Canal de los toques</th><th scope="col" className="stats-num">Premios</th><th scope="col" className="stats-num">Conversión</th></tr></thead>
        <tbody>{posters.map((poster, index) => <tr key={poster.cardId}>
          <td className="stats-rank">{index + 1}</td>
          <th scope="row" className="stats-poster"><b>{poster.number ? `Cartel ${poster.number}` : poster.publicId} · {poster.wish}</b><small>{poster.location || "Sin ubicación cargada"}{poster.number ? ` · ${poster.publicId}` : ""}{poster.status !== "ACTIVE" ? " · Inactivo" : ""}</small></th>
          <td className="stats-bar-cell"><StatBar value={poster.views} max={maxViews}/><b>{statNumber(poster.views)}</b><small>{statNumber(poster.uniqueVisitors)} personas</small></td>
          <td><ChannelSplit counts={poster.viewsByChannel}/></td>
          <td className="stats-bar-cell"><StatBar value={poster.toques} max={maxToques}/><b>{statNumber(poster.toques)}</b></td>
          <td><ChannelSplit counts={poster.toquesByChannel}/></td>
          <td className="stats-num">{statNumber(poster.prizesAwarded)}</td>
          <td className="stats-num" title="Toques sobre personas que visitaron el cartel">{statPercent(poster.conversionRate)}</td>
        </tr>)}</tbody>
      </table></div>}
    </section>

    <section className="panel">
      <PanelHead title={`Premios: ¿alcanza el stock hasta el ${endLabel}?`} action={<a className="secondary" href={`${csvBase}&type=prizes`}>Descargar CSV</a>}/>
      {atRisk.length > 0 && <div className="notice stats-warn" role="alert"><span><b>Atención:</b> al ritmo actual, {atRisk.length === 1 ? `1 premio se agota antes del ${endLabel}` : `${atRisk.length} premios se agotan antes del ${endLabel}`}: {atRisk.map((prize) => prize.name).join(", ")}.</span></div>}
      <p className="pending-note">La proyección usa el promedio diario de entregas de {stats.campaign.daysElapsed === 1 ? "1 día" : `${stats.campaign.daysElapsed} días`} de actividad. El ritmo máximo es cuántos premios por día se pueden entregar para llegar al {endLabel}.</p>
      {prizes.length === 0 ? <Empty message="Esta campaña no tiene premios cargados."/> : <div className="table-wrap stats-table wide" role="region" aria-label="Tabla de premios" tabIndex={0}><table>
        <caption className="stats-sr">Stock, entregas y proyección por premio</caption>
        <thead><tr><th scope="col">Premio</th><th scope="col">Entregados</th><th scope="col" className="stats-num">Canjeados</th><th scope="col" className="stats-num">Quedan</th><th scope="col" className="stats-num">Hoy</th><th scope="col" className="stats-num">Promedio por día</th><th scope="col">Proyección</th><th scope="col" className="stats-num">Ritmo máximo</th></tr></thead>
        <tbody>{prizes.map((prize) => <tr key={prize.id} className={prize.status === "risk" ? "stats-row-warn" : undefined}>
          <th scope="row" className="stats-poster"><b>{prize.name}</b>{!prize.active && <small>Pausado</small>}</th>
          <td className="stats-bar-cell"><StatBar value={prize.awarded} max={Math.max(prize.totalStock, prize.awarded)} tone={prize.status === "risk" || prize.status === "out" ? "warn" : undefined}/><b>{statNumber(prize.awarded)}</b><small>de {statNumber(prize.totalStock)}</small></td>
          <td className="stats-num">{statNumber(prize.redeemed)}</td>
          <td className="stats-num"><b>{statNumber(prize.remainingStock)}</b></td>
          <td className="stats-num">{statNumber(prize.awardedToday)}<small>{prize.dailyLimit ? `tope ${statNumber(prize.dailyLimit)}` : "sin tope"}</small></td>
          <td className="stats-num">{statNumber(prize.avgPerDay)}</td>
          <td className="stats-projection">
            {prize.status === "risk" && <><span className="stats-chip warn">No alcanza</span><small>Se agotaría el {shortDay(prize.projectedRunOutDate)}</small></>}
            {prize.status === "out" && <><span className="stats-chip warn">Agotado</span><small>Sin stock disponible</small></>}
            {prize.status === "ok" && <><span className="stats-chip ok">Alcanza hasta el {endLabel}</span><small>{prize.projectedRunOutDate && prize.projectedRunOutDate <= stats.campaign.endDate ? "Se agotaría el último día" : "Al ritmo actual sobra stock"}</small></>}
            {prize.status === "idle" && <><span className="stats-chip">Sin entregas</span><small>Todavía no hay ritmo para proyectar</small></>}
          </td>
          <td className="stats-num">{prize.neededPerDay === null ? "—" : `${statNumber(prize.neededPerDay)} por día`}</td>
        </tr>)}</tbody>
      </table></div>}
    </section>

    <section className="panel">
      <PanelHead title="Actividad por día"/>
      <div className="stats-metric-switch" role="group" aria-label="Indicador del gráfico">{DAILY_METRICS.map((item) => <button key={item.key} type="button" className={metric === item.key ? "active" : ""} aria-pressed={metric === item.key} onClick={() => setMetric(item.key)}>{item.label}</button>)}</div>
      {daily.length === 0 ? <Empty message="Todavía no hay días con actividad."/> : <>
        <div className="stats-chart-wrap" role="img" aria-label={`${metricLabel} por día. El detalle está en la tabla de abajo.`}><div className="stats-chart" style={{ minWidth: `${daily.length * 38}px` }}>
          {daily.map((day) => <div className="stats-col" key={day.date} title={`${shortDay(day.date)}: ${statNumber(day[metric])} ${metricLabel.toLowerCase()}`}>
            <span className="stats-col-value">{day[metric] > 0 ? statNumber(day[metric]) : ""}</span>
            <span className="stats-col-track"><span className={day.date === stats.today ? "stats-col-bar today" : "stats-col-bar"} style={{ height: barWidth(day[metric], maxDaily) }} /></span>
            <span className="stats-col-label">{shortDay(day.date)}</span>
          </div>)}
        </div></div>
        <details className="stats-details"><summary>Ver tabla por día</summary><div className="table-wrap stats-table" role="region" aria-label="Tabla de actividad por día" tabIndex={0}><table>
          <thead><tr><th scope="col">Día</th><th scope="col" className="stats-num">Visitas a carteles</th><th scope="col" className="stats-num">Participantes nuevos</th><th scope="col" className="stats-num">Toques</th><th scope="col" className="stats-num">Premios entregados</th><th scope="col" className="stats-num">Premios canjeados</th></tr></thead>
          <tbody>{[...daily].reverse().map((day) => <tr key={day.date}><th scope="row">{shortDay(day.date)}{day.date === stats.today ? " (hoy)" : ""}</th><td className="stats-num">{statNumber(day.views)}</td><td className="stats-num">{statNumber(day.newParticipants)}</td><td className="stats-num">{statNumber(day.toques)}</td><td className="stats-num">{statNumber(day.prizesAwarded)}</td><td className="stats-num">{statNumber(day.prizesRedeemed)}</td></tr>)}</tbody>
        </table></div></details>
      </>}
    </section>

    <div className="two-col">
      <section className="panel">
        <PanelHead title="Esferas completadas por persona"/>
        <p className="pending-note"><b>{statNumber(completion.completedAll)}</b> {completion.completedAll === 1 ? "persona completó" : "personas completaron"} las {completion.totalPosters} esferas{funnel.played > 0 ? ` (${statPercent(statShare(completion.completedAll, funnel.played))} de quienes jugaron)` : ""}.</p>
        {funnel.played === 0 ? <Empty message="Todavía nadie hizo un toque."/> : <div className="table-wrap stats-table" role="region" aria-label="Tabla de esferas completadas" tabIndex={0}><table>
          <thead><tr><th scope="col">Esferas</th><th scope="col">Personas</th><th scope="col" className="stats-num">Porcentaje</th></tr></thead>
          <tbody>{completion.distribution.map((row) => <tr key={row.posters}><th scope="row">{row.posters}{row.posters === completion.totalPosters ? " (todas)" : ""}</th><td className="stats-bar-cell"><StatBar value={row.participants} max={maxDistribution}/><b>{statNumber(row.participants)}</b></td><td className="stats-num">{statPercent(statShare(row.participants, funnel.played))}</td></tr>)}</tbody>
        </table></div>}
      </section>
      <section className="panel">
        <PanelHead title="Canjes por comercio"/>
        <p className="pending-note">{redeemingMerchants.length} de {merchants.filter((merchant) => merchant.id).length} comercios registraron canjes. Se listan solo los que tienen al menos uno.</p>
        {merchants.length === 0 ? <Empty message="Este shopping no tiene comercios cargados."/> : headline.prizesRedeemed === 0 ? <Empty message="Todavía no hay canjes en esta campaña."/> : <div className="table-wrap stats-table" role="region" aria-label="Tabla de canjes por comercio" tabIndex={0}><table>
          <thead><tr><th scope="col">Comercio</th><th scope="col">Canjes</th></tr></thead>
          <tbody>{merchants.filter((merchant) => merchant.redemptions > 0).map((merchant) => <tr key={merchant.id ?? "sin-comercio"}><th scope="row">{merchant.name}{!merchant.active && <small className="table-sub">Inactivo</small>}</th><td className="stats-bar-cell"><StatBar value={merchant.redemptions} max={maxMerchant}/><b>{statNumber(merchant.redemptions)}</b></td></tr>)}</tbody>
        </table></div>}
      </section>
    </div>
  </div>;
}

type InventoryMovement = { id: string; delta: number; reason: string; createdAt: string; prize?: { name: string } | null; actor?: { name: string } | null };

/** Historial de cambios de stock (solo lectura). */
export function InventoryLog({ shopping }: { shopping: string }) {
  const [movements, setMovements] = useState<InventoryMovement[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/admin/inventory?shoppingSlug=${encodeURIComponent(shopping)}&limit=100`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => { if (!response.ok) throw new Error(); setMovements(((await response.json()) as { movements: InventoryMovement[] }).movements); })
      .catch(() => { if (!controller.signal.aborted) setError("No pudimos cargar los movimientos de stock."); });
    return () => controller.abort();
  }, [shopping]);
  return <section className="panel">
    <PanelHead title="Últimos 100 movimientos"/>
    {error && <div className="notice error" role="alert">{error}</div>}
    {!error && movements === null && <div className="loading" role="status">Cargando movimientos…</div>}
    {movements !== null && movements.length === 0 && <Empty message="Todavía no hay movimientos de stock."/>}
    {movements !== null && movements.length > 0 && <div className="table-wrap stats-table" role="region" aria-label="Movimientos de stock" tabIndex={0}><table>
      <thead><tr><th scope="col">Fecha</th><th scope="col">Premio</th><th scope="col" className="stats-num">Cambio</th><th scope="col">Motivo</th><th scope="col">Quién</th></tr></thead>
      <tbody>{movements.map((movement) => <tr key={movement.id}><td>{new Date(movement.createdAt).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })}</td><th scope="row">{movement.prize?.name ?? "Premio eliminado"}</th><td className="stats-num">{movement.delta > 0 ? `+${movement.delta}` : movement.delta}</td><td>{movement.reason}</td><td>{movement.actor?.name ?? "Sistema"}</td></tr>)}</tbody>
    </table></div>}
  </section>;
}

export function CampaignCompletionConfigForm({
  shopping,
  campaignName,
  settings = {},
  onSave,
}: {
  shopping: string;
  campaignName: string;
  settings?: Record<string, unknown> | null;
  onSave: Save;
}) {
  const cfg = settings ?? {};
  const enabled = cfg.completionRewardEnabled !== false;
  const mode = cfg.completionRewardMode === "EXCLUSIVE_DRAW" ? "EXCLUSIVE_DRAW" : "EXTRA_RAFFLE_ENTRY";
  const target = typeof cfg.collectionTarget === "number" ? cfg.collectionTarget : 3;
  const requiredCardIds = Array.isArray(cfg.requiredCardIds) ? cfg.requiredCardIds.map(String).join(", ") : "";
  const title = typeof cfg.completionRewardTitle === "string" ? cfg.completionRewardTitle : "";
  const terms = typeof cfg.completionRewardTerms === "string"
    ? cfg.completionRewardTerms
    : typeof cfg.collectionUnlockText === "string"
      ? cfg.collectionUnlockText
      : "";

  return (
    <details className="create-panel" style={{ width: "100%", marginTop: 10 }}>
      <summary>★ Configurar recompensa por completar todas las postas ({campaignName})</summary>
      <form
        action={(data) => {
          const parsedCards = String(data.get("requiredCardIds") ?? "")
            .split(",")
            .map((id) => id.trim().toUpperCase())
            .filter(Boolean);
          const nextMode = data.get("completionRewardMode") === "EXCLUSIVE_DRAW" ? "EXCLUSIVE_DRAW" : "EXTRA_RAFFLE_ENTRY";
          const nextTerms = String(data.get("completionRewardTerms") ?? "").trim();
          onSave({
            shoppingSlug: shopping,
            settings: {
              completionRewardEnabled: data.get("completionRewardEnabled") === "true",
              completionRewardMode: nextMode,
              collectionTarget: Math.max(1, Number(data.get("collectionTarget") || 3)),
              requiredCardIds: parsedCards,
              completionRewardTitle: String(data.get("completionRewardTitle") ?? "").trim() || undefined,
              completionRewardTerms: nextTerms || undefined,
              collectionUnlockText: nextTerms || undefined,
            },
          });
        }}
      >
        <div className="form-grid">
          <label>
            Estado de la recompensa especial
            <select name="completionRewardEnabled" defaultValue={enabled ? "true" : "false"}>
              <option value="true">Activa en esta campaña</option>
              <option value="false">Desactivada</option>
            </select>
          </label>
          <label>
            Modalidad de recompensa
            <select name="completionRewardMode" defaultValue={mode}>
              <option value="EXTRA_RAFFLE_ENTRY">Modalidad A — +1 Participación extra en el sorteo final</option>
              <option value="EXCLUSIVE_DRAW">Modalidad B — Acceso a un sorteo exclusivo</option>
            </select>
          </label>
          <Field
            name="collectionTarget"
            label="Cantidad de postas requeridas"
            type="number"
            defaultValue={String(target)}
          />
          <Field
            name="requiredCardIds"
            label="Postas específicas requeridas (opcional, separadas por coma)"
            defaultValue={requiredCardIds}
          />
          <Field
            name="completionRewardTitle"
            label="Título de la recompensa"
            defaultValue={title}
          />
          <Field
            name="completionRewardTerms"
            label="Descripción y condiciones para el usuario"
            defaultValue={terms}
          />
        </div>
        <small className="hint" style={{ display: "block", marginBottom: 10 }}>
          Regla de consistencia: si modificás las postas requeridas de una campaña activa, las recompensas y postas ya obtenidas por los usuarios se preservan intactas y el cambio queda registrado en auditoría.
        </small>
        <button className="primary">Guardar configuración de recorrido</button>
      </form>
    </details>
  );
}

export async function validateRedeem(shopping: string, code: string) {
  const response = await fetch("/api/redeems/validate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shoppingSlug: shopping, code: code.trim() }), cache: "no-store" });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Error " + response.status);
  return payload as { prize?: { name: string; description?: string }; campaign?: string; redeemedAt?: string };
}
