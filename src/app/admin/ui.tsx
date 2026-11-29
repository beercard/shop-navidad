"use client";

// Piezas compartidas del panel: llamadas a la API, encabezado de sección, panel lateral, campos con ayuda y avisos.
import { ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";

export class ApiError extends Error {
  fields: Record<string, string>;
  constructor(message: string, fields: Record<string, string> = {}) { super(message); this.fields = fields; }
}

/** Llamada JSON a la API del panel. Los errores de validación llegan con el campo que falló. */
export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store", headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const fields: Record<string, string> = {};
    if (Array.isArray(payload.issues)) for (const issue of payload.issues as { path?: string }[]) if (issue.path) fields[issue.path] = "Revisá este dato.";
    const message = response.status === 401 ? "Tu sesión venció. Volvé a ingresar." : response.status === 403 ? "Tu cuenta no tiene permiso para hacer esto." : typeof payload.error === "string" && !/^[A-Z_]+$/.test(payload.error) ? payload.error : "No pudimos completar la operación. Probá de nuevo.";
    throw new ApiError(message, fields);
  }
  return payload as T;
}
export const errorText = (cause: unknown, fallback: string) => (cause instanceof Error && cause.message ? cause.message : fallback);

export const formatNumber = (value: number) => value.toLocaleString("es-AR");
export const formatDay = (value: string | Date) => new Date(value).toLocaleDateString("es-AR", { day: "numeric", month: "long", year: "numeric" });
export const formatDateTime = (value: string | Date) => new Date(value).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" });
/** Convierte un nombre en el identificador interno de la dirección web (sin acentos ni espacios). */
export const toWebId = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
/** Comparación de búsqueda sin acentos ni mayúsculas. */
export const matches = (text: string | null | undefined, query: string) => (text ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().includes(query.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim());

/** Aviso breve de éxito que se cierra solo. */
export function useToast() {
  const [message, setMessage] = useState("");
  useEffect(() => { if (!message) return; const timer = window.setTimeout(() => setMessage(""), 4500); return () => window.clearTimeout(timer); }, [message]);
  const toast = message ? <div className="adm-toast" role="status"><span aria-hidden="true">✓</span>{message}<button type="button" onClick={() => setMessage("")} aria-label="Cerrar aviso">×</button></div> : <div className="adm-sr" role="status" />;
  return { toast, notify: useCallback((text: string) => setMessage(text), []) };
}

export function PageIntro({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <div className="adm-intro"><div><h1>{title}</h1><p>{description}</p></div>{action && <div className="adm-intro-action">{action}</div>}</div>;
}
export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return message ? <div className="notice error" role="alert">{message}{onRetry && <button type="button" onClick={onRetry}>Reintentar</button>}</div> : null;
}
export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return <div className="adm-empty"><b>{title}</b>{hint && <p>{hint}</p>}{action}</div>;
}
export function StatusBadge({ on, onLabel = "Activo", offLabel = "Pausado" }: { on: boolean; onLabel?: string; offLabel?: string }) {
  return <span className={on ? "adm-status on" : "adm-status"}><i aria-hidden="true" />{on ? onLabel : offLabel}</span>;
}
export function SearchBox({ value, onChange, label, placeholder }: { value: string; onChange: (value: string) => void; label: string; placeholder?: string }) {
  return <label className="adm-search"><span className="adm-sr">{label}</span><input type="search" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder ?? label} /></label>;
}

/** Campo de formulario con etiqueta, ayuda en lenguaje simple y mensaje de error al lado del campo. */
export function FormField({ label, help, error, optional, children }: { label: string; help?: string; error?: string; optional?: boolean; children: (props: { id: string; "aria-describedby"?: string; "aria-invalid"?: boolean }) => ReactNode }) {
  const id = useId();
  const describedBy = [help ? `${id}-help` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined;
  return <div className={error ? "adm-field invalid" : "adm-field"}>
    <label htmlFor={id}>{label}{optional && <span className="adm-optional"> (opcional)</span>}</label>
    {children({ id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })}
    {help && <small id={`${id}-help`} className="adm-help">{help}</small>}
    {error && <small id={`${id}-error`} className="adm-field-error" role="alert">{error}</small>}
  </div>;
}

/** Panel lateral para formularios. Usa <dialog>: el foco queda adentro y Escape lo cierra. */
export function SidePanel({ title, description, open, onClose, onSubmit, submitLabel, busy, error, children }: { title: string; description?: string; open: boolean; onClose: () => void; onSubmit: () => void; submitLabel: string; busy?: boolean; error?: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return <dialog ref={ref} className="adm-panel" aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }} onClick={(event) => { if (event.target === ref.current && !busy) onClose(); }}>
    {open && <form className="adm-panel-form" noValidate onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
      <header className="adm-panel-head"><div><h2 id={titleId}>{title}</h2>{description && <p>{description}</p>}</div><button type="button" className="adm-panel-close" onClick={onClose} disabled={busy} aria-label="Cerrar">×</button></header>
      <div className="adm-panel-body">{children}</div>
      <footer className="adm-panel-foot">{error && <p className="adm-field-error" role="alert">{error}</p>}<div><button type="button" className="secondary" onClick={onClose} disabled={busy}>Cancelar</button><button type="submit" className="primary" disabled={busy}>{busy ? "Guardando…" : submitLabel}</button></div></footer>
    </form>}
  </dialog>;
}

/** Lista de casillas con buscador, para elegir locales. */
export function CheckList({ legend, help, options, selected, onChange, emptyText, searchLabel = "Buscar local" }: { legend: string; help?: string; searchLabel?: string; options: { id: string; label: string; note?: string }[]; selected: string[]; onChange: (ids: string[]) => void; emptyText: string }) {
  const [query, setQuery] = useState("");
  const visible = query.trim() ? options.filter((option) => matches(option.label, query)) : options;
  const toggle = (id: string, checked: boolean) => onChange(checked ? [...selected, id] : selected.filter((item) => item !== id));
  return <fieldset className="adm-checklist">
    <legend>{legend}</legend>
    {help && <p className="adm-help">{help}</p>}
    {options.length === 0 ? <p className="adm-help">{emptyText}</p> : <>
      <div className="adm-checklist-tools">
        {options.length > 8 && <SearchBox value={query} onChange={setQuery} label={searchLabel} placeholder={`${searchLabel}…`} />}
        <span className="adm-checklist-count" aria-live="polite">{selected.length === 0 ? "Ninguno elegido" : selected.length === 1 ? "1 elegido" : `${selected.length} elegidos`}</span>
        {options.length > 1 && <button type="button" className="adm-link" onClick={() => onChange(selected.length === options.length ? [] : options.map((option) => option.id))}>{selected.length === options.length ? "Quitar todos" : "Elegir todos"}</button>}
      </div>
      <div className="adm-checklist-items">{visible.map((option) => <label key={option.id}><input type="checkbox" checked={selected.includes(option.id)} onChange={(event) => toggle(option.id, event.target.checked)} /><span>{option.label}{option.note && <small> · {option.note}</small>}</span></label>)}{visible.length === 0 && <p className="adm-help">Nada coincide con la búsqueda.</p>}</div>
    </>}
  </fieldset>;
}
