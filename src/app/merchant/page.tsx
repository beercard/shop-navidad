"use client";

import { FormEvent, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type ReactNode } from "react";
import { AlertIcon, CheckIcon, ClockIcon, CloseIcon, EyeIcon, EyeOffIcon, GiftIcon, KeyboardIcon, ListIcon, LogoutIcon, ScanIcon, SpinnerIcon, StarIcon, StoreIcon, UserIcon, WifiOffIcon } from "./icons";
import { haptics } from "./haptics";
import { QrScanner } from "./qr-scanner";
import {
  ApiError, CODE_LENGTH, api, argentinaDate, canonicalCode, caretAfter, countBefore, dayKeyOf, dayLabel, formatTypedCode, hasConfusableChars,
  isSessionLost, rejectionFor, timeOnly, typedComplete, typedLength, whenText,
  type HistoryResponse, type HistoryRow, type MerchantSession, type Preview, type Redeemed, type Rejection,
} from "./portal";
import styles from "./merchant.module.css";

type Screen = "validate" | "history" | "prizes" | "account";
type MerchantPrize = { id: string; name: string; active: boolean; availableInGame: number; won: number; pending: number; redeemed: number; startsAt: string | null; shared: boolean; canAddStock: boolean };
type Range = "today" | "week" | "all";
type Flow =
  | { step: "idle" }
  | { step: "scan" }
  | { step: "checking"; code: string }
  | { step: "valid"; code: string; preview: Preview }
  | { step: "done"; result: Redeemed; firstName: string | null }
  | { step: "rejected"; code: string; rejection: Rejection };

const EMAIL_KEY = "merchant-portal:last-email";
const cx = (...names: Array<string | false | undefined>) => names.filter(Boolean).join(" ");
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function Notice({ kind, title, children }: { kind: "error" | "success" | "info"; title?: string; children: ReactNode }) {
  const Icon = kind === "success" ? CheckIcon : kind === "error" ? AlertIcon : ClockIcon;
  return <div className={styles.notice} data-kind={kind} role={kind === "error" ? "alert" : "status"}><Icon /><div>{title && <strong>{title}</strong>}{children}</div></div>;
}

/** Campo de contraseña con botón para verla: en el mostrador es más común equivocarse al tipear que tener a alguien mirando. */
function PasswordField({ label, value, onChange, autoComplete, hint, minLength }: { label: string; value: string; onChange: (value: string) => void; autoComplete: string; hint?: string; minLength?: number }) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const [caps, setCaps] = useState(false);
  return <div className={styles.field}>
    <label htmlFor={id}>{label}</label>
    <div className={styles.passwordWrap}>
      <input id={id} className={styles.input} type={visible ? "text" : "password"} autoComplete={autoComplete} autoCapitalize="none" autoCorrect="off" spellCheck={false} minLength={minLength} maxLength={200} value={value} required aria-describedby={hint || caps ? `${id}-hint` : undefined}
        onChange={(event) => onChange(event.target.value)} onKeyUp={(event) => setCaps(event.getModifierState("CapsLock"))} onBlur={() => setCaps(false)} />
      <button type="button" className={styles.reveal} aria-pressed={visible} aria-label={visible ? "Ocultar contraseña" : "Ver contraseña"} onClick={() => setVisible((current) => !current)}>{visible ? <EyeOffIcon /> : <EyeIcon />}<span aria-hidden="true">{visible ? "Ocultar" : "Ver"}</span></button>
    </div>
    {(hint || caps) && <p id={`${id}-hint`} className={styles.hint}>{caps ? <strong>Bloq Mayús está activado. </strong> : null}{hint}</p>}
  </div>;
}

function loginErrorText(error: unknown) {
  if (!(error instanceof ApiError)) return "No pudimos iniciar sesión. Probá de nuevo.";
  if (error.code === "INVALID_CREDENTIALS") return "El correo o la contraseña no coinciden. Revisá que el correo esté completo y fijate en las mayúsculas de la contraseña (podés tocar “Ver”).";
  if (error.code === "RATE_LIMITED") return "Hubo demasiados intentos seguidos. Esperá 15 minutos y probá otra vez, o pedile al shopping una contraseña nueva.";
  if (error.code === "VALIDATION_ERROR") return "Revisá el correo: tiene que estar completo, por ejemplo tulocal@shopping.toque.";
  if (error.code === "NETWORK") return "No hay conexión. Revisá el wifi o los datos y probá otra vez.";
  if (error.code === "FORBIDDEN") return "Esta cuenta no tiene un local asignado para validar premios. Pedile al shopping que revise el acceso.";
  if (error.code === "SERVICE_UNAVAILABLE") return "El portal no está disponible en este momento. Probá de nuevo en unos minutos.";
  return "No pudimos iniciar sesión. Probá de nuevo en unos segundos.";
}

