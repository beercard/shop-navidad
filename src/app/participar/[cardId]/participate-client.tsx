'use client';

import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { Playfair_Display } from 'next/font/google';
import { brandCssVariables, getShoppingBrand, SHOPPING_IDS, type ShoppingBrandId } from '@/lib/brand';
import { formatMerchants } from '@/lib/merchant-list';
import { toqueNumber, wishForCard, type Wish } from '@/lib/toques';
import { ParticipantRegistration } from '../../participant-registration';
import { playFeedback, readSoundPreference } from '../../play-feedback';
import { AmbientSnow, BurstFx, REVEAL_MS, RevealRain, TouchDust, TouchRipples } from '../toque-fx';
import styles from '../participate.module.css';

// La palabra dorada del afiche va en cursiva real; el layout solo carga Playfair en redonda.
const playfairItalic = Playfair_Display({ subsets: ['latin'], style: ['italic'], weight: ['600'], display: 'swap', variable: '--font-playfair-italic' });

export type ToqueChannel = 'qr' | 'nfc';

type PublicPayload = {
  shopping?: { slug: ShoppingBrandId; name: string; brandSettings?: Record<string, unknown> };
  campaign?: { id: string; name: string; startsAt: string; endsAt: string; rulesUrl?: string | null } | null;
  prizes?: Array<{ id?: string; name?: string; remainingStock: number; merchants?: string[] }>;
  cardCount?: number;
  collectionProgress?: { count: number; cardIds: string[] };
  participant?: { id: string; registered?: boolean } | null;
  registered?: boolean;
  firstName?: string | null;
};

type PlayResult = {
  status: 'won' | 'no_prize';
  soldOutMessage?: { title: string; text: string };
  prize?: { id?: string; name: string; description?: string | null; redeemHint?: string | null };
  redeemCode?: string;
  redeemQr?: string;
  expiresAt?: string;
  alreadyParticipated?: boolean;
  duplicateRejected?: boolean;
  instantPrizeLimitReached?: boolean;
  priorInstantPrize?: { id: string; name: string } | null;
  collectionProgress?: { count: number; cardIds: string[] };
  completionReward?: {
    enabled: boolean;
    unlocked: boolean;
    justUnlocked?: boolean;
    mode: 'EXTRA_RAFFLE_ENTRY' | 'EXCLUSIVE_DRAW';
    title: string;
    terms: string;
    referenceId: string | null;
    completedCount: number;
    target: number;
    pendingCount: number;
    scanRaffleEntriesCount: number;
    bonusRaffleEntriesCount: number;
    totalRaffleEntriesCount: number;
  } | null;
  raffleEntriesCount?: number;
  raffleEntryAdded?: boolean;
};

/** Por qué no se puede jugar esta esfera. */
type Blocked = 'not_found' | 'not_started' | 'ended' | 'inactive' | 'offline' | 'already';
type View = 'ready' | 'won' | 'no_prize' | Blocked;
/**
 * Momento de la secuencia del toque: `touch` mientras viaja al servidor (la esfera se mece), `reveal` mientras
 * cae la lluvia del resultado y `settled` cuando ya quedó quieto. Las repeticiones nunca salen de `idle`.
 */
type Phase = 'idle' | 'touch' | 'reveal' | 'settled';

// El toque se saborea aunque el servidor conteste al instante; si tarda más, la esfera sigue meciéndose.
const MIN_TOUCH_MS = 1500;
const wait = (ms: number) => new Promise<void>((resolve) => { window.setTimeout(resolve, ms); });
const prefersReducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Calendario oficial de la campaña (hora de Argentina). Solo se usa para explicar por qué un cartel impreso
// todavía no responde: la API pública no distingue "no empezó" de "terminó".
const CAMPAIGN_START = Date.parse('2026-12-01T00:00:00-03:00');
const CAMPAIGN_END = Date.parse('2026-12-25T00:00:00-03:00');

// Logos entregados en blanco sobre transparente: van directo sobre el rojo, sin placa blanca.
// Logos blancos que van sobre fondo oscuro. UniPlaza usa desde el 30/11 su logo a color, sobre fondo claro.
const WHITE_LOGOS: ReadonlySet<ShoppingBrandId> = new Set([]);

