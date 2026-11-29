"use client";

// Premios: lista con edición rápida de stock, tope por día y estado, y panel lateral para crear o editar.
import { useCallback, useEffect, useMemo, useState } from "react";
import { ApiError, CheckList, EmptyState, ErrorNote, FormField, PageIntro, SearchBox, SidePanel, StatusBadge, api, errorText, formatNumber, matches, useToast } from "./ui";

type Prize = {
  id: string; name: string; description?: string | null; remainingStock: number; totalStock: number; active: boolean; weight: number; dailyLimit?: number | null;
  campaignId: string; campaign?: { name: string; status: string }; merchants?: { merchantId: string; merchant: { name: string; active: boolean } }[];
};
type Campaign = { id: string; name: string; status: string; startsAt: string; endsAt: string };
type Merchant = { id: string; name: string; sector: string | null; active: boolean };
type Draft = { id: string | null; campaignId: string; name: string; description: string; stock: string; dailyLimit: string; merchantIds: string[]; weight: number; active: boolean };
type Errors = Partial<Record<"name" | "description" | "stock" | "dailyLimit" | "campaignId", string>>;

const CHANCES = [{ value: 1, label: "Normal: igual que los demás premios" }, { value: 2, label: "Alta: sale el doble de veces" }, { value: 3, label: "Muy alta: sale el triple de veces" }];
const wholeNumber = (text: string) => (/^\d{1,7}$/.test(text.trim()) ? Number(text.trim()) : null);
/** Último día de la campaña en palabras ("24 de diciembre"), en hora de Argentina. */
const lastDayLabel = (campaign?: Campaign) => (campaign ? new Date(new Date(campaign.endsAt).getTime() - 1).toLocaleDateString("es-AR", { day: "numeric", month: "long", timeZone: "America/Argentina/Buenos_Aires" }) : "final de la campaña");
const merchantSummary = (prize: Prize) => {
  const names = (prize.merchants ?? []).map(({ merchant }) => merchant.name);
  if (!names.length) return "Sin locales asignados";
  return names.length <= 2 ? names.join(" y ") : `${names.slice(0, 2).join(", ")} y ${names.length - 2} más`;
};