function Login({ online, notice, onSignedIn }: { online: boolean; notice: string; onSignedIn: (session: MerchantSession) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let saved = "";
    try { saved = window.localStorage.getItem(EMAIL_KEY) ?? ""; } catch { /* almacenamiento bloqueado: se escribe a mano */ }
    if (!saved) return;
    const timer = window.setTimeout(() => setEmail((current) => current || saved), 0);
    return () => window.clearTimeout(timer);
  }, []);

  async function signIn(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const cleanEmail = email.trim().toLowerCase();
    setError(""); setBusy(true);
    try {
      await api("/api/auth/login", { method: "POST", body: JSON.stringify({ email: cleanEmail, password }) });
      const data = await api<MerchantSession>("/api/merchant/session");
      try { window.localStorage.setItem(EMAIL_KEY, cleanEmail); } catch { /* sin almacenamiento */ }
      onSignedIn(data);
    } catch (cause) {
      // Si la contraseña era correcta pero la cuenta no es de un comercio, no se deja una sesión a medias.
      if (cause instanceof ApiError && cause.code === "FORBIDDEN") await api("/api/auth/logout", { method: "POST" }).catch(() => undefined);
      setError(loginErrorText(cause));
    } finally { setBusy(false); }
  }

  return <main className={styles.page}>
    <header className={styles.header}><div className={styles.headerInner}>
      <span className={styles.mark} aria-hidden="true"><StarIcon /></span>
      <p className={styles.who}><strong>Toque Navideño</strong><span>Portal de comercios</span></p>
    </div></header>
    <div className={styles.loginWrap}>
      <h1 className={styles.loginTitle}>Ingresá con la cuenta de tu local</h1>
      <p className={styles.lead}>Desde acá validás los premios que los clientes ganaron en el shopping.</p>
      {!online && <div className={styles.offlineBar} role="status"><WifiOffIcon /><span><strong>Sin conexión.</strong> Para ingresar hace falta internet.</span></div>}
      {notice && !error && <Notice kind="info">{notice}</Notice>}
      {error && <Notice kind="error" title="No pudimos ingresar">{error}</Notice>}
      <form className={styles.form} onSubmit={signIn}>
        <div className={styles.field}>
          <label htmlFor="login-email">Usuario del local</label>
          <input id="login-email" className={styles.input} type="email" inputMode="email" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={254} placeholder="tulocal@shopping.toque" value={email} onChange={(event) => setEmail(event.target.value)} required />
        </div>
        <PasswordField label="Contraseña" value={password} onChange={setPassword} autoComplete="current-password" />
        <button className={cx(styles.button, styles.buttonPrimary, styles.buttonBig)} type="submit" disabled={busy}>{busy && <SpinnerIcon className={styles.spin} />}{busy ? "Ingresando…" : "Ingresar"}</button>
      </form>
      <p className={styles.fine}>Este dispositivo queda con la sesión abierta durante la jornada (hasta 14 horas), así no tenés que ingresar en cada canje. ¿No tenés la contraseña o no funciona? Pedile una nueva a la administración del shopping.</p>
    </div>
  </main>;
}