const WISH_LABEL: Record<Wish, string> = {
  Paz: 'Esfera de la Paz',
  Amor: 'Esfera del Amor',
  Salud: 'Esfera de la Salud',
  Felicidad: 'Esfera de la Felicidad',
  Éxitos: 'Esfera de los Éxitos',
};

const iconProps = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: false } as const;
const ClockIcon = () => <svg {...iconProps}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
const StoreIcon = () => <svg {...iconProps}><path d="M4 9.5 5.5 4h13L20 9.5M4 9.5V20h16V9.5M4 9.5h16M9.5 20v-5.5h5V20" /></svg>;
const CopyIcon = () => <svg {...iconProps}><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h9" /></svg>;
const CheckIcon = () => <svg {...iconProps}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>;
const Sparkle = ({ className }: { className: string }) => (
  <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 0c1 6.5 4.5 11 12 12-7.500 1-11 5.500-12 12-1-6.500-4.500-11-12-12 7.500-1 11-5.500 12-12Z" /></svg>
);

function cleanPrizeName(name: string | undefined) {
  if (!name) return '';
  return name
    .replace(/^DEMO\s*[—\-·:]+\s*SIN VALOR COMERCIAL\s*[—\-·:]+\s*/i, '')
    .replace(/^DEMO\s*[—\-·:]+\s*/i, '')
    .trim() || name;
}

const TITLES: Record<View, [string, string]> = {
  ready: ['Toque', 'navideño'],
  won: ['¡Ganaste', 'un premio!'],
  no_prize: ['Esta vez', 'no hubo premio'],
  already: ['Ya hiciste', 'tu toque acá'],
  not_started: ['Falta', 'muy poco'],
  ended: ['El toque navideño', 'ya terminó'],
  not_found: ['No encontramos', 'esta esfera'],
  inactive: ['Esta esfera', 'está en pausa'],
  offline: ['No pudimos', 'conectar'],
};

const LEADS: Record<View, string> = {
  ready: 'Encontrá las esferas con deseos para el mundo, hacé tu toque y llevate un premio para vos.',
  won: 'Para retirarlo, mostrá tu DNI y este código en el local.',
  no_prize: 'Tu toque navideño quedó registrado.',
  already: 'Cada esfera se juega una sola vez. Tus premios siguen guardados.',
  not_started: 'El toque navideño empieza el 1 de diciembre. Volvé a tocar esta esfera ese día.',
  ended: 'La campaña cerró el 24 de diciembre. Si te quedó un premio, revisá hasta cuándo podés canjearlo.',
  not_found: 'Revisá que el enlace esté completo o volvé a acercar el celular a la esfera.',
  inactive: 'Por ahora no se puede jugar acá. Probá con otra esfera del shopping.',
  offline: 'Revisá tu conexión e intentá de nuevo. Todavía no se registró ningún toque.',
};

