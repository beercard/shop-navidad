"use client";

// Campaña: fechas, estado con pausa confirmada, bases y condiciones, y las reglas del juego en lenguaje simple.
import { useCallback, useEffect, useRef, useState } from "react";
import { campaignStatusLabel } from "@/lib/audit-labels";
import { CampaignCompletionConfigForm } from "./modules";
import { ApiError, EmptyState, ErrorNote, FormField, PageIntro, SidePanel, api, errorText, formatNumber, toWebId, useToast } from "./ui";

type Campaign = { id: string; name: string; slug: string; status: string; startsAt: string; endsAt: string; rulesUrl?: string | null; description?: string | null; settings?: Record<string, unknown> | null; _count?: { cards: number; prizes: number; participations: number } };
type Draft = { id: string | null; name: string; startsAt: string; endsAt: string; rulesUrl: string };
type Errors = Partial<Record<"name" | "startsAt" | "endsAt" | "rulesUrl", string>>;

const toInput = (value: string | Date) => { const date = new Date(value); return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const longDay = (value: string | Date) => new Date(value).toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long" });
const lastDay = (campaign: Campaign) => new Date(new Date(campaign.endsAt).getTime() - 1);

function rulesFor(campaign: Campaign): { title: string; text: string }[] {
  const settings = campaign.settings ?? {};
  const end = lastDay(campaign).toLocaleDateString("es-AR", { day: "numeric", month: "long" });
  return [
    settings.requireRegistration === true
      ? { title: "Registro una sola vez", text: "Antes del primer toque la persona deja su nombre, DNI y celular. Después ya no se le vuelve a pedir." }
      : { title: "Sin registro obligatorio", text: "Se puede hacer un toque sin dejar datos." },
    settings.alwaysWin === true
      ? { title: "Siempre gana", text: "Cada toque entrega un premio mientras haya stock disponible ese día." }
      : { title: "Puede no haber premio", text: "Algunos toques terminan sin premio." },
    { title: "No repite", text: "Cada persona puede hacer un solo toque por esfera. Si vuelve a escanear la misma, ve el resultado que ya tuvo; en esferas distintas recibe premios distintos mientras queden." },
    settings.autoPaceStock === true
      ? { title: `Stock repartido hasta el ${end}`, text: "El sistema divide lo que queda de cada premio entre los días que faltan, para que no se agote antes. Si un premio tiene «Tope por día», manda ese número." }
      : { title: "Stock sin reparto automático", text: "Los premios se entregan hasta agotar stock, salvo los que tienen «Tope por día»." },
    settings.couponsValidUntilCampaignEnd === true
      ? { title: `Cupones válidos hasta el ${end}`, text: "Cada premio genera un cupón que se retira en los locales indicados, una sola vez, hasta el último día de la campaña." }
      : { title: "Cupones válidos por 7 días", text: "Cada premio genera un cupón que se retira en los locales indicados, una sola vez, dentro de los 7 días." },
  ];
}

export function CampaignSection({ shopping, shoppingName }: { shopping: string; shoppingName: string }) {
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<Campaign | null>(null);
  const confirmRef = useRef<HTMLDialogElement>(null);
  const { toast, notify } = useToast();

  useEffect(() => { setFormError(""); setErrors({}); }, [draft]);
  const load = useCallback(async () => {
    try { setError(""); setCampaigns((await api<{ campaigns: Campaign[] }>(`/api/admin/campaigns?shoppingSlug=${shopping}`)).campaigns); }
    catch (cause) { setError(errorText(cause, "No pudimos cargar la campaña.")); }
  }, [shopping]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { const dialog = confirmRef.current; if (!dialog) return; if (confirming && !dialog.open) dialog.showModal(); if (!confirming && dialog.open) dialog.close(); }, [confirming]);

  const main = campaigns?.find((item) => item.status === "ACTIVE") ?? campaigns?.[0];
  const others = (campaigns ?? []).filter((item) => item.id !== main?.id);
  const now = Date.now();

  async function patch(campaign: Campaign, body: Record<string, unknown>, done: string) {
    setBusy(true); setError("");
    try { await api(`/api/admin/campaigns/${campaign.id}`, { method: "PATCH", body: JSON.stringify({ shoppingSlug: shopping, ...body }) }); notify(done); await load(); return true; }
    catch (cause) { setError(errorText(cause, "No pudimos guardar el cambio.")); return false; }
    finally { setBusy(false); }
  }
  async function changeStatus(campaign: Campaign) {
    const pausing = campaign.status === "ACTIVE";
    await patch(campaign, { status: pausing ? "PAUSED" : "ACTIVE" }, pausing ? "Campaña pausada. Los carteles no entregan premios hasta que la actives." : "Campaña activa. Los carteles ya entregan premios.");
    setConfirming(null);
  }
  const openEdit = (campaign: Campaign) => { setErrors({}); setFormError(""); setDraft({ id: campaign.id, name: campaign.name, startsAt: toInput(campaign.startsAt), endsAt: toInput(campaign.endsAt), rulesUrl: campaign.rulesUrl ?? "" }); };
  const openNew = () => { setErrors({}); setFormError(""); setDraft({ id: null, name: "", startsAt: toInput(new Date()), endsAt: toInput(new Date(Date.now() + 30 * 86400000)), rulesUrl: "" }); };

  async function save() {
    if (!draft) return;
    const found: Errors = {};
    const name = draft.name.trim();
    const rulesUrl = draft.rulesUrl.trim();
    if (name.length < 2) found.name = "Escribí el nombre de la campaña.";
    if (!draft.startsAt) found.startsAt = "Elegí el día y la hora de inicio.";
    if (!draft.endsAt) found.endsAt = "Elegí el día y la hora de cierre.";
    if (draft.startsAt && draft.endsAt && new Date(draft.startsAt) >= new Date(draft.endsAt)) found.endsAt = "El cierre tiene que ser posterior al inicio.";
    if (rulesUrl && !/^https?:\/\/\S+\.\S+/.test(rulesUrl)) found.rulesUrl = "Pegá la dirección completa, empezando con https://";
    setErrors(found);
    if (Object.keys(found).length) { setFormError("Revisá los campos marcados."); return; }
    setBusy(true); setFormError("");
    try {
      const dates = { startsAt: new Date(draft.startsAt).toISOString(), endsAt: new Date(draft.endsAt).toISOString() };
      if (draft.id) await api(`/api/admin/campaigns/${draft.id}`, { method: "PATCH", body: JSON.stringify({ shoppingSlug: shopping, name, ...dates, rulesUrl: rulesUrl || null }) });
      else await api("/api/admin/campaigns", { method: "POST", body: JSON.stringify({ shoppingSlug: shopping, name, slug: `${toWebId(name)}-${Date.now().toString(36)}`, status: "DRAFT", ...dates, ...(rulesUrl ? { rulesUrl } : {}) }) });
      notify(draft.id ? "Guardamos los datos de la campaña." : "Campaña creada como borrador. Activala cuando esté lista.");
      setDraft(null); await load();
    } catch (cause) {
      if (cause instanceof ApiError) setErrors((current) => ({ ...current, ...cause.fields }));
      setFormError(errorText(cause, "No pudimos guardar la campaña."));
    } finally { setBusy(false); }
  }

  const phase = (campaign: Campaign) => campaign.status !== "ACTIVE" ? "Mientras no esté activa, los carteles no entregan premios." : new Date(campaign.startsAt).getTime() > now ? `Empieza el ${longDay(campaign.startsAt)}.` : new Date(campaign.endsAt).getTime() <= now ? "La fecha de cierre ya pasó." : `En curso: termina el ${longDay(lastDay(campaign))}.`;

  return <>
    <PageIntro title="Campaña" description={`Fechas, estado y reglas del juego en ${shoppingName}.`} />
    <ErrorNote message={error} onRetry={() => void load()} />
    {campaigns === null && !error && <div className="loading" role="status">Cargando campaña…</div>}
    {campaigns !== null && !main && <section className="panel"><EmptyState title="Este shopping todavía no tiene campañas" hint="Creá la primera para poder cargar premios y carteles." action={<button type="button" className="primary" onClick={openNew}>＋ Crear campaña</button>} /></section>}
    {main && <>
      <section className="panel adm-campaign">
        <div className="adm-campaign-head">
          <div><span className={main.status === "ACTIVE" ? "adm-status on big" : "adm-status big"}><i aria-hidden="true" />{main.status === "ACTIVE" ? "Activa" : campaignStatusLabel(main.status)}</span><h3>{main.name}</h3><p>{phase(main)}</p></div>
          <div className="adm-campaign-actions"><button type="button" className="secondary" onClick={() => openEdit(main)}>Editar fechas y datos</button><button type="button" className={main.status === "ACTIVE" ? "secondary adm-danger" : "primary"} onClick={() => setConfirming(main)}>{main.status === "ACTIVE" ? "Pausar campaña" : "Activar campaña"}</button></div>
        </div>
        <dl className="adm-facts">
          <div><dt>Empieza</dt><dd>{longDay(main.startsAt)}</dd></div>
          <div><dt>Termina</dt><dd>{longDay(lastDay(main))}</dd></div>
          <div><dt>Carteles</dt><dd>{formatNumber(main._count?.cards ?? 0)}</dd></div>
          <div><dt>Premios distintos</dt><dd>{formatNumber(main._count?.prizes ?? 0)}</dd></div>
          <div><dt>Toques hasta hoy</dt><dd>{formatNumber(main._count?.participations ?? 0)}</dd></div>
          <div><dt>Bases y condiciones</dt><dd>{main.rulesUrl ? <a href={main.rulesUrl} target="_blank" rel="noreferrer">Abrir las bases ↗</a> : <span className="adm-warn-text">Falta cargar el enlace</span>}</dd></div>
        </dl>
      </section>
      <section className="panel">
        <div className="panel-head"><h2>Cómo funciona el juego</h2></div>
        <p className="pending-note">Estas reglas ya están configuradas para la campaña. Se muestran para consulta; si hay que cambiar alguna, pedilo al equipo técnico.</p>
        <ul className="adm-rules">{rulesFor(main).map((rule) => <li key={rule.title}><b>{rule.title}</b><span>{rule.text}</span></li>)}</ul>
      </section>
      <details className="panel adm-advanced-block">
        <summary>Otras campañas y opciones avanzadas</summary>
        <p className="pending-note">Solo puede haber una campaña activa por shopping: al activar otra, la actual se pausa.</p>
        <div className="adm-other-list">
          {others.length === 0 && <p className="adm-help">No hay otras campañas en este shopping.</p>}
          {others.map((item) => <div className="list-row" key={item.id}><div><b>{item.name}</b><small>{campaignStatusLabel(item.status)} · {longDay(item.startsAt)} al {longDay(lastDay(item))} · {item._count?.prizes ?? 0} premios</small></div><div className="row-actions"><button type="button" className="secondary adm-small" onClick={() => openEdit(item)}>Editar</button><button type="button" className="secondary adm-small" onClick={() => setConfirming(item)}>{item.status === "ACTIVE" ? "Pausar" : "Activar"}</button></div></div>)}
        </div>
        <button type="button" className="secondary" onClick={openNew}>＋ Crear otra campaña</button>
        <div className="adm-completion"><h3>Recompensa por completar el recorrido</h3><CampaignCompletionConfigForm shopping={shopping} campaignName={main.name} settings={main.settings} onSave={(body) => void patch(main, Object.fromEntries(Object.entries(body as Record<string, unknown>).filter(([key]) => key !== "shoppingSlug")), "Guardamos la recompensa por recorrido.")} /></div>
      </details>
    </>}

    <dialog ref={confirmRef} className="adm-confirm" aria-labelledby="adm-confirm-title" onCancel={(event) => { event.preventDefault(); if (!busy) setConfirming(null); }}>
      {confirming && <>
        <h2 id="adm-confirm-title">{confirming.status === "ACTIVE" ? "¿Pausar la campaña?" : "¿Activar la campaña?"}</h2>
        <p>{confirming.status === "ACTIVE" ? `Mientras «${confirming.name}» esté pausada, quien escanee un cartel no va a poder hacer su toque ni ganar premios. Los cupones ya entregados se siguen pudiendo canjear. Podés volver a activarla cuando quieras.` : `«${confirming.name}» va a empezar a entregar premios en los carteles${campaigns?.some((item) => item.status === "ACTIVE" && item.id !== confirming.id) ? ", y la campaña que está activa ahora se va a pausar" : ""}.`}</p>
        <div><button type="button" className="secondary" onClick={() => setConfirming(null)} disabled={busy} autoFocus>Cancelar</button><button type="button" className={confirming.status === "ACTIVE" ? "primary adm-danger-solid" : "primary"} onClick={() => void changeStatus(confirming)} disabled={busy}>{busy ? "Guardando…" : confirming.status === "ACTIVE" ? "Sí, pausar" : "Sí, activar"}</button></div>
      </>}
    </dialog>

    <SidePanel open={Boolean(draft)} title={draft?.id ? "Editar campaña" : "Crear campaña"} description={draft?.id ? "Los cambios de fechas se aplican en el momento." : "Se crea como borrador: no entrega premios hasta que la actives."} onClose={() => setDraft(null)} onSubmit={() => void save()} submitLabel={draft?.id ? "Guardar cambios" : "Crear campaña"} busy={busy} error={formError}>
      {draft && <>
        <FormField label="Nombre de la campaña" error={errors.name}>{(props) => <input {...props} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} maxLength={120} required />}</FormField>
        <div className="adm-field-row">
          <FormField label="Empieza" help="Día y hora desde la que los carteles entregan premios." error={errors.startsAt}>{(props) => <input {...props} type="datetime-local" value={draft.startsAt} onChange={(event) => setDraft({ ...draft, startsAt: event.target.value })} required />}</FormField>
          <FormField label="Termina" help="Para que el último día sea el 24, poné el 25 a las 00:00." error={errors.endsAt}>{(props) => <input {...props} type="datetime-local" value={draft.endsAt} onChange={(event) => setDraft({ ...draft, endsAt: event.target.value })} required />}</FormField>
        </div>
        <FormField label="Enlace a las bases y condiciones" optional help="La dirección de la página o el PDF con las bases. Se muestra a los participantes." error={errors.rulesUrl}>{(props) => <input {...props} type="url" value={draft.rulesUrl} onChange={(event) => setDraft({ ...draft, rulesUrl: event.target.value })} placeholder="https://…" maxLength={500} />}</FormField>
      </>}
    </SidePanel>
    {toast}
  </>;
}