export function PrizesSection({ shopping, shoppingName }: { shopping: string; shoppingName: string }) {
  const [prizes, setPrizes] = useState<Prize[] | null>(null);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [merchants, setMerchants] = useState<Merchant[]>([]);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [campaignFilter, setCampaignFilter] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const { toast, notify } = useToast();

  // Al corregir un dato se borran los avisos; se vuelven a revisar al guardar.
  useEffect(() => { setFormError(""); setErrors({}); }, [draft]);

  const load = useCallback(async () => {
    try {
      setError("");
      const [prizeData, campaignData, merchantData] = await Promise.all([
        api<{ prizes: Prize[] }>(`/api/admin/prizes?shoppingSlug=${shopping}`),
        api<{ campaigns: Campaign[] }>(`/api/admin/campaigns?shoppingSlug=${shopping}`),
        api<{ merchants: Merchant[] }>(`/api/admin/merchants?shoppingSlug=${shopping}`),
      ]);
      setPrizes(prizeData.prizes); setCampaigns(campaignData.campaigns); setMerchants(merchantData.merchants);
    } catch (cause) { setError(errorText(cause, "No pudimos cargar los premios.")); }
  }, [shopping]);
  useEffect(() => { void load(); }, [load]);

  const currentCampaign = useMemo(() => campaigns.find((item) => item.status === "ACTIVE") ?? campaigns[0], [campaigns]);
  const shownCampaignId = campaignFilter || currentCampaign?.id || "";
  const shownCampaign = campaigns.find((item) => item.id === shownCampaignId);
  const visible = (prizes ?? []).filter((prize) => (!shownCampaignId || prize.campaignId === shownCampaignId) && (!query.trim() || matches(prize.name, query)));
  const inCampaign = (prizes ?? []).filter((prize) => !shownCampaignId || prize.campaignId === shownCampaignId);
  const activeMerchants = merchants.filter((merchant) => merchant.active);

  const openNew = () => { setErrors({}); setFormError(""); setDraft({ id: null, campaignId: shownCampaignId, name: "", description: "", stock: "", dailyLimit: "", merchantIds: [], weight: 1, active: true }); };
  const openEdit = (prize: Prize) => { setErrors({}); setFormError(""); setDraft({ id: prize.id, campaignId: prize.campaignId, name: prize.name, description: prize.description ?? "", stock: String(prize.totalStock), dailyLimit: prize.dailyLimit ? String(prize.dailyLimit) : "", merchantIds: (prize.merchants ?? []).map(({ merchantId }) => merchantId), weight: prize.weight, active: prize.active }); };
  const editing = draft?.id ? prizes?.find((prize) => prize.id === draft.id) : undefined;

  async function save() {
    if (!draft) return;
    const found: Errors = {};
    const name = draft.name.trim();
    const stock = wholeNumber(draft.stock);
    const dailyLimit = draft.dailyLimit.trim() ? wholeNumber(draft.dailyLimit) : null;
    const delivered = editing ? editing.totalStock - editing.remainingStock : 0;
    if (name.length < 2) found.name = "Escribí el nombre del premio (al menos 2 letras).";
    if (draft.description.length > 1000) found.description = "La descripción es muy larga (máximo 1000 caracteres).";
    if (stock === null) found.stock = "Escribí cuántas unidades hay en total, en números. Por ejemplo: 50.";
    else if (editing && stock < delivered) found.stock = `Ya se entregaron ${formatNumber(delivered)}: el stock total no puede ser menor.`;
    if (draft.dailyLimit.trim() && (dailyLimit === null || dailyLimit < 1)) found.dailyLimit = "Escribí un número mayor que cero o dejalo vacío.";
    if (!draft.campaignId) found.campaignId = "Elegí la campaña del premio.";
    setErrors(found);
    if (Object.keys(found).length) { setFormError("Revisá los campos marcados en rojo."); return; }
    setBusy(true); setFormError("");
    try {
      if (editing) {
        const delta = stock! - editing.totalStock;
        await api(`/api/admin/prizes/${editing.id}`, { method: "PATCH", body: JSON.stringify({ shoppingSlug: shopping, name, description: draft.description.trim() || null, dailyLimit, weight: draft.weight, active: draft.active, merchantIds: draft.merchantIds, ...(delta !== 0 ? { stockAdjustment: delta, stockReason: "Cambio de stock total desde el panel" } : {}) }) });
        notify(`Guardamos los cambios de «${name}».`);
      } else {
        await api("/api/admin/prizes", { method: "POST", body: JSON.stringify({ shoppingSlug: shopping, campaignId: draft.campaignId, name, description: draft.description.trim() || undefined, stock, weight: draft.weight, active: draft.active, maxPerPerson: 1, dailyLimit, merchantIds: draft.merchantIds }) });
        notify(`Premio «${name}» agregado.`);
      }
      setDraft(null); await load();
    } catch (cause) {
      if (cause instanceof ApiError) setErrors((current) => ({ ...current, ...cause.fields }));
      setFormError(errorText(cause, "No pudimos guardar el premio."));
    } finally { setBusy(false); }
  }

  async function toggle(prize: Prize) {
    try { await api(`/api/admin/prizes/${prize.id}`, { method: "PATCH", body: JSON.stringify({ shoppingSlug: shopping, active: !prize.active }) }); notify(prize.active ? `«${prize.name}» quedó pausado: no se entrega hasta que lo actives.` : `«${prize.name}» está activo otra vez.`); await load(); }
    catch (cause) { setError(errorText(cause, "No pudimos cambiar el estado del premio.")); }
  }

  const endLabel = lastDayLabel(shownCampaign);
  return <>
    <PageIntro title="Premios" description={`Lo que se puede ganar con cada toque en ${shoppingName}: cuántos hay, cuántos se entregan por día y en qué locales se retiran.`} action={<button type="button" className="primary" onClick={openNew} disabled={!campaigns.length}>＋ Agregar premio</button>} />
    <ErrorNote message={error} onRetry={() => void load()} />
    {prizes === null && !error && <div className="loading" role="status">Cargando premios…</div>}
    {prizes !== null && <section className="panel adm-list">
      <div className="adm-toolbar">
        {campaigns.length > 1 && <label className="adm-inline-select">Campaña<select value={shownCampaignId} onChange={(event) => setCampaignFilter(event.target.value)}>{campaigns.map((item) => <option key={item.id} value={item.id}>{item.name}{item.status === "ACTIVE" ? " (activa)" : ""}</option>)}</select></label>}
        {inCampaign.length > 6 && <SearchBox value={query} onChange={setQuery} label="Buscar premio" placeholder="Buscar premio…" />}
        <span className="adm-count">{inCampaign.length === 1 ? "1 premio" : `${inCampaign.length} premios`} · quedan {formatNumber(inCampaign.reduce((sum, prize) => sum + prize.remainingStock, 0))} unidades</span>
      </div>
      {!campaigns.length ? <EmptyState title="Primero hace falta una campaña" hint="Los premios pertenecen a una campaña. Creala en la sección Campaña." />
        : inCampaign.length === 0 ? <EmptyState title="Todavía no hay premios en esta campaña" hint="Agregá el primero: lleva menos de un minuto." action={<button type="button" className="primary" onClick={openNew}>＋ Agregar premio</button>} />
        : visible.length === 0 ? <EmptyState title="Ningún premio coincide con la búsqueda" />
        : <div className="table-wrap adm-table" role="region" aria-label="Lista de premios" tabIndex={0}><table>
          <thead><tr><th scope="col">Premio</th><th scope="col">Stock total</th><th scope="col">Tope por día</th><th scope="col">Entregados</th><th scope="col">Estado</th><th scope="col"><span className="adm-sr">Acciones</span></th></tr></thead>
          <tbody>{visible.map((prize) => <PrizeRow key={prize.id} prize={prize} shopping={shopping} endLabel={endLabel} onEdit={() => openEdit(prize)} onToggle={() => void toggle(prize)} onSaved={(text) => { notify(text); void load(); }} />)}</tbody>
        </table></div>}
      <p className="adm-footnote">Para cambiar el stock o el tope, escribí el número nuevo en la fila y tocá Guardar. Si el tope por día queda vacío, el sistema reparte el stock solo hasta el {endLabel}.</p>
    </section>}

    <SidePanel open={Boolean(draft)} title={draft?.id ? "Editar premio" : "Agregar premio"} description={draft?.id ? undefined : "Completá el nombre y el stock; lo demás es opcional."} onClose={() => setDraft(null)} onSubmit={() => void save()} submitLabel={draft?.id ? "Guardar cambios" : "Agregar premio"} busy={busy} error={formError}>
      {draft && <>
        <FormField label="Nombre del premio" help="Así lo ve la persona cuando gana. Ej.: Café de regalo." error={errors.name}>{(props) => <input {...props} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} maxLength={120} autoFocus required />}</FormField>
        <FormField label="Descripción" optional help="Condiciones en una línea. Ej.: Válido de lunes a jueves, un café por persona." error={errors.description}>{(props) => <textarea {...props} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} rows={3} maxLength={1000} />}</FormField>
        <div className="adm-field-row">
          <FormField label="Stock total" help={editing ? `Ya se entregaron ${formatNumber(editing.totalStock - editing.remainingStock)}; quedan ${formatNumber(editing.remainingStock)}.` : "Cuántas unidades hay para toda la campaña."} error={errors.stock}>{(props) => <input {...props} value={draft.stock} onChange={(event) => setDraft({ ...draft, stock: event.target.value })} inputMode="numeric" placeholder="Ej.: 50" required />}</FormField>
          <FormField label="Tope por día" optional help={`Si lo dejás vacío, el sistema reparte el stock solo hasta el ${lastDayLabel(campaigns.find((item) => item.id === draft.campaignId))}.`} error={errors.dailyLimit}>{(props) => <input {...props} value={draft.dailyLimit} onChange={(event) => setDraft({ ...draft, dailyLimit: event.target.value })} inputMode="numeric" placeholder="Automático" />}</FormField>
        </div>
        <CheckList legend="Locales donde se retira" help="Marcá los locales que entregan este premio. Solo esos van a poder validar el cupón." options={activeMerchants.map((merchant) => ({ id: merchant.id, label: merchant.name, note: merchant.sector ?? undefined }))} selected={draft.merchantIds} onChange={(merchantIds) => setDraft({ ...draft, merchantIds })} emptyText="Todavía no hay locales cargados. Podés agregarlos en la sección Comercios y volver después." />
        <details className="adm-more"><summary>Más opciones</summary><div className="adm-more-body">
          {!draft.id && campaigns.length > 1 && <FormField label="Campaña" error={errors.campaignId}>{(props) => <select {...props} value={draft.campaignId} onChange={(event) => setDraft({ ...draft, campaignId: event.target.value })}>{campaigns.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>}</FormField>}
          <FormField label="Probabilidad" help="Con qué frecuencia sale este premio frente a los demás.">{(props) => <select {...props} value={draft.weight} onChange={(event) => setDraft({ ...draft, weight: Number(event.target.value) })}>{CHANCES.map((chance) => <option key={chance.value} value={chance.value}>{chance.label}</option>)}{!CHANCES.some((chance) => chance.value === draft.weight) && <option value={draft.weight}>Personalizada ({draft.weight} veces la normal)</option>}</select>}</FormField>
          <label className="adm-check"><input type="checkbox" checked={draft.active} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} /><span>Premio activo<small>Si lo desmarcás, queda guardado pero no se entrega.</small></span></label>
        </div></details>
      </>}
    </SidePanel>
    {toast}
  </>;
}

