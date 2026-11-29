"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { CheckList, EmptyState, ErrorNote, FormField, PageIntro, SearchBox, SidePanel, StatusBadge, api, errorText, matches, toWebId, useToast } from "./ui";

type Campaign = { id: string; name: string };
type Location = { id: string; slug: string; name: string; sector: string | null; active: boolean; campaign: { id: string; name: string } | null; _count: { events: number } };
type Merchant = { id: string; slug: string; name: string; sector: string | null; active: boolean; users?: { user: { id: string; name: string; email: string; active: boolean } }[]; prizes: { prizeId: string }[]; _count: { users: number; prizes: number; redemptions: number } };
type User = { id: string; name: string; email: string; active: boolean };
type Prize = { id: string; name: string; campaign?: { name: string } };
const NO_ASSIGNED_USERS: NonNullable<Merchant["users"]> = [];

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store", headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Error ${response.status}`);
  return data as T;
}

export function LocationsManager({ shopping, campaigns }: { shopping: string; campaigns: Campaign[] }) {
  const [locations, setLocations] = useState<Location[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    try { setError(""); setLocations((await call<{ locations: Location[] }>(`/api/admin/locations?shoppingSlug=${shopping}`)).locations); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudieron cargar las ubicaciones."); }
  }, [shopping]);
  useEffect(() => { void load(); }, [load]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    const data = new FormData(event.currentTarget);
    try {
      await call("/api/admin/locations", { method: "POST", body: JSON.stringify({ shoppingSlug: shopping, slug: data.get("slug"), name: data.get("name"), sector: data.get("sector") || null, campaignId: data.get("campaignId") || null }) });
      event.currentTarget.reset(); setNotice("Ubicación registrada. Ya podés crear un enlace NFC o QR con su slug."); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo guardar la ubicación."); }
    finally { setBusy(false); }
  }
  async function toggle(location: Location) {
    setBusy(true); setError(""); setNotice("");
    try { await call(`/api/admin/locations/${location.id}`, { method: "PATCH", body: JSON.stringify({ shoppingSlug: shopping, active: !location.active }) }); setNotice(`Ubicación ${location.active ? "desactivada" : "activada"}.`); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo actualizar la ubicación."); }
    finally { setBusy(false); }
  }
  return <>
    <section className="panel"><h2>Nueva ubicación NFC / QR</h2><p className="pending-note">Cada ubicación tiene una dirección pública propia. El QR no contiene permisos; solo identifica el shopping y el cartel.</p><form onSubmit={save}><div className="form-grid"><label>Slug del enlace<input name="slug" required minLength={2} maxLength={80} pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="patio-central"/></label><label>Nombre visible<input name="name" required minLength={2} maxLength={120} placeholder="Patio central"/></label><label>Sector<input name="sector" maxLength={120} placeholder="Planta baja"/></label><label>Campaña<select name="campaignId" defaultValue=""><option value="">Usar campaña vigente automáticamente</option>{campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}</select></label></div><button className="primary" disabled={busy}>{busy ? "Guardando…" : "Registrar ubicación"}</button></form>{error && <p role="alert" className="error-text">{error}</p>}{notice && <p role="status" className="success-text">{notice}</p>}</section>
    <section className="panel"><h2>Ubicaciones de {({ centenario: "Centenario Shopping", uniplaza: "UniPlaza Shopping", sarmiento: "Sarmiento Shopping" } as Record<string, string>)[shopping] ?? shopping}</h2>{!locations.length ? <p className="empty">Todavía no hay ubicaciones.</p> : locations.map((item) => <article className="list-row" key={item.id}><div><b>{item.name}</b><small>/{item.slug} · {item.sector || "Sin sector"} · {item.campaign?.name || "Campaña vigente"} · {item._count.events} visitas registradas</small><small>Ruta pública: /nfc/{shopping}/{item.slug}</small></div><div className="row-actions">{item.active && <a className="secondary" href={`/api/admin/locations/${item.id}/qr?shoppingSlug=${shopping}`}>Descargar QR SVG</a>}<span className={`badge ${item.active ? "on" : ""}`}>{item.active ? "Activa" : "Pausada"}</span><button className="secondary" disabled={busy} onClick={() => void toggle(item)}>{item.active ? "Desactivar" : "Activar"}</button></div></article>)}</section>
  </>;
}

type MerchantDraft = { id: string | null; name: string; sector: string; prizeIds: string[]; userIds: string[] };

export function MerchantsManager({ shopping, canAssignUsers }: { shopping: string; canAssignUsers: boolean }) {
  const [merchants, setMerchants] = useState<Merchant[] | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [prizes, setPrizes] = useState<Prize[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [onlyActive, setOnlyActive] = useState(false);
  const [draft, setDraft] = useState<MerchantDraft | null>(null);
  const [nameError, setNameError] = useState("");
  const [formError, setFormError] = useState("");
  const { toast, notify } = useToast();
  useEffect(() => { setFormError(""); setNameError(""); }, [draft]);
  const load = useCallback(async () => {
    try {
      setError("");
      const [merchantData, userData, prizeData] = await Promise.all([
        api<{ merchants: Merchant[] }>(`/api/admin/merchants?shoppingSlug=${shopping}`),
        canAssignUsers ? api<{ users: User[] }>(`/api/admin/merchant-validators?shoppingSlug=${shopping}`) : Promise.resolve({ users: [] as User[] }),
        api<{ prizes: Prize[] }>(`/api/admin/prizes?shoppingSlug=${shopping}`),
      ]);
      setMerchants(merchantData.merchants); setUsers(userData.users); setPrizes(prizeData.prizes);
    } catch (cause) { setError(errorText(cause, "No pudimos cargar los comercios.")); }
  }, [shopping, canAssignUsers]);
  useEffect(() => { void load(); }, [load]);

  const all = merchants ?? [];
  const visible = all.filter((merchant) => (!onlyActive || merchant.active) && (!query.trim() || matches(merchant.name, query) || matches(merchant.sector, query)));
  const editing = draft?.id ? all.find((merchant) => merchant.id === draft.id) : undefined;
  const openNew = () => { setNameError(""); setFormError(""); setDraft({ id: null, name: "", sector: "", prizeIds: [], userIds: [] }); };
  const openEdit = (merchant: Merchant) => { setNameError(""); setFormError(""); setDraft({ id: merchant.id, name: merchant.name, sector: merchant.sector ?? "", prizeIds: merchant.prizes.map(({ prizeId }) => prizeId), userIds: (merchant.users ?? NO_ASSIGNED_USERS).map(({ user }) => user.id) }); };
  const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id));

  async function save() {
    if (!draft) return;
    const name = draft.name.trim();
    if (name.length < 2) { setNameError("Escribí el nombre del comercio."); setFormError("Revisá los campos marcados."); return; }
    setNameError(""); setFormError(""); setBusy(true);
    try {
      let merchantId = draft.id;
      if (editing) {
        if (name !== editing.name || (draft.sector.trim() || null) !== (editing.sector ?? null)) await api(`/api/admin/merchants/${editing.id}`, { method: "PATCH", body: JSON.stringify({ shoppingSlug: shopping, name, sector: draft.sector.trim() || null }) });
      } else {
        // La dirección interna del comercio se arma sola a partir del nombre.
        const base = toWebId(name) || "comercio";
        const taken = new Set(all.map((merchant) => merchant.slug));
        let slug = base; for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
        merchantId = (await api<{ merchant: { id: string } }>("/api/admin/merchants", { method: "POST", body: JSON.stringify({ shoppingSlug: shopping, slug, name, sector: draft.sector.trim() || null }) })).merchant.id;
      }
      const previousPrizes = editing ? editing.prizes.map(({ prizeId }) => prizeId) : [];
      const previousUsers = editing ? (editing.users ?? NO_ASSIGNED_USERS).map(({ user }) => user.id) : [];
      if ((!editing || editing.active) && !sameSet(previousPrizes, draft.prizeIds)) await api(`/api/admin/merchants/${merchantId}/prizes`, { method: "PUT", body: JSON.stringify({ shoppingSlug: shopping, prizeIds: draft.prizeIds }) });
      if (canAssignUsers && (!editing || editing.active) && !sameSet(previousUsers, draft.userIds)) await api(`/api/admin/merchants/${merchantId}/users`, { method: "PUT", body: JSON.stringify({ shoppingSlug: shopping, userIds: draft.userIds }) });
      notify(editing ? `Guardamos los cambios de «${name}».` : `Comercio «${name}» agregado.`);
      setDraft(null); await load();
    } catch (cause) { setFormError(errorText(cause, "No pudimos guardar el comercio.")); await load(); }
    finally { setBusy(false); }
  }
  async function toggle(merchant: Merchant) {
    setBusy(true); setError("");
    try { await api(`/api/admin/merchants/${merchant.id}`, { method: "PATCH", body: JSON.stringify({ shoppingSlug: shopping, active: !merchant.active }) }); notify(merchant.active ? `«${merchant.name}» quedó pausado: no puede validar canjes.` : `«${merchant.name}» está activo otra vez.`); await load(); }
    catch (cause) { setError(errorText(cause, "No pudimos actualizar el comercio.")); }
    finally { setBusy(false); }
  }

  return <>
    <PageIntro title="Comercios" description="Los locales que entregan premios. Cada uno valida los cupones de sus clientes desde el portal de comercios." action={<button type="button" className="primary" onClick={openNew}>＋ Agregar comercio</button>} />
    <ErrorNote message={error} onRetry={() => void load()} />
    {merchants === null && !error && <div className="loading" role="status">Cargando comercios…</div>}
    {merchants !== null && <section className="panel adm-list">
      <div className="adm-toolbar">
        <SearchBox value={query} onChange={setQuery} label="Buscar comercio" placeholder="Buscar por nombre o rubro…" />
        <label className="adm-check inline"><input type="checkbox" checked={onlyActive} onChange={(event) => setOnlyActive(event.target.checked)} /><span>Solo activos</span></label>
        <span className="adm-count" aria-live="polite">{visible.length === all.length ? (all.length === 1 ? "1 comercio" : `${all.length} comercios`) : `${visible.length} de ${all.length} comercios`}</span>
      </div>
      {all.length === 0 ? <EmptyState title="Todavía no hay comercios cargados" hint="Agregá los locales que van a entregar premios." action={<button type="button" className="primary" onClick={openNew}>＋ Agregar comercio</button>} />
        : visible.length === 0 ? <EmptyState title="Ningún comercio coincide con la búsqueda" hint="Probá con otra palabra o quitá el filtro." />
        : <div className="table-wrap adm-table" role="region" aria-label="Lista de comercios" tabIndex={0}><table>
          <thead><tr><th scope="col">Comercio</th><th scope="col">Premios que entrega</th><th scope="col">Canjes</th>{canAssignUsers && <th scope="col">Cuentas</th>}<th scope="col">Estado</th><th scope="col"><span className="adm-sr">Acciones</span></th></tr></thead>
          <tbody>{visible.map((merchant) => <tr key={merchant.id} className={merchant.active ? undefined : "adm-row-off"}>
            <th scope="row" className="adm-cell-main"><b>{merchant.name}</b><small>{merchant.sector || "Sin rubro cargado"}</small></th>
            <td className="adm-cell-num">{merchant._count.prizes === 0 ? <span className="adm-warn-text">Ninguno</span> : merchant._count.prizes}</td>
            <td className="adm-cell-num">{merchant._count.redemptions}</td>
            {canAssignUsers && <td className="adm-cell-num">{merchant._count.users === 0 ? <span className="adm-warn-text">Sin cuenta</span> : merchant._count.users}</td>}
            <td><StatusBadge on={merchant.active} /></td>
            <td className="adm-actions"><button type="button" className="secondary adm-small" onClick={() => openEdit(merchant)}>Editar</button><button type="button" className="secondary adm-small" disabled={busy} onClick={() => void toggle(merchant)}>{merchant.active ? "Pausar" : "Activar"}</button></td>
          </tr>)}</tbody>
        </table></div>}
    </section>}

    <SidePanel open={Boolean(draft)} title={draft?.id ? "Editar comercio" : "Agregar comercio"} onClose={() => setDraft(null)} onSubmit={() => void save()} submitLabel={draft?.id ? "Guardar cambios" : "Agregar comercio"} busy={busy} error={formError}>
      {draft && <>
        <FormField label="Nombre del comercio" help="Como figura en el cartel del local." error={nameError}>{(props) => <input {...props} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} maxLength={120} autoFocus required />}</FormField>
        <FormField label="Rubro o ubicación" optional help="Ej.: Gastronomía · Planta baja. Ayuda a encontrarlo en la lista.">{(props) => <input {...props} value={draft.sector} onChange={(event) => setDraft({ ...draft, sector: event.target.value })} maxLength={120} />}</FormField>
        {editing && !editing.active ? <p className="adm-help">Este comercio está pausado. Activalo desde la lista para cambiar sus premios o cuentas.</p> : <>
          <CheckList legend="Premios que entrega" searchLabel="Buscar premio" help="Los cupones de estos premios se pueden canjear en este local." options={prizes.map((prize) => ({ id: prize.id, label: prize.name, note: prize.campaign?.name }))} selected={draft.prizeIds} onChange={(prizeIds) => setDraft({ ...draft, prizeIds })} emptyText="Todavía no hay premios cargados. Agregalos en la sección Premios." />
          {canAssignUsers ? <CheckList legend="Cuentas que validan canjes" searchLabel="Buscar cuenta" help="Las personas del local que ingresan al portal de comercios." options={users.map((user) => ({ id: user.id, label: user.name, note: user.email }))} selected={draft.userIds} onChange={(userIds) => setDraft({ ...draft, userIds })} emptyText="No hay cuentas de comercio para este shopping. Se crean en la sección Usuarios." />
            : <p className="adm-help">Las cuentas de acceso de cada comercio las asigna el administrador general.</p>}
        </>}
      </>}
    </SidePanel>
    {toast}
  </>;
}