export default function ParticipateClient({ cardId, lockedShopping, channel }: { cardId: string; lockedShopping?: ShoppingBrandId; channel?: ToqueChannel }) {
  const [shopping, setShopping] = useState<ShoppingBrandId>(lockedShopping ?? 'centenario');
  const [payload, setPayload] = useState<PublicPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [result, setResult] = useState<PlayResult | null>(null);
  const [registered, setRegistered] = useState(false);
  const [firstName, setFirstName] = useState<string | null>(null);
  const [showRegistration, setShowRegistration] = useState(false);
  const [copied, setCopied] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  // Con "reducir movimiento" no se montan partículas: el resultado entra con un fundido.
  const [calm, setCalm] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Traba inmediata: dos toques seguidos no llegan a ver el `disabled` del botón.
  const inFlight = useRef(false);
  // Una sola clave por visita: si la red falla y la persona reintenta, el servidor no duplica el toque.
  const idempotencyKey = useRef<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function findCard() {
      setLoading(true);
      setError('');
      setBlocked(null);
      setPayload(null);
      let temporarilyUnavailable = false;
      for (const shoppingSlug of lockedShopping ? [lockedShopping] : SHOPPING_IDS) {
        try {
          const query = new URLSearchParams({ cardId });
          // El canal (QR o NFC) viaja solo en esta lectura, para medición; el POST de jugada no acepta campos extra.
          if (channel) query.set('c', channel);
          const response = await fetch(`/api/campaigns/${shoppingSlug}/public?${query}`, { cache: 'no-store', signal: controller.signal });
          const data = await response.json().catch(() => null);
          if (response.status >= 500 || !data) { temporarilyUnavailable = true; continue; }
          // Con cardId, la API solo responde 200 si la esfera está activa en una campaña vigente de ese shopping.
          if (!response.ok) continue;
          setShopping(shoppingSlug);
          setPayload(data);
          setRegistered(Boolean(data.registered ?? data.participant?.registered ?? false));
          setFirstName(typeof data.firstName === 'string' && data.firstName.trim() ? data.firstName.trim() : null);
          if (data.collectionProgress?.cardIds?.includes(cardId)) setBlocked('already');
          return;
        } catch (reason) {
          if (reason instanceof Error && reason.name === 'AbortError') return;
          temporarilyUnavailable = true;
        }
      }
      if (controller.signal.aborted) return;
      if (temporarilyUnavailable) { setBlocked('offline'); return; }
      const isPoster = (lockedShopping ? [lockedShopping] : SHOPPING_IDS).some((id) => toqueNumber(id, cardId) !== null);
      const now = Date.now();
      setBlocked(isPoster && now < CAMPAIGN_START ? 'not_started' : isPoster && now >= CAMPAIGN_END ? 'ended' : 'not_found');
    }
    findCard().finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [cardId, reloadKey, lockedShopping, channel]);

  // Al cambiar de pantalla (resultado o aviso), el foco pasa al título para que los lectores de pantalla lo anuncien.
  useEffect(() => { if (result || (blocked && blocked !== 'already')) headingRef.current?.focus(); }, [result, blocked]);

  // La lluvia de la revelación cae una sola vez; después se retira del DOM.
  useEffect(() => {
    if (phase !== 'reveal' || !result) return;
    const timer = window.setTimeout(() => setPhase('settled'), REVEAL_MS[result.status]);
    return () => window.clearTimeout(timer);
  }, [phase, result]);

  const play = useCallback(async (mode: 'toque' | 'replay' = 'toque') => {
    if (!payload?.campaign || inFlight.current) return;
    inFlight.current = true;
    const animated = mode === 'toque';
    const reduced = prefersReducedMotion();
    const sound = readSoundPreference();
    const startedAt = performance.now();
    setSubmitting(true);
    setError('');
    if (animated) {
      setCalm(reduced);
      setPhase('touch');
      playFeedback.spinStart(sound);
    }
    try {
      idempotencyKey.current ??= crypto.randomUUID();
      const response = await fetch('/api/participations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shoppingSlug: shopping, cardId, idempotencyKey: idempotencyKey.current }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const detail = typeof data.error === 'string' ? data.error : '';
        switch (data.code) {
          case 'REGISTRATION_REQUIRED': setRegistered(false); setShowRegistration(true); return;
          case 'ALREADY_PARTICIPATED': setBlocked('already'); return;
          case 'CAMPAIGN_CLOSED': setBlocked(/todav[ií]a no/i.test(detail) ? 'not_started' : /finaliz/i.test(detail) ? 'ended' : 'inactive'); return;
          case 'CARD_NOT_FOUND':
          case 'CAMPAIGN_NOT_FOUND': setBlocked('not_found'); return;
          case 'CARD_INACTIVE': setBlocked('inactive'); return;
          case 'RETRY_TRANSACTION': setError('Hay muchas personas jugando a la vez. Tocá de nuevo en unos segundos.'); return;
          default:
            setError(response.status >= 500 ? 'No pudimos registrar tu toque. Tocá de nuevo en unos segundos.' : detail || 'No pudimos registrar tu toque.');
            return;
        }
      }
      if (data.status !== 'won' && data.status !== 'no_prize') { setError('No pudimos confirmar el resultado. Tocá de nuevo.'); return; }
      // Un toque ya jugado se muestra directo: la fiesta es solo para el toque recién hecho.
      const fresh = animated && !data.alreadyParticipated;
      if (fresh && !reduced) await wait(Math.max(0, MIN_TOUCH_MS - (performance.now() - startedAt)));
      setRegistered(true);
      setBlocked(null);
      setResult(data as PlayResult);
      setPhase(fresh ? 'reveal' : 'idle');
      if (fresh) {
        // Sin premio no suena nada: solo un pulso corto, igual que al tocar.
        if (data.status === 'won') playFeedback.win(sound); else playFeedback.noPrize(false);
      }
    } catch {
      setError('No pudimos conectar. Revisá tu conexión y tocá de nuevo: tu toque no se pierde.');
    } finally {
      setSubmitting(false);
      inFlight.current = false;
      // Si el toque no terminó en resultado (error, registro pendiente), la esfera vuelve a su lugar.
      setPhase((current) => (current === 'touch' ? 'idle' : current));
    }
  }, [cardId, payload, shopping]);

  function startPlay() {
    if (submitting || loading || inFlight.current || !payload?.campaign) return;
    if (!registered) { setShowRegistration(true); return; }
    void play();
  }

  async function copyCode() {
    if (!result?.redeemCode) return;
    try {
      await navigator.clipboard.writeText(result.redeemCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setError('No pudimos copiar el código. Podés mantenerlo presionado para seleccionarlo.');
    }
  }

  const brand = getShoppingBrand(shopping);
  const won = result?.status === 'won';
  const replay = Boolean(result?.alreadyParticipated);
  const view: View = result ? (won ? 'won' : 'no_prize') : blocked ?? 'ready';
  const cardKnown = Boolean(payload?.campaign) || view === 'not_started' || view === 'ended' || (loading && Boolean(lockedShopping));
  const wish = cardKnown ? wishForCard(shopping, cardId) : null;
  const prizeName = cleanPrizeName(result?.prize?.name);
  const merchants = won
    ? formatMerchants(payload?.prizes?.find((prize) => (result?.prize?.id && prize.id === result.prize.id) || prize.name === result?.prize?.name)?.merchants, 4)
    : null;
  const foundCount = result?.collectionProgress?.count ?? payload?.collectionProgress?.count;
  const remaining = typeof payload?.cardCount === 'number' && typeof foundCount === 'number' ? Math.max(payload.cardCount - foundCount, 0) : null;
  const keepLooking = remaining === null
    ? 'Seguí buscando esferas por el shopping.'
    : remaining === 0
      ? 'Ya encontraste todas las esferas.'
      : `Seguí buscando esferas: te ${remaining === 1 ? 'queda 1' : `quedan ${remaining}`} por encontrar.`;

  const soldOut = view === 'no_prize' && !replay ? result?.soldOutMessage : undefined;
  const [titlePlain, titleGold] = replay ? (won ? ['Acá ya', 'ganaste'] : TITLES.already) : soldOut ? splitTitle(soldOut.title) : TITLES[view];
  // `fresh`: el resultado viene de un toque recién hecho (no de una repetición), con su revelación animada.
  const fresh = Boolean(result) && (phase === 'reveal' || phase === 'settled');
  const lead = soldOut
    ? soldOut.text
    : replay
    ? won ? 'Cada esfera se juega una sola vez. Este es el premio que te tocó.' : 'Cada esfera se juega una sola vez, y en esta no hubo premio.'
    : view === 'no_prize' && fresh && wish ? `Tu deseo de ${wish} ya está en el aire. Tu toque navideño quedó registrado.` : view === 'won' && result?.prize?.redeemHint ? 'Guardá este código: lo vas a usar para canjear tu premio.' : LEADS[view];
  const touching = phase === 'touch' && view === 'ready';
  const revealing = phase === 'reveal' && result ? result.status : undefined;
  // Las partículas solo se montan si la persona no pidió reducir el movimiento.
  const fx = !calm;
  const prizeWords = fresh && fx ? prizeName.split(/\s+/).filter(Boolean) : null;
  const busy = loading || submitting;
  const homeLabel = view === 'not_found' || view === 'inactive' || view === 'not_started' ? `Ir a ${brand.shortName}` : 'Ver mis premios';

  return (
    <main
      className={`${styles.shell} ${playfairItalic.variable}`}
      data-shopping={shopping}
      data-view={view}
      data-reveal={revealing}
      data-fresh={fresh || undefined}
      style={brandCssVariables(brand, payload?.shopping?.brandSettings) as CSSProperties}
    >
      <Sparkle className={`${styles.sparkle} ${styles.sparkleA}`} />
      <Sparkle className={`${styles.sparkle} ${styles.sparkleB}`} />
      <Sparkle className={`${styles.sparkle} ${styles.sparkleC}`} />
      <AmbientSnow />
      {revealing && fx && <RevealRain kind={revealing} />}

      <header className={styles.top}>
        <Link className={styles.logoPlate} data-bare={WHITE_LOGOS.has(shopping) && !logoFailed ? true : undefined} href={`/${shopping}`} aria-label={`${brand.name}, ir al inicio`}>
          {brand.logo.src && !logoFailed
            ? <Image src={brand.logo.src} alt="" width={168} height={48} priority onError={() => setLogoFailed(true)} />
            : <span className={styles.wordmark}>{brand.name}</span>}
        </Link>
      </header>

      <section className={styles.stage}>
        <h1 ref={headingRef} tabIndex={-1} className={styles.title}>
          <span>{titlePlain}</span>{' '}
          <em>{titleGold}</em>
        </h1>
        {wish && (
          <div className={styles.sphereWrap} data-busy={(submitting && !touching) || undefined} data-touch={touching || undefined}>
            <div className={styles.fxBack} aria-hidden="true">
              <span className={styles.glow} />
              {touching && fx && <TouchRipples />}
            </div>
            <div className={styles.sphere} data-long={wish.length > 7 || undefined} aria-hidden="true"><span>{wish}</span></div>
            <div className={styles.fxFront} aria-hidden="true">
              {touching && fx && <TouchDust />}
              {revealing === 'won' && fx && <BurstFx />}
            </div>
            <p className={styles.wish}>{WISH_LABEL[wish]}</p>
          </div>
        )}
        {/* Lista para tocar, la esfera ya dice su deseo: no se repite la descripción de la campaña. */}
        {!(view === 'ready' && wish && !replay) && <p className={styles.lead}>{lead}</p>}
      </section>

      <section className={styles.band} aria-live="polite" aria-busy={busy}>
        {won && (
          <div className={styles.prize}>
            <h2 className={styles.prizeName}>
              {prizeWords
                // Cada palabra entra con un pequeño retraso; los espacios reales quedan entre los `span`, así se lee igual que el texto plano.
                ? prizeWords.map((word, index) => <Fragment key={index}>{index > 0 && ' '}<span style={{ '--i': Math.min(index, 7) } as CSSProperties}>{word}</span></Fragment>)
                : prizeName}
            </h2>
            {result?.prize?.description && <p className={styles.prizeDesc} style={{ whiteSpace: 'pre-line' }}>{result.prize.description}</p>}
            {result?.redeemCode && (
              <div className={styles.voucher}>
                <p className={styles.how}>{result?.prize?.redeemHint ?? 'Andá al local con tu DNI y mostrá este QR. Si no se puede escanear, dictá el código.'}</p>
                {result.redeemQr && <Image unoptimized src={result.redeemQr} width={240} height={240} alt={`Código QR de canje para ${prizeName || 'tu premio'}`} />}
                <code className={styles.code} aria-label={`Código de canje ${result.redeemCode}`}>{result.redeemCode}</code>
                <button type="button" className={styles.copy} onClick={copyCode}>{copied ? <CheckIcon /> : <CopyIcon />}{copied ? 'Código copiado' : 'Copiar código'}</button>
                <span className="sr-only" role="status">{copied ? 'Código copiado al portapapeles' : ''}</span>
              </div>
            )}
            <ul className={styles.facts}>
              {result?.expiresAt && <li><ClockIcon /><span>Válido hasta el {new Date(result.expiresAt).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' })}</span></li>}
              {merchants && <li><StoreIcon /><span>Canjealo en {merchants}</span></li>}
            </ul>
            <p className={styles.note}>{result?.redeemCode ? 'También quedó guardado en tus premios.' : 'Lo encontrás guardado en tus premios.'}</p>
          </div>
        )}

        {(result || view === 'already') && (
          <p className={styles.message}>
            {!won && result?.instantPrizeLimitReached && result.priorInstantPrize?.name
              ? `Ya ganaste tu premio de esta campaña (${cleanPrizeName(result.priorInstantPrize.name)}). Este toque igual quedó registrado. `
              : ''}
            {soldOut ? 'Tu toque quedó registrado. Si ganaste premios antes, seguí usándolos en los locales.' : keepLooking}
          </p>
        )}

        {/* El conteo del sorteo solo se muestra si la campaña tiene activada la recompensa de sorteo. */}
        {result?.completionReward?.enabled && typeof result.raffleEntriesCount === 'number' && (
          <p className={styles.note}>Participaciones acumuladas para el sorteo final: <strong>{result.raffleEntriesCount}</strong></p>
        )}

        {result?.completionReward?.unlocked && (
          <div className={styles.reward} data-testid="completion-reward-credential">
            <h2>{result.completionReward.justUnlocked ? '¡Encontraste todas las esferas!' : 'Ya encontraste todas las esferas'}</h2>
            <p className={styles.rewardMode}>
              {result.completionReward.mode === 'EXCLUSIVE_DRAW' ? 'Tenés acceso al sorteo exclusivo.' : 'Sumaste una participación extra en el sorteo final.'}
            </p>
            <p>{result.completionReward.terms}</p>
            {result.completionReward.referenceId && <p>Referencia: <code>{result.completionReward.referenceId}</code></p>}
          </div>
        )}

        {error && <p className={styles.error} role="alert">{error}</p>}

        {view === 'ready' && (
          <>
            <button type="button" className={styles.primary} onClick={startPlay} disabled={busy || !payload?.campaign}>
              {loading ? 'Buscando la esfera…' : submitting ? 'Haciendo tu toque…' : error ? 'Reintentar mi toque' : 'Hacer mi toque'}
            </button>
            <p className={styles.hint}>
              {loading ? ' ' : registered
                ? firstName ? `Hola, ${firstName}. Un toque y listo.` : 'Ya tenés tus datos guardados. Un toque y listo.'
                : 'La primera vez te pedimos tus datos.'}
            </p>
          </>
        )}
        {view === 'offline' && (
          <button type="button" className={styles.primary} onClick={() => setReloadKey((key) => key + 1)} disabled={loading}>
            {loading ? 'Buscando la esfera…' : 'Reintentar'}
          </button>
        )}
        {view === 'already' && (
          <button type="button" className={styles.secondary} onClick={() => void play('replay')} disabled={busy || !payload?.campaign}>
            {submitting ? 'Buscando tu resultado…' : 'Ver qué me tocó acá'}
          </button>
        )}
        {view === 'ready' || view === 'offline'
          ? <Link className={styles.textLink} href={`/${shopping}`}>Ver mis premios</Link>
          : <Link className={styles.primary} href={`/${shopping}`}>{homeLabel}</Link>}
      </section>

      {showRegistration && (
        <ParticipantRegistration
          shopping={shopping}
          campaignName={payload?.campaign?.name}
          rulesUrl={payload?.campaign?.rulesUrl}
          submitLabel="Guardar"
          onDismiss={() => setShowRegistration(false)}
          onSuccess={(data) => {
            setRegistered(true);
            if (data.firstName) setFirstName(data.firstName);
            setShowRegistration(false);
            // El toque sigue solo: no hace falta volver a tocar el botón.
            void play();
          }}
        />
      )}
    </main>
  );
}

/** Parte un título en dos (la segunda mitad va en dorado), por ejemplo "¡Premios agotados!" → ["¡Premios", "agotados!"]. */
function splitTitle(title: string): [string, string] {
  const words = title.trim().split(/\s+/);
  if (words.length < 2) return ['', title.trim()];
  const half = Math.ceil(words.length / 2);
  return [words.slice(0, half).join(' '), words.slice(half).join(' ')];
}
