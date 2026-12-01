"use client";

// Detalle de un participante: esferas que tocó, premio de cada una, de qué local es y si ya lo canjeó.
import { useEffect, useId, useRef, useState } from "react";
import { api, errorText, formatDateTime } from "./ui";

type Play = {
  id: string; playedAt: string; sphere: string; cardId: string; prize: string | null; merchants: string[];
  state: "none" | "pending" | "redeemed" | "expired" | "void"; expiresAt: string | null; redeemedAt: string | null; redeemedAtMerchant: string | null; redeemedBy: string | null;
};
type Detail = {
  participant: { id: string; name: string; phone: string | null; registered: boolean; createdAt: string; campaign: string | null };
  summary: { spheres: number; totalCards: number; prizes: number; redeemed: number; pending: number; repeatedMerchants: { merchant: string; count: number }[] };
  plays: Play[];
};
const STATE: Record<Play["state"], { label: string; tone: string }> = {
  none: { label: "Sin premio", tone: "muted" }, pending: { label: "Pendiente de canje", tone: "mid" }, redeemed: { label: "Canjeado", tone: "ok" },
  expired: { label: "Vencido", tone: "muted" }, void: { label: "Anulado", tone: "bad" },
};

export function ParticipantDetail({ shopping, participantKey, onClose }: { shopping: string; participantKey: string | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (participantKey && !dialog.open) dialog.showModal();
    if (!participantKey && dialog.open) dialog.close();
    if (!participantKey) return;
    let alive = true;
    setData(null); setError("");
    api<Detail>(`/api/admin/participants/${encodeURIComponent(participantKey)}?shoppingSlug=${encodeURIComponent(shopping)}`)
      .then((detail) => { if (alive) setData(detail); })
      .catch((cause) => { if (alive) setError(errorText(cause, "No pudimos cargar el detalle.")); });
    return () => { alive = false; };
  }, [participantKey, shopping]);

  const repeated = new Set(data?.summary.repeatedMerchants.map((item) => item.merchant));
  return <dialog ref={ref} className="adm-panel participant-detail" aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === ref.current) onClose(); }}>
    {participantKey && <div className="adm-panel-form">
      <header className="adm-panel-head"><div><h2 id={titleId}>{data?.participant.name ?? "Participante"}</h2>{data && <p>{[data.participant.id, data.participant.phone, `Registro ${formatDateTime(data.participant.createdAt)}`].filter(Boolean).join(" · ")}</p>}</div><button type="button" className="adm-panel-close" onClick={onClose} aria-label="Cerrar">×</button></header>
      <div className="adm-panel-body">
        {error && <div className="notice error" role="alert">{error}</div>}
        {!data && !error && <div className="loading" role="status">Cargando…</div>}
        {data && <>
          <div className="pd-stats">
            <div><b>{data.summary.spheres} / {data.summary.totalCards}</b><span>esferas tocadas</span></div>
            <div><b>{data.summary.prizes}</b><span>premios ganados</span></div>
            <div><b>{data.summary.redeemed}</b><span>canjeados</span></div>
            <div><b>{data.summary.pending}</b><span>pendientes</span></div>
          </div>
          {data.summary.repeatedMerchants.length > 0 && <p className="notice warn">Ganó más de un premio de {data.summary.repeatedMerchants.map((item) => `${item.merchant} (${item.count})`).join(", ")}.</p>}
          <ol className="pd-timeline">
            {data.plays.map((play, index) => <li key={play.id}>
              <div className="pd-when"><span className="pd-n">{index + 1}</span>{formatDateTime(play.playedAt)}</div>
              <div className="pd-what">
                <b>{play.sphere}</b><small>Esfera {play.cardId}</small>
                {play.prize ? <p className="pd-prize">{play.prize}{play.merchants.length > 0 && <span className={play.merchants.some((m) => repeated.has(m)) ? "pd-merchant repeated" : "pd-merchant"}>{play.merchants.join(" / ")}</span>}</p> : <p className="pd-prize muted">Sin premio</p>}
                {play.state === "redeemed" && <small>Canjeado en {play.redeemedAtMerchant ?? "el panel"}{play.redeemedAt ? ` el ${formatDateTime(play.redeemedAt)}` : ""}{play.redeemedBy ? ` · validó ${play.redeemedBy}` : ""}</small>}
                {play.state === "pending" && play.expiresAt && <small>Vence el {formatDateTime(play.expiresAt)}</small>}
              </div>
              {play.prize && <span className={`pd-state ${STATE[play.state].tone}`}>{STATE[play.state].label}</span>}
            </li>)}
          </ol>
          {!data.plays.length && <p className="pending-note">Se registró pero todavía no tocó ninguna esfera.</p>}
        </>}
      </div>
      <footer className="adm-panel-foot"><div><button type="button" className="secondary" onClick={onClose}>Cerrar</button></div></footer>
    </div>}
  </dialog>;
}