export default function MerchantPage() {
  const [session, setSession] = useState<MerchantSession | null>(null);
  const [checking, setChecking] = useState(true);
  const [loginNotice, setLoginNotice] = useState("");
  const [online, setOnline] = useState(true);
  const [screen, setScreen] = useState<Screen>("validate");
  const [flow, setFlow] = useState<Flow>({ step: "idle" });
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState("");
  const [todayCount, setTodayCount] = useState<number | null>(null);
  const [todayRows, setTodayRows] = useState<HistoryRow[]>([]);
  const [range, setRange] = useState<Range>("today");
  const [history, setHistory] = useState<{ rows: HistoryRow[]; total: number } | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [signOutAsk, setSignOutAsk] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordResult, setPasswordResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [prizes, setPrizes] = useState<MerchantPrize[] | null>(null);
  const [prizesError, setPrizesError] = useState("");
  const [stockFor, setStockFor] = useState<string | null>(null);
  const [stockQty, setStockQty] = useState("10");
  const [stockBusy, setStockBusy] = useState(false);
  const [stockResult, setStockResult] = useState<{ ok: boolean; text: string } | null>(null);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const codeInputRef = useRef<HTMLInputElement>(null);
  const caretRef = useRef<number | null>(null);
  const lock = useRef(false);
  const focusCodeNext = useRef(false);

  const view = flow.step === "idle" ? screen : flow.step;
  const inFlow = flow.step !== "idle";

  /* ---------- Sesión ---------- */

  const sessionLost = useCallback((error: unknown) => {
    const expired = error instanceof ApiError && error.status === 401;
    setSession(null); setFlow({ step: "idle" }); setScreen("validate"); setConfirming(false); setConfirmError(""); setTodayRows([]); setTodayCount(null); setHistory(null);
    setLoginNotice(expired ? "La sesión de este dispositivo venció. Ingresá de nuevo para seguir validando." : "Esta cuenta ya no está habilitada para validar premios. Consultá con la administración del shopping.");
  }, []);

  useEffect(() => {
    let active = true;
    api<{ user: MerchantSession["user"] | null; merchant: MerchantSession["merchant"] | null }>("/api/merchant/session?optional=1").then((data) => {
      if (active && data.user && data.merchant) setSession({ user: data.user, merchant: data.merchant });
    }).catch(() => undefined).finally(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);

  /* ---------- Canjes de hoy e historial ---------- */

  const loadToday = useCallback(async () => {
    try {
      const data = await api<HistoryResponse>(`/api/merchant/coupons/history?from=${argentinaDate()}&limit=100`);
      setTodayCount(data.todayCount);
      setTodayRows(data.redemptions);
    } catch (error) { if (isSessionLost(error)) sessionLost(error); }
  }, [sessionLost]);

  const loadHistory = useCallback(async (selected: Range) => {
    setHistoryBusy(true); setHistoryError("");
    const from = selected === "today" ? argentinaDate() : selected === "week" ? argentinaDate(6) : "";
    try {
      const data = await api<HistoryResponse>(`/api/merchant/coupons/history?limit=100${from ? `&from=${from}` : ""}`);
      setHistory({ rows: data.redemptions, total: data.periodCount ?? data.redemptions.length });
      setTodayCount(data.todayCount);
      if (selected === "today") setTodayRows(data.redemptions);
    } catch (error) {
      if (isSessionLost(error)) { sessionLost(error); return; }
      setHistoryError(error instanceof ApiError && error.code === "NETWORK" ? "Sin conexión. No pudimos cargar los canjes." : "No pudimos cargar los canjes.");
    } finally { setHistoryBusy(false); }
  }, [sessionLost]);

  const loadPrizes = useCallback(async () => {
    setPrizesError("");
    try { setPrizes((await api<{ prizes: MerchantPrize[] }>("/api/merchant/prizes")).prizes); }
    catch (error) {
      if (isSessionLost(error)) { sessionLost(error); return; }
      setPrizesError(error instanceof ApiError && error.code === "NETWORK" ? "Sin conexión. No pudimos cargar tus premios." : "No pudimos cargar tus premios.");
    }
  }, [sessionLost]);

  const sessionId = session?.user.id;
  useEffect(() => {
    if (!sessionId) return;
    const timer = window.setTimeout(() => { void loadToday(); }, 0);
    return () => window.clearTimeout(timer);
  }, [sessionId, loadToday]);

  useEffect(() => {
    if (!sessionId || screen !== "prizes") return;
    const timer = window.setTimeout(() => { void loadPrizes(); }, 0);
    return () => window.clearTimeout(timer);
  }, [sessionId, screen, loadPrizes]);

  useEffect(() => {
    if (!sessionId || screen !== "history") return;
    const timer = window.setTimeout(() => { void loadHistory(range); }, 0);
    return () => window.clearTimeout(timer);
  }, [sessionId, screen, range, loadHistory]);

  /* ---------- Foco: cada pantalla nueva lleva el foco a su título (o al código, si se vuelve a escribir) ---------- */

  useEffect(() => {
    if (!sessionId) return;
    const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    if (view === "validate" && (focusCodeNext.current || finePointer)) codeInputRef.current?.focus();
    else headingRef.current?.focus();
    focusCodeNext.current = false;
    window.scrollTo({ top: 0 });
  }, [view, sessionId]);

  useLayoutEffect(() => {
    if (caretRef.current === null || !codeInputRef.current) return;
    codeInputRef.current.setSelectionRange(caretRef.current, caretRef.current);
    caretRef.current = null;
  }, [code]);

  /* ---------- Validar ---------- */

  async function validate(raw: string, via: "scan" | "typed") {
    if (lock.current) return;
    const canonical = canonicalCode(raw);
    if (!canonical) {
      haptics.error();
      if (via === "scan") setFlow({ step: "rejected", code: "", rejection: { tone: "check", action: "Revisá el QR", title: "Ese QR no es un cupón", lines: ["Pedile al cliente que abra su cupón de premio y muestre el QR que aparece ahí.", "Si no se lee, escribí el código que figura debajo del QR."], fix: true } });
      else setCodeError("Ese código no es válido. Tiene que tener 16 letras y números (o el código del local: 12 en Riccollini, 8 en Fundalab).");
      return;
    }
    lock.current = true;
    setCodeError(""); setConfirmError("");
    setFlow({ step: "checking", code: canonical });
    try {
      const preview = await api<{ valid: true } & Preview>("/api/merchant/coupons/lookup", { method: "POST", body: JSON.stringify({ code: canonical }) });
      haptics.scan();
      setFlow({ step: "valid", code: canonical, preview });
    } catch (error) {
      if (isSessionLost(error)) { setCode(formatTypedCode(canonical)); sessionLost(error); return; }
      haptics.error();
      setFlow({ step: "rejected", code: canonical, rejection: rejectionFor(error, canonical) });
    } finally { lock.current = false; }
  }

  function submitTyped(event: FormEvent) {
    event.preventDefault();
    const missing = CODE_LENGTH - typedLength(code);
    if (missing === CODE_LENGTH) { setCodeError("Escribí el código que el cliente tiene debajo del QR."); codeInputRef.current?.focus(); return; }
    if (missing > 0 && !typedComplete(code)) { setCodeError(`${missing === 1 ? "Falta 1 carácter" : `Faltan ${missing} caracteres`}: el código tiene 16 letras y números.`); codeInputRef.current?.focus(); return; }
    void validate(code, "typed");
  }

  function onCodeChange(event: ChangeEvent<HTMLInputElement>) {
    const raw = event.target.value;
    const formatted = formatTypedCode(raw);
    caretRef.current = caretAfter(formatted, countBefore(raw, event.target.selectionStart ?? raw.length));
    setCode(formatted);
    setCodeError("");
  }

  function onCodePaste(event: ClipboardEvent<HTMLInputElement>) {
    // Pegar un enlace o un código completo (también lo que "tipea" un lector de mostrador) reemplaza todo el campo.
    const pasted = canonicalCode(event.clipboardData.getData("text"));
    if (!pasted) return;
    event.preventDefault();
    setCode(formatTypedCode(pasted));
    setCodeError("");
  }

  async function confirmDelivery() {
    if (flow.step !== "valid" || lock.current) return;
    const { code: current, preview } = flow;
    lock.current = true;
    setConfirming(true); setConfirmError("");
    try {
      const result = await api<Redeemed>("/api/merchant/coupons/redeem", { method: "POST", body: JSON.stringify({ code: current }) });
      haptics.success();
      setFlow({ step: "done", result, firstName: preview.participant?.firstName ?? null });
      setCode("");
      void loadToday();
    } catch (error) {
      if (isSessionLost(error)) { setCode(formatTypedCode(current)); sessionLost(error); return; }
      haptics.error();
      const soft = error instanceof ApiError && ["NETWORK", "ERROR", "INTERNAL_ERROR", "SERVICE_UNAVAILABLE", "RATE_LIMITED"].includes(error.code);
      if (soft) {
        setConfirmError(error instanceof ApiError && error.code === "RATE_LIMITED"
          ? "Hubo demasiados canjes seguidos desde este dispositivo. Esperá unos minutos y tocá de nuevo “Confirmar entrega”."
          : "No llegó la confirmación del servidor. Revisá la conexión y tocá de nuevo “Confirmar entrega”: el canje no se duplica.");
      } else {
        // El cupón dejó de ser válido entre la consulta y la confirmación: se vuelve a consultar para mostrar el motivo con detalle.
        const detail = await api("/api/merchant/coupons/lookup", { method: "POST", body: JSON.stringify({ code: current }) }).then(() => error, (again) => again instanceof ApiError && error instanceof ApiError && again.code === error.code ? again : error);
        setFlow({ step: "rejected", code: current, rejection: rejectionFor(detail, current) });
      }
    } finally { lock.current = false; setConfirming(false); }
  }

  function reset(focusCode = false) {
    focusCodeNext.current = focusCode;
    setFlow({ step: "idle" }); setScreen("validate"); setCode(""); setCodeError(""); setConfirmError("");
  }

  function fixCode(previous: string) {
    focusCodeNext.current = true;
    setFlow({ step: "idle" }); setScreen("validate"); setCode(formatTypedCode(previous)); setCodeError("");
  }

  /* ---------- Cuenta ---------- */

  async function addStock(event: FormEvent, prize: MerchantPrize) {
    event.preventDefault();
    const quantity = Number(stockQty);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 500) { setStockResult({ ok: false, text: "Ingresá una cantidad entre 1 y 500." }); return; }
    setStockBusy(true); setStockResult(null);
    try {
      const data = await api<{ added: number; prizes: MerchantPrize[] }>("/api/merchant/prizes", { method: "POST", body: JSON.stringify({ prizeId: prize.id, quantity }) });
      setPrizes(data.prizes); setStockFor(null); setStockQty("10");
      setStockResult({ ok: true, text: `Listo: sumaste ${plural(data.added, "unidad", "unidades")} a «${prize.name}». Ya pueden salir en el juego.` });
    } catch (error) {
      if (isSessionLost(error)) { sessionLost(error); return; }
      setStockResult({ ok: false, text: error instanceof ApiError && error.message ? error.message : "No pudimos sumar el stock. Probá de nuevo." });
    } finally { setStockBusy(false); }
  }

  async function signOut() {
    setSigningOut(true);
    try { await api("/api/auth/logout", { method: "POST" }); } catch { /* sin conexión: igual se cierra en pantalla */ }
    setSession(null); setFlow({ step: "idle" }); setScreen("validate"); setCode(""); setTodayRows([]); setTodayCount(null); setHistory(null); setSignOutAsk(false); setSigningOut(false); setLoginNotice("");
    setCurrentPassword(""); setNewPassword(""); setPasswordResult(null);
  }

  async function changePassword(event: FormEvent) {
    event.preventDefault();
    if (passwordBusy) return;
    setPasswordResult(null); setPasswordBusy(true);
    try {
      await api("/api/auth/password", { method: "POST", body: JSON.stringify({ currentPassword, newPassword }) });
      setCurrentPassword(""); setNewPassword("");
      setPasswordResult({ ok: true, text: "Contraseña cambiada. Este dispositivo sigue con la sesión abierta; los demás van a tener que ingresar de nuevo." });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) { sessionLost(error); return; }
      const text = !(error instanceof ApiError) ? "No pudimos cambiar la contraseña."
        : error.code === "NETWORK" ? "Sin conexión. No pudimos cambiar la contraseña."
          : error.code === "VALIDATION_ERROR" ? "La contraseña nueva tiene que tener al menos 12 caracteres."
            : error.message || "No pudimos cambiar la contraseña.";
      setPasswordResult({ ok: false, text });
    } finally { setPasswordBusy(false); }
  }

  /* ---------- Render ---------- */

  if (checking) return <main className={styles.page}><div className={styles.fullPageState} role="status"><SpinnerIcon className={styles.spin} />Abriendo el portal…</div></main>;

  if (!session) return <Login online={online} notice={loginNotice} onSignedIn={(data) => { setLoginNotice(""); setScreen("validate"); setFlow({ step: "idle" }); setSession(data); }} />;

  const { merchant } = session;
  const typed = typedLength(code);
  const go = (target: Screen) => { setFlow({ step: "idle" }); setScreen(target); setSignOutAsk(false); setPasswordResult(null); };
  const offlineBar = !online && <div className={styles.offlineBar} role="status"><WifiOffIcon /><span><strong>Sin conexión.</strong> No se puede validar ni confirmar entregas hasta que vuelva internet.</span></div>;

  return <div className={styles.page}>
    <header className={styles.header}><div className={styles.headerInner}>
      <span className={styles.mark} aria-hidden="true"><StarIcon /></span>
      <p className={styles.who}><strong>{merchant.name}</strong><span>{merchant.shopping.name}</span></p>
      {!inFlow && <nav className={styles.nav} aria-label="Secciones del portal">
        <button type="button" aria-current={screen === "validate" ? "page" : undefined} onClick={() => go("validate")}><ScanIcon />Validar</button>
        <button type="button" aria-current={screen === "history" ? "page" : undefined} onClick={() => go("history")}><ListIcon />Historial</button>
        <button type="button" aria-current={screen === "prizes" ? "page" : undefined} onClick={() => go("prizes")}><GiftIcon />Premios</button>
        <button type="button" aria-current={screen === "account" ? "page" : undefined} onClick={() => go("account")}><UserIcon />Cuenta</button>
      </nav>}
    </div></header>

    <main className={styles.shell} data-flow={inFlow} data-wide={view === "validate"}>
      {offlineBar}

      {view === "validate" && <div className={styles.home}>
        <section className={styles.validate} aria-labelledby="validate-title">
          <h1 id="validate-title" ref={headingRef} tabIndex={-1} className={styles.screenTitle}>Validar premio</h1>
          <button className={styles.scanButton} type="button" onClick={() => { setCodeError(""); setFlow({ step: "scan" }); }}><ScanIcon />Escanear QR</button>

          <form className={styles.codeForm} onSubmit={submitTyped} noValidate>
            <label className={styles.codeLabel} htmlFor="coupon-code">O escribí el código del cupón</label>
            <input ref={codeInputRef} id="coupon-code" className={cx(styles.input, styles.codeInput)} type="text" inputMode="text" enterKeyHint="go" autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false} maxLength={40}
              placeholder="ABCD-EFGH-JKLM-NPQR" value={code} aria-invalid={Boolean(codeError)} aria-describedby="code-help" onChange={onCodeChange} onPaste={onCodePaste} />
            <p id="code-help" className={styles.codeHelp} data-error={Boolean(codeError)} role={codeError ? "alert" : undefined}>
              {codeError ? codeError
                : hasConfusableChars(code) ? "Ojo: los códigos nunca llevan 0, 1, I ni O. Fijate bien en esa letra."
                  : typedComplete(code) ? "Código completo."
                    : typed > 0 && typed < CODE_LENGTH ? `${typed} de ${CODE_LENGTH} caracteres`
                      : "Son 16 letras y números. Los guiones se ponen solos."}
            </p>
            <button className={cx(styles.button, typedComplete(code) ? styles.buttonPrimary : styles.buttonSecondary)} type="submit"><KeyboardIcon />Validar código</button>
          </form>
        </section>

        <section className={styles.today} aria-labelledby="today-title">
          <div className={styles.todayHead}>
            <h2 id="today-title">Entregas de hoy</h2>
            <p className={styles.todayCount} aria-live="polite">{todayCount === null ? "…" : plural(todayCount, "premio", "premios")}</p>
          </div>
          {todayRows.length > 0
            ? <ul className={styles.rows}>{todayRows.slice(0, 4).map((row) => <li key={row.id} className={styles.row}><time dateTime={row.redeemedAt ?? undefined}>{timeOnly(row.redeemedAt)}</time><span className={styles.rowPrize}>{row.prize.name}</span><span className={styles.mono}>{row.maskedCode}</span></li>)}</ul>
            : <p className={styles.todayEmpty}>{todayCount === null ? "Cargando…" : "Todavía no entregaste premios hoy. Cuando confirmes una entrega, aparece acá."}</p>}
          <button className={styles.textButton} type="button" onClick={() => go("history")}>Ver historial completo</button>
        </section>
      </div>}

      {view === "scan" && <QrScanner headingRef={headingRef} onCode={(value) => void validate(value, "scan")} onManual={() => reset(true)} onCancel={() => reset()} />}

      {flow.step === "checking" && <section className={styles.checking} role="status">
        <SpinnerIcon className={styles.spin} />
        <h1 ref={headingRef} tabIndex={-1} className={styles.screenTitle}>Validando…</h1>
        <p className={styles.mono}>{flow.code}</p>
      </section>}

      {flow.step === "valid" && <section className={styles.result} aria-labelledby="result-title">
        <div className={styles.verdict} data-tone="valid" role="status">
          <p className={styles.verdictAction}><span className={styles.verdictIcon}><CheckIcon /></span>Válido</p>
          <h1 id="result-title" ref={headingRef} tabIndex={-1} className={styles.verdictTitle}><span className={styles.verdictLabel}>Entregá: </span>{flow.preview.prize.name}</h1>
          {(flow.preview.participant?.fullName || flow.preview.participant?.firstName) && <p className={styles.verdictFor}>Para {flow.preview.participant.fullName || flow.preview.participant.firstName}</p>}
        </div>
        {flow.preview.participant?.dni && (
          <div className={styles.idCheck} role="note">
            <span>Pedí el DNI y comparalo</span>
            <strong>DNI {Number(flow.preview.participant.dni).toLocaleString('es-AR')}</strong>
            <small>Si no coincide con el documento, no entregues el premio.</small>
          </div>
        )}
        <div className={styles.detail}>
          {flow.preview.prize.description && <p style={{ whiteSpace: "pre-line" }}>{flow.preview.prize.description}</p>}
          <p className={styles.detailMeta}>Cupón <span className={styles.mono}>{flow.preview.maskedCode}</span>. Vence {whenText(flow.preview.expiresAt)}.</p>
        </div>
        {confirmError && <Notice kind="error" title="Todavía no quedó registrada">{confirmError}</Notice>}
        <div className={styles.actionBar}>
          <button className={cx(styles.button, styles.buttonConfirm, styles.buttonBig)} type="button" disabled={confirming} onClick={() => void confirmDelivery()}>{confirming ? <SpinnerIcon className={styles.spin} /> : <CheckIcon />}{confirming ? "Registrando entrega…" : "Confirmar entrega"}</button>
          <p className={styles.actionNote}>Tocá el botón al darle el premio. Si no lo confirmás, el cupón sigue sin usar.</p>
          <button className={cx(styles.button, styles.buttonQuiet)} type="button" disabled={confirming} onClick={() => reset()}>Cancelar, no lo entrego</button>
        </div>
      </section>}

      {flow.step === "done" && <section className={styles.result} aria-labelledby="result-title">
        <div className={styles.verdict} data-tone="done" role="status">
          <span className={styles.seal} aria-hidden="true"><CheckIcon /></span>
          <h1 id="result-title" ref={headingRef} tabIndex={-1} className={styles.verdictTitle}>Entrega registrada</h1>
          <p className={styles.verdictFor}>{flow.result.prize.name}{flow.firstName ? `, para ${flow.firstName}` : ""}</p>
          <p className={styles.verdictMeta}>{flow.result.alreadyRedeemed ? "Ya estaba registrada por tu local; no se duplicó. " : ""}<time dateTime={flow.result.redeemedAt}>{whenText(flow.result.redeemedAt).replace(/^./, (letter) => letter.toUpperCase())}</time>. Este cupón ya no se puede volver a usar.</p>
        </div>
        <div className={styles.actionBar}>
          <button className={cx(styles.button, styles.buttonPrimary, styles.buttonBig)} type="button" onClick={() => reset()}><ScanIcon />Validar otro</button>
        </div>
      </section>}

      {flow.step === "rejected" && <section className={styles.result} aria-labelledby="result-title">
        <div className={styles.verdict} data-tone={flow.rejection.tone} role="alert">
          <p className={styles.verdictAction}><span className={styles.verdictIcon}>{flow.rejection.tone === "stop" ? <CloseIcon /> : flow.rejection.tone === "check" ? <AlertIcon /> : flow.rejection.title === "Sin conexión" ? <WifiOffIcon /> : <ClockIcon />}</span>{flow.rejection.action}</p>
          <h1 id="result-title" ref={headingRef} tabIndex={-1} className={styles.verdictTitle}>{flow.rejection.title}</h1>
        </div>
        <div className={styles.detail}>
          {flow.rejection.lines.map((line) => <p key={line}>{line}</p>)}
          {flow.rejection.typedCode && <p className={styles.typedCode}><span>Código ingresado</span><span className={styles.mono}>{flow.rejection.typedCode}</span></p>}
        </div>
        <div className={styles.actionBar}>
          {flow.rejection.retry && <button className={cx(styles.button, styles.buttonPrimary, styles.buttonBig)} type="button" onClick={() => void validate(flow.code, "typed")}>Reintentar</button>}
          {flow.rejection.fix && <button className={cx(styles.button, styles.buttonPrimary, styles.buttonBig)} type="button" onClick={() => fixCode(flow.code)}><KeyboardIcon />{flow.code ? "Corregir el código" : "Escribir el código"}</button>}
          {flow.rejection.fix && <button className={cx(styles.button, styles.buttonSecondary)} type="button" onClick={() => setFlow({ step: "scan" })}><ScanIcon />Escanear de nuevo</button>}
          <button className={cx(styles.button, flow.rejection.retry || flow.rejection.fix ? styles.buttonQuiet : cx(styles.buttonPrimary, styles.buttonBig))} type="button" onClick={() => reset()}>{flow.rejection.retry || flow.rejection.fix ? "Validar otro cupón" : <><ScanIcon />Validar otro</>}</button>
        </div>
      </section>}

      {view === "history" && <section aria-labelledby="history-title">
        <h1 id="history-title" ref={headingRef} tabIndex={-1} className={styles.screenTitle}>Historial de entregas</h1>
        <p className={styles.lead}>Premios que confirmó {merchant.name}.</p>
        <div className={styles.segmented} role="group" aria-label="Período">
          {([["today", "Hoy"], ["week", "7 días"], ["all", "Todo"]] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={range === value} onClick={() => setRange(value)}>{label}</button>)}
        </div>
        {historyError && <Notice kind="error">{historyError} <button type="button" className={styles.textButton} onClick={() => void loadHistory(range)}>Reintentar</button></Notice>}
        {!history && historyBusy ? <div role="status" aria-label="Cargando entregas" className={styles.skeletons}><div className={styles.skeleton} /><div className={styles.skeleton} /><div className={styles.skeleton} /></div>
          : history && <>
            <p className={styles.historyCount} role="status" data-busy={historyBusy}><strong>{plural(history.total, "entrega", "entregas")}</strong> {range === "today" ? "hoy" : range === "week" ? "en los últimos 7 días" : "en total"}{history.total > history.rows.length ? `. Se muestran las últimas ${history.rows.length}.` : ""}</p>
            {history.rows.length === 0
              ? <div className={styles.empty}><strong>Sin entregas en este período</strong>Cuando confirmes un premio en este local, aparece acá.</div>
              : <ul className={styles.rows} data-full="true">{history.rows.map((row, index) => {
                const heading = range !== "today" && dayKeyOf(row.redeemedAt) !== dayKeyOf(history.rows[index - 1]?.redeemedAt ?? null) ? dayLabel(row.redeemedAt) : "";
                return <li key={row.id} className={styles.row}>
                  {heading && <span className={styles.rowDay}>{heading}</span>}
                  <time dateTime={row.redeemedAt ?? undefined}>{timeOnly(row.redeemedAt)}</time><span className={styles.rowPrize}>{row.prize.name}</span><span className={styles.mono}>{row.maskedCode}</span>
                </li>;
              })}</ul>}
          </>}
      </section>}

      {view === "prizes" && <section aria-labelledby="prizes-title">
        <h1 id="prizes-title" ref={headingRef} tabIndex={-1} className={styles.screenTitle}>Tus premios</h1>
        <p className={styles.lead}>Cuántos premios de {merchant.name} quedan por salir en el juego, cuántos ganaron las personas y cuántos ya se canjearon.</p>
        {stockResult && <Notice kind={stockResult.ok ? "success" : "error"}>{stockResult.text}</Notice>}
        {prizesError && <Notice kind="error">{prizesError} <button type="button" className={styles.textButton} onClick={() => void loadPrizes()}>Reintentar</button></Notice>}
        {!prizes && !prizesError && <div role="status" aria-label="Cargando premios" className={styles.skeletons}><div className={styles.skeleton} /><div className={styles.skeleton} /></div>}
        {prizes && prizes.length === 0 && <div className={styles.empty}><strong>Tu local no tiene premios cargados</strong>Si querés sumar premios, consultá con la administración del shopping.</div>}
        {prizes && prizes.length > 0 && <>
          <div className={styles.prizeTotals}>
            <div><strong>{prizes.reduce((sum, prize) => sum + prize.availableInGame, 0)}</strong><span>por salir en el juego</span></div>
            <div><strong>{prizes.reduce((sum, prize) => sum + prize.pending, 0)}</strong><span>ganados sin retirar</span></div>
            <div><strong>{prizes.reduce((sum, prize) => sum + prize.redeemed, 0)}</strong><span>canjeados</span></div>
          </div>
          <ul className={styles.prizeList}>{prizes.map((prize) => <li key={prize.id} className={styles.card} data-empty={prize.availableInGame === 0}>
            <p className={styles.prizeName}>{prize.name}{!prize.active && <small> · pausado</small>}</p>
            <dl className={styles.prizeStats}>
              <div><dt>Por salir</dt><dd>{prize.availableInGame}</dd></div>
              <div><dt>Ganados</dt><dd>{prize.won}</dd></div>
              <div><dt>Sin retirar</dt><dd>{prize.pending}</dd></div>
              <div><dt>Canjeados</dt><dd>{prize.redeemed}</dd></div>
            </dl>
            {prize.availableInGame === 0 && prize.active && <p className={styles.hint}>Se terminó el cupo de este premio: ya no sale en el juego.</p>}
            {prize.startsAt && <p className={styles.hint}>Empieza a salir el {new Date(prize.startsAt).toLocaleDateString("es-AR", { day: "numeric", month: "numeric", timeZone: "America/Argentina/Buenos_Aires" })}.</p>}
            {prize.shared && <p className={styles.hint}>Este premio se comparte con otros locales.</p>}
            {prize.canAddStock
              ? stockFor === prize.id
                ? <form className={styles.form} onSubmit={(event) => void addStock(event, prize)}>
                  <div className={styles.field}>
                    <label htmlFor={`qty-${prize.id}`}>¿Cuántas unidades querés sumar?</label>
                    <input id={`qty-${prize.id}`} className={styles.input} type="number" inputMode="numeric" min={1} max={500} value={stockQty} onChange={(event) => setStockQty(event.target.value)} required />
                    <p className={styles.hint}>Cada unidad es un premio más que tu local se compromete a entregar. El shopping ve cada carga.</p>
                  </div>
                  <div className={styles.pair}>
                    <button className={cx(styles.button, styles.buttonSecondary)} type="button" disabled={stockBusy} onClick={() => setStockFor(null)}>Cancelar</button>
                    <button className={cx(styles.button, styles.buttonPrimary)} type="submit" disabled={stockBusy}>{stockBusy && <SpinnerIcon className={styles.spin} />}{stockBusy ? "Sumando…" : "Sumar stock"}</button>
                  </div>
                </form>
                : <button className={cx(styles.button, styles.buttonQuiet)} type="button" onClick={() => { setStockFor(prize.id); setStockQty("10"); setStockResult(null); }}>+ Sumar más unidades (opcional)</button>
              : prize.active && <p className={styles.hint}>Este premio usa códigos propios de tu local: para sumar más, mandale los códigos nuevos al shopping.</p>}
          </li>)}</ul>
        </>}
      </section>}

      {view === "account" && <section aria-labelledby="account-title">
        <h1 id="account-title" ref={headingRef} tabIndex={-1} className={styles.screenTitle}>Cuenta</h1>
        <div className={styles.card}>
          <p className={styles.accountShop}><StoreIcon /><span><strong>{merchant.name}</strong>{merchant.shopping.name}</span></p>
          <p className={styles.hint}>Sesión iniciada como {session.user.name}. Si este no es tu local, cerrá la sesión y avisale al shopping.</p>
        </div>
        <div className={styles.card}>
          <details className={styles.disclosure}>
            <summary>Cambiar la contraseña</summary>
            <form className={styles.form} onSubmit={changePassword}>
              <PasswordField label="Contraseña actual" value={currentPassword} onChange={setCurrentPassword} autoComplete="current-password" />
              <PasswordField label="Contraseña nueva" value={newPassword} onChange={setNewPassword} autoComplete="new-password" minLength={12} hint="Al menos 12 caracteres. Anotala en un lugar seguro del local." />
              {passwordResult && <Notice kind={passwordResult.ok ? "success" : "error"}>{passwordResult.text}</Notice>}
              <button className={cx(styles.button, styles.buttonSecondary)} type="submit" disabled={passwordBusy}>{passwordBusy && <SpinnerIcon className={styles.spin} />}{passwordBusy ? "Guardando…" : "Guardar contraseña nueva"}</button>
            </form>
          </details>
        </div>
        <div className={styles.card}>
          {signOutAsk
            ? <div role="alertdialog" aria-labelledby="signout-q" aria-describedby="signout-d">
              <p id="signout-q" className={styles.cardQuestion}>¿Cerrar la sesión en este dispositivo?</p>
              <p id="signout-d" className={styles.hint}>Para volver a validar premios vas a necesitar el correo y la contraseña del local.</p>
              <div className={styles.pair}>
                <button className={cx(styles.button, styles.buttonSecondary)} type="button" disabled={signingOut} onClick={() => setSignOutAsk(false)}>Seguir conectado</button>
                <button className={cx(styles.button, styles.buttonDanger)} type="button" disabled={signingOut} onClick={() => void signOut()}>{signingOut ? <SpinnerIcon className={styles.spin} /> : <LogoutIcon />}Cerrar sesión</button>
              </div>
            </div>
            : <button className={cx(styles.button, styles.buttonQuiet)} type="button" onClick={() => setSignOutAsk(true)}><LogoutIcon />Cerrar sesión</button>}
        </div>
      </section>}
    </main>
  </div>;
}
