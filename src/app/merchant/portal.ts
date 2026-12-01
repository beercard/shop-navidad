/* Utilidades del portal de comercios: llamadas al servidor, formato del código y de fechas. Sin estado ni React. */

export type MerchantSession = { user: { id: string; name: string }; merchant: { id: string; slug: string; name: string; shopping: { slug: string; name: string } } };
export type Preview = { prize: { name: string; description: string | null }; campaign: string; expiresAt: string; maskedCode: string; participant?: { firstName: string | null; fullName?: string | null; dni?: string | null } };
export type Redeemed = { ok: true; prize: { name: string }; campaign: string; redeemedAt: string; alreadyRedeemed?: boolean };
export type HistoryRow = { id: string; maskedCode: string; redeemedAt: string | null; prize: { name: string }; campaign: { name: string }; redeemedBy: { name: string } | null };
export type HistoryResponse = { todayCount: number; periodCount?: number; redemptions: HistoryRow[] };

/** Error de servidor con el estado HTTP y el `code` de la API, para decidir qué pantalla mostrar. */
export class ApiError extends Error {
  constructor(message: string, public status: number, public code: string, public data: Record<string, unknown> = {}) { super(message); }
}

const TIMEOUT_MS = 15_000;

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(url, { ...init, cache: "no-store", signal: controller.signal, headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers } });
  } catch {
    throw new ApiError("No hay conexión con el servidor.", 0, "NETWORK");
  } finally { clearTimeout(timer); }
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    const code = typeof data.code === "string" ? data.code : response.status === 401 ? "UNAUTHORIZED" : response.status === 403 ? "FORBIDDEN" : "ERROR";
    throw new ApiError(typeof data.error === "string" ? data.error : "", response.status, code, data);
  }
  return data as T;
}

/* ---------- Código del cupón ---------- */

/** Los cupones tienen 16 letras y números en 4 grupos: ABCD-EFGH-JKLM-NPQR. Nunca usan 0, 1, I ni O. */
export const CODE_LENGTH = 16;
/**
 * Cupones propios de algunos locales: Riccollini usa 12 caracteres hexadecimales (0443-2D5A-474C)
 * y Fundalab 8 letras y números (6WZZ8KTA).
 */
export const SHORT_CODE_LENGTH = 12;
const isShortLocalCode = (compact: string) => (compact.length === SHORT_CODE_LENGTH && /^[0-9A-F]+$/.test(compact)) || compact.length === 8;
const alnum = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "");
const group = (value: string) => value.match(/.{1,4}/g)?.join("-") ?? "";

/** Lo que se muestra mientras se escribe: mayúsculas, sin espacios ni símbolos, con los guiones puestos solos. */
export function formatTypedCode(value: string) {
  const compact = alnum(value).slice(0, CODE_LENGTH);
  // Los de 8 (Fundalab) se muestran sin guion, igual que en su sistema.
  return compact.length === 8 && !value.includes("-") ? compact : group(compact);
}
export function typedLength(value: string) { return alnum(value).length; }
export function typedComplete(value: string) { const compact = alnum(value); return compact.length === CODE_LENGTH || isShortLocalCode(compact); }
/** Los cupones del sistema nunca usan 0, 1, I ni O; los de Riccollini (solo 0-9 y A-F) sí pueden tener 0 y 1. */
export function hasConfusableChars(value: string) { const compact = alnum(value); return /[IO]/.test(compact) || (/[01]/.test(compact) && /[G-Z]/.test(compact)); }

/** Posición del cursor después de `count` letras o números, saltando los guiones automáticos. */
export function caretAfter(formatted: string, count: number) {
  if (count <= 0) return 0;
  let seen = 0;
  for (let index = 0; index < formatted.length; index += 1) {
    if (formatted[index] !== "-") seen += 1;
    if (seen === count) return index + 1;
  }
  return formatted.length;
}
export function countBefore(value: string, caret: number) { return alnum(value.slice(0, caret)).length; }

/**
 * Código tal como lo espera el servidor. Acepta lo que venga del QR, de un lector de mostrador o del teclado:
 * con o sin guiones, con espacios, en minúsculas, o dentro de un enlace (?code=…).
 */
export function canonicalCode(value: string): string | null {
  let candidate = value.trim();
  if (/^https?:\/\//i.test(candidate)) {
    try {
      const url = new URL(candidate);
      candidate = url.searchParams.get("code") || url.searchParams.get("coupon") || "";
    } catch { return null; }
  }
  const compact = alnum(candidate);
  if (compact.length === 8) return compact;
  if (compact.length === CODE_LENGTH || isShortLocalCode(compact)) return group(compact);
  const loose = candidate.toUpperCase().replace(/[\s._]+/g, "").replace(/[‐-―]/g, "-");
  return /^[A-Z0-9-]{8,40}$/.test(loose) ? loose : null;
}

/* ---------- Fechas (siempre hora de Argentina, como el servidor) ---------- */

const TZ = "America/Argentina/Buenos_Aires";
const dayKey = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);