function PrizeRow({ prize, shopping, endLabel, onEdit, onToggle, onSaved }: { prize: Prize; shopping: string; endLabel: string; onEdit: () => void; onToggle: () => void; onSaved: (text: string) => void }) {
  const [stock, setStock] = useState(String(prize.totalStock));
  const [limit, setLimit] = useState(prize.dailyLimit ? String(prize.dailyLimit) : "");
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => { setStock(String(prize.totalStock)); setLimit(prize.dailyLimit ? String(prize.dailyLimit) : ""); setProblem(""); }, [prize.totalStock, prize.dailyLimit]);
  const delivered = prize.totalStock - prize.remainingStock;
  const dirty = stock.trim() !== String(prize.totalStock) || limit.trim() !== (prize.dailyLimit ? String(prize.dailyLimit) : "");
  async function saveQuick() {
    const total = wholeNumber(stock);
    const cap = limit.trim() ? wholeNumber(limit) : null;
    if (total === null) { setProblem("El stock total tiene que ser un número."); return; }
    if (total < delivered) { setProblem(`Ya se entregaron ${formatNumber(delivered)}: el stock total no puede ser menor.`); return; }
    if (limit.trim() && (cap === null || cap < 1)) { setProblem("El tope por día tiene que ser un número mayor que cero, o quedar vacío."); return; }
    setSaving(true); setProblem("");
    try {
      const delta = total - prize.totalStock;
      await api(`/api/admin/prizes/${prize.id}`, { method: "PATCH", body: JSON.stringify({ shoppingSlug: shopping, dailyLimit: cap, ...(delta !== 0 ? { stockAdjustment: delta, stockReason: "Cambio de stock total desde el panel" } : {}) }) });
      onSaved(`Guardamos el stock y el tope de «${prize.name}».`);
    } catch (cause) { setProblem(errorText(cause, "No pudimos guardar.")); }
    finally { setSaving(false); }
  }
  return <tr className={prize.active ? undefined : "adm-row-off"}>
    <th scope="row" className="adm-cell-main"><b>{prize.name}</b>{prize.description && <small>{prize.description}</small>}<small className={(prize.merchants ?? []).length ? undefined : "adm-warn-text"}>Se retira en: {merchantSummary(prize)}</small>{problem && <small className="adm-field-error" role="alert">{problem}</small>}</th>
    <td><input className="adm-num" value={stock} onChange={(event) => { setStock(event.target.value); setProblem(""); }} inputMode="numeric" aria-label={`Stock total de ${prize.name}`} /><small>quedan {formatNumber(prize.remainingStock)}</small></td>
    <td><input className="adm-num" value={limit} onChange={(event) => { setLimit(event.target.value); setProblem(""); }} inputMode="numeric" placeholder="Automático" aria-label={`Tope por día de ${prize.name}`} title={`Vacío: el sistema reparte el stock hasta el ${endLabel}`} /><small>{prize.dailyLimit ? "por día" : "se reparte solo"}</small></td>
    <td className="adm-cell-num">{formatNumber(delivered)}</td>
    <td><StatusBadge on={prize.active} /></td>
    <td className="adm-actions">{dirty && <button type="button" className="primary adm-small" onClick={() => void saveQuick()} disabled={saving}>{saving ? "Guardando…" : "Guardar"}</button>}<button type="button" className="secondary adm-small" onClick={onEdit}>Editar</button><button type="button" className="secondary adm-small" onClick={onToggle}>{prize.active ? "Pausar" : "Activar"}</button></td>
  </tr>;
}