/** Día calendario de Argentina en formato AAAA-MM-DD, `daysAgo` días atrás. */
export function argentinaDate(daysAgo = 0) {
  return dayKey(new Date(Date.now() - daysAgo * 86_400_000));
}
export function timeOnly(value: string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("es-AR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value));
}
/** "hoy a las 14:32", "ayer a las 09:05" o "el 3 de diciembre a las 14:32". */
export function whenText(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const key = dayKey(date);
  const day = key === argentinaDate() ? "hoy" : key === argentinaDate(1) ? "ayer" : "el " + new Intl.DateTimeFormat("es-AR", { timeZone: TZ, day: "numeric", month: "long" }).format(date);
  return `${day} a las ${timeOnly(value)}`;
}
export function dayLabel(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  const key = dayKey(date);
  if (key === argentinaDate()) return "Hoy";
  if (key === argentinaDate(1)) return "Ayer";
  const text = new Intl.DateTimeFormat("es-AR", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" }).format(date);
  return text.charAt(0).toUpperCase() + text.slice(1);
}
export function dayKeyOf(value: string | null) { return value ? dayKey(new Date(value)) : ""; }

/* ---------- Resultado de una validación rechazada ---------- */

export type Tone = "stop" | "check" | "wait";
export type Rejection = {
  tone: Tone;
  /** Qué hacer con el premio, en dos o tres palabras legibles a distancia. */
  action: string;
  title: string;
  lines: string[];
  /** Código tipeado, para compararlo con el del cliente cuando no se encontró. */
  typedCode?: string;
  /** Se puede reintentar con el mismo código (falla de conexión o del servidor). */
  retry?: boolean;
  /** Conviene volver a escribir el código. */
  fix?: boolean;
};

const list = (names: string[]) => names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;

export function rejectionFor(error: unknown, code: string): Rejection {
  const failure = error instanceof ApiError ? error : new ApiError("", 500, "ERROR");
  const data = failure.data;
  const prize = (data.prize as { name?: string } | undefined)?.name;
  const prizeLine = prize ? [`Premio: ${prize}.`] : [];
  switch (failure.code) {
    case "ALREADY_REDEEMED": {
      const when = whenText(data.redeemedAt as string | null);
      const where = data.redeemedHere ? "en este local" : typeof data.redeemedMerchantName === "string" ? `en ${data.redeemedMerchantName}` : "";
      const detail = ["Este cupón ya se canjeó", when, where].filter(Boolean).join(" ") + ".";
      return { tone: "stop", action: "No entregar", title: "Ya fue entregado", lines: [detail, ...prizeLine, "Cada cupón vale una sola vez."] };
    }
    case "CODE_EXPIRED": {
      const when = whenText(data.expiresAt as string | null);
      return { tone: "stop", action: "No entregar", title: "Cupón vencido", lines: [when ? `Venció ${when}.` : "El plazo para retirar este premio ya pasó.", ...prizeLine] };
    }
    case "CODE_REVOKED":
      return { tone: "stop", action: "No entregar", title: "Cupón anulado", lines: ["El shopping anuló este cupón.", "Pedile al cliente que consulte en informes del shopping."] };
    case "OFFER_UNAVAILABLE":
      return { tone: "stop", action: "No entregar", title: "Premio no vigente", lines: ["La campaña o este premio ya no están activos.", "Pedile al cliente que consulte en informes del shopping."] };
    case "MERCHANT_NOT_AUTHORIZED": {
      const merchants = Array.isArray(data.merchants) ? (data.merchants as unknown[]).filter((name): name is string => typeof name === "string") : [];
      return { tone: "check", action: "No entregar acá", title: "Es de otro local", lines: [prize ? `Este cupón es por: ${prize}.` : "Este cupón no se canjea en tu local.", merchants.length ? `Se retira en ${list(merchants)}.` : "Indicale al cliente que mire en su cupón dónde se retira."] };
    }
    case "OTHER_SHOPPING":
      return { tone: "check", action: "No entregar acá", title: "Es de otro shopping", lines: [typeof data.shoppingName === "string" ? `Este cupón es de ${data.shoppingName}.` : "Este cupón es de otro shopping.", "Solo se puede canjear en los locales de ese shopping."] };
    case "INVALID_CODE":
    case "VALIDATION_ERROR":
      return { tone: "check", action: "Revisá el código", title: "No encontramos ese código", lines: ["Comparalo con el que muestra el cliente, letra por letra.", "Los códigos nunca llevan 0, 1, I ni O."], typedCode: code, fix: true };
    case "RATE_LIMITED":
      return { tone: "wait", action: "Todavía no entregues", title: "Demasiados intentos seguidos", lines: ["Por seguridad hay que esperar unos minutos antes de validar otro código desde este dispositivo."], typedCode: code, retry: true };
    case "NETWORK":
      return { tone: "wait", action: "Todavía no entregues", title: "Sin conexión", lines: ["No pudimos consultar el cupón. Revisá el wifi o los datos del dispositivo y volvé a intentar."], typedCode: code, retry: true };
    default:
      return { tone: "wait", action: "Todavía no entregues", title: "No pudimos validar", lines: ["El servidor no respondió bien. Probá otra vez en unos segundos."], typedCode: code, retry: true };
  }
}

/** La sesión venció o la cuenta dejó de estar habilitada: hay que volver a ingresar. */
export function isSessionLost(error: unknown) {
  return error instanceof ApiError && (error.status === 401 || error.code === "UNAUTHORIZED" || error.code === "FORBIDDEN");
}
