'use client';

// Aplicación de la campaña "Toque Navideño" para los tres shoppings.
// El toque se hace siempre desde la página de cada esfera (/<shopping>/<id>, a la que llevan el QR y el NFC);
// acá la persona ve sus toques, las esferas que le faltan, los premios posibles y los que ya ganó.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import Image from 'next/image';
import { brandCssVariables, getShoppingBrand, type ShoppingBrandId } from '@/lib/brand';
import styles from './campaign-app.module.css';
import { CouponWallet } from './coupon-wallet';
import { campaignEndLabel } from '@/lib/countdown';
import { formatMerchants } from '@/lib/merchant-list';
import { TOQUE_IDS, WISHES, normalizeCardCode, wishForCard } from '@/lib/toques';

type Prize = { id: string; name: string; description?: string | null; imageUrl?: string | null; remainingStock: number; available: boolean; merchants?: string[] };
type PublicCampaign = {
  shopping?: { slug: string; name: string; brandSettings?: Record<string, unknown> };
  campaign?: { id: string; name: string; startsAt: string; endsAt: string; rulesUrl?: string | null; settings?: Record<string, unknown> } | null;
  prizes?: Prize[];
  cardCount?: number;
  clue?: { text: string; forNextCard?: boolean } | null;
  collectionProgress?: { count: number; cardIds: string[] };
  replayCardIds?: string[];
  pendingPrizes?: { count: number; expiresAt: string | null } | null;
  firstName?: string | null;
};
type View = 'inicio' | 'esferas' | 'premios' | 'mis-premios';

const VIEWS: Array<{ id: View; label: string }> = [
  { id: 'inicio', label: 'Inicio' },
  { id: 'esferas', label: 'Esferas' },
  { id: 'premios', label: 'Premios' },
  { id: 'mis-premios', label: 'Mis premios' },
];
// Los nombres anteriores de las pestañas siguen abriendo la sección equivalente.
const HASH_VIEWS: Record<string, View> = { inicio: 'inicio', esferas: 'esferas', descubrir: 'esferas', jugar: 'esferas', premios: 'premios', 'mis-premios': 'mis-premios', progreso: 'mis-premios' };
const HERO_PHOTOS: Record<ShoppingBrandId, string> = { centenario: '/campaign/centenario/fachada-oficial.webp', uniplaza: '/campaign/uniplaza/fachada-oficial.jpg', sarmiento: '/campaign/sarmiento/fachada-oficial.jpg' };
const LOGO_SIZES: Record<ShoppingBrandId, [number, number]> = { centenario: [584, 161], uniplaza: [662, 172], sarmiento: [996, 591] };

/** Quita las marcas técnicas de los premios de demostración para mostrar un título limpio. */
export function formatPrizeName(raw?: string | null): { title: string; isDemo: boolean } {
  if (!raw) return { title: 'Premio', isDemo: false };
  const isDemo = /DEMO|SIN VALOR COMERCIAL/i.test(raw);
  const clean = raw.replace(/^DEMO\s*[—·-]\s*SIN VALOR COMERCIAL\s*[·—-]?\s*/i, '').replace(/\s+/g, ' ').trim();
  return { title: clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : raw, isDemo };
}

export function CampaignExperience({ initialShopping }: { initialShopping: ShoppingBrandId }) {
  const shopping = initialShopping;
  const brand = getShoppingBrand(shopping);
  const [view, setView] = useState<View>('inicio');
  const [campaign, setCampaign] = useState<PublicCampaign | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const posterIds = TOQUE_IDS[shopping] ?? [];
  const collectedIds = campaign?.collectionProgress?.cardIds ?? [];
  const total = campaign?.cardCount || posterIds.length || 10;
  const collected = collectedIds.length;
  const prizes = campaign?.prizes ?? [];
  const replayIds = campaign?.replayCardIds ?? [];
  const replayCounts = replayIds.reduce((map, id) => map.set(wishForCard(shopping, id), (map.get(wishForCard(shopping, id)) ?? 0) + 1), new Map<string, number>());
  const pending = campaign?.pendingPrizes ?? null;
  const [pendingHidden, setPendingHidden] = useState(false);
  useEffect(() => { try { setPendingHidden(sessionStorage.getItem('toque:pendingPrizesHidden') === '1'); } catch { /* sin almacenamiento: se muestra */ } }, []);
  const hidePending = () => { setPendingHidden(true); try { sessionStorage.setItem('toque:pendingPrizesHidden', '1'); } catch { /* sin almacenamiento */ } };
  const homeNotice = readHomeNotice(campaign?.campaign?.settings);
  const [homeNoticeHidden, setHomeNoticeHidden] = useState(false);
  useEffect(() => { try { setHomeNoticeHidden(sessionStorage.getItem('toque:homeNoticeHidden') === '1'); } catch { /* sin almacenamiento: se muestra */ } }, []);
  const hideHomeNotice = () => { setHomeNoticeHidden(true); try { sessionStorage.setItem('toque:homeNoticeHidden', '1'); } catch { /* sin almacenamiento */ } };
  const pendingVisible = Boolean(pending && pending.count > 0 && !pendingHidden);
  const replayNames = [...replayCounts].map(([wish, count]) => (count > 1 ? `${wish} (${count})` : wish)).join(', ');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const cardParam = params.get('card');
    // Los enlaces viejos con ?card= van directo a la página de esa esfera.
    if (cardParam && /^[a-zA-Z0-9_-]{1,40}$/.test(cardParam)) {
      window.location.replace(`/${shopping}/${encodeURIComponent(normalizeCardCode(cardParam))}`);
      return;
    }
    const fromHash = HASH_VIEWS[window.location.hash.replace('#', '')];
    if (fromHash) setView(fromHash);
  }, [shopping]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setNotice('');
    fetch(`/api/campaigns/${shopping}/public`, { signal: controller.signal, cache: 'no-store' })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) throw Object.assign(new Error(payload.error || 'No pudimos consultar la campaña.'), { status: response.status });
        setCampaign(payload);
      })
      .catch((caught: unknown) => {
        if (caught instanceof Error && caught.name === 'AbortError') return;
        setCampaign(null);
        const status = (caught as { status?: number }).status;
        // Sin campaña activa el servidor responde 404: no es un fallo de conexión.
        if (status === 404) setNotice('El toque navideño va del 1 al 24 de diciembre. ¡Volvé esos días a buscar las esferas!');
        else setError(status ? 'La campaña no está disponible en este momento. Probá de nuevo en unos minutos.' : 'No pudimos conectar. Revisá tu conexión y probá de nuevo.');
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [shopping, reloadKey]);

  function goTo(next: View) {
    setView(next);
    window.history.replaceState(null, '', `#${next}`);
    window.scrollTo({ top: 0 });
  }

  const endLabel = campaign?.campaign?.endsAt ? campaignEndLabel(campaign.campaign.endsAt) : null;
  const retry = () => setReloadKey((key) => key + 1);

  return (
    <div className={styles.stage} data-testid="campaign-stage" data-shopping={shopping} style={brandCssVariables(brand, campaign?.shopping?.brandSettings) as CSSProperties}>
      <aside className={styles.stageArt} aria-hidden="true">
        <div className={styles.stagePhotoWrap}>
          <Image src={HERO_PHOTOS[shopping]} alt="" fill sizes="50vw" priority className={styles.stagePhoto} />
          <div className={styles.stageOverlay} />
        </div>
        <div className={styles.stageEditorial}>
          <p className={styles.stageHeadline}>Llegó el toque <em>Navideño</em></p>
          <p>Encontrá las esferas con deseos para el mundo, hacé tu toque y llevate un premio para vos.</p>
        </div>
      </aside>

      <main className={styles.app} data-view={view}>
        <header className={styles.topbar}>
          <a className={styles.brand} href="#inicio" onClick={(event) => { event.preventDefault(); goTo('inicio'); }}>
            {brand.logo.src ? (
              <span className={styles.brandLogo}>
                <Image src={brand.logo.src} alt={brand.logo.alt} width={LOGO_SIZES[shopping][0]} height={LOGO_SIZES[shopping][1]} unoptimized priority style={{ height: shopping === 'sarmiento' ? 44 : 34, width: 'auto' }} />
              </span>
            ) : (
              <span className={styles.brandMonogram} aria-hidden="true">{brand.shortName.charAt(0)}</span>
            )}
            <span className={styles.brandCopy}><strong className={brand.logo.src ? styles.srOnly : undefined}>{brand.name}</strong></span>
          </a>
          <div className={styles.topActions}>
            <button type="button" className={styles.progressChip} onClick={() => goTo('esferas')} title="Ver tus toques navideños">
              <span className={styles.progressChipDot} aria-hidden="true" />
              <b>{collected}/{total}</b> <small>toques</small>
            </button>
          </div>
        </header>

        {notice && <p className={styles.campaignNotice} role="status">{notice}</p>}
        {error && (
          <div className={styles.stateAlert} role="alert">
            <div><strong>No pudimos cargar la campaña</strong><span>{error}</span></div>
            <button type="button" onClick={retry}>Reintentar</button>
          </div>
        )}

        {replayIds.length > 0 && (
          <div className={styles.replayNotice} role="status">
            <span className={styles.replayIcon} aria-hidden="true">🎁</span>
            <div>
              <strong>{campaign?.firstName ? `${campaign.firstName}, ¡volvé` : '¡Volvé'} a tocar {replayIds.length === 1 ? 'tu esfera' : `tus ${replayIds.length} esferas`} y ganá un premio!</strong>
              <span>{replayIds.length === 1 ? 'Esta esfera no te dio premio y ya podés volver a tocarla' : 'Estas esferas no te dieron premio y ya podés volver a tocarlas'}: <b>{replayNames}</b>.</span>
              {view !== 'esferas' && <button type="button" onClick={() => goTo('esferas')}>Ver las esferas →</button>}
            </div>
          </div>
        )}

        {pending && pending.count > 0 && !pendingHidden && view !== 'mis-premios' && (() => {
          const days = pending.expiresAt ? daysLeft(pending.expiresAt) : null;
          const lastDay = pending.expiresAt ? lastValidDay(pending.expiresAt) : null;
          return (
            <div className={styles.pendingNotice} role="status">
              <span className={styles.pendingIcon} aria-hidden="true">🎟️</span>
              <div>
                <strong>{campaign?.firstName ? `${campaign.firstName}, tenés` : 'Tenés'} {pending.count === 1 ? '1 premio sin usar' : `${pending.count} premios sin usar`}</strong>
                <span>{lastDay ? <>{pending.count === 1 ? 'Vence' : 'Vencen'} el <b>{lastDay}</b>{days !== null ? <> · {days <= 0 ? <b>¡último día!</b> : days === 1 ? <>queda <b>1 día</b></> : <>quedan <b>{days} días</b></>}</> : null}. </> : null}Mostrá el código en cada local antes de pagar.</span>
                <button type="button" onClick={() => goTo('mis-premios')}>Ver mis premios →</button>
              </div>
              <button type="button" className={styles.pendingClose} onClick={hidePending} aria-label="Ocultar aviso">×</button>
            </div>
          );
        })()}

        {/* Aviso general de la campaña (p. ej. premios agotados). Si ya se ve el aviso de premios sin usar, no se repite. */}
        {homeNotice && !homeNoticeHidden && !pendingVisible && view !== 'mis-premios' && (
          <div className={styles.pendingNotice} role="status" data-testid="home-notice">
            <span className={styles.pendingIcon} aria-hidden="true">🎄</span>
            <div>
              {homeNotice.title && <strong>{homeNotice.title}</strong>}
              <span>{homeNotice.text}</span>
              <button type="button" onClick={() => goTo('mis-premios')}>Ver mis premios →</button>
            </div>
            <button type="button" className={styles.pendingClose} onClick={hideHomeNotice} aria-label="Ocultar aviso">×</button>
          </div>
        )}

        <div className={styles.screen}>
          {view === 'inicio' && (
            <HomeScreen brandName={brand.name} shopping={shopping} firstName={campaign?.firstName} collectedIds={collectedIds} total={total} prizeCount={prizes.length} endLabel={endLabel} onGo={goTo} />
          )}
          {view === 'esferas' && (
            <SpheresScreen shopping={shopping} posterIds={posterIds} collectedIds={collectedIds} total={total} clue={campaign?.clue?.text} />
          )}
          {view === 'premios' && <PrizesScreen prizes={prizes} loading={loading} hasCampaign={Boolean(campaign?.campaign)} onGo={goTo} />}
          {view === 'mis-premios' && <MyPrizesScreen shopping={shopping} collected={collected} total={total} rulesUrl={campaign?.campaign?.rulesUrl} onGo={goTo} />}
        </div>

        <div className={styles.tabSpacer} aria-hidden="true" />

        <nav className={styles.tabbar} aria-label="Secciones de la campaña">
          {VIEWS.map((item) => (
            <button key={item.id} type="button" className={`${styles.tab} ${view === item.id ? styles.tabActive : ''}`} aria-current={view === item.id ? 'page' : undefined} onClick={() => goTo(item.id)}>
              <Icon name={item.id} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
      </main>
    </div>
  );
}

function HomeScreen({ brandName, shopping, firstName, collectedIds, total, prizeCount, endLabel, onGo }: {
  brandName: string; shopping: ShoppingBrandId; firstName?: string | null; collectedIds: string[]; total: number; prizeCount: number; endLabel: string | null; onGo: (view: View) => void;
}) {
  const collected = collectedIds.length;
  const percent = Math.min(100, Math.round((collected / Math.max(total, 1)) * 100));
  return (
    <section className={`${styles.home} ${styles.xmasHome}`} aria-labelledby="home-title">
      {/* Portada de campaña: mismo lenguaje que el cartel impreso (rojo, dorado y estrellas). */}
      <div className={styles.xmasHero}>
        <XmasSky />
        <h1 id="home-title" className={styles.xmasTitle}>
          <span className={styles.xmasTitleLead}>Llegó el toque</span>
          <em className={styles.xmasTitleWord}>Navideño</em>
        </h1>
        <p className={styles.xmasHeroText}><b>Encontrá las esferas con deseos</b> para el mundo, hacé tu toque y llevate un premio para vos.</p>
        <div className={styles.xmasHeroActions}>
          <button type="button" className={styles.xmasCta} onClick={() => onGo('esferas')}>Ver las esferas <span aria-hidden="true">→</span></button>
          <button type="button" className={styles.xmasGhost} onClick={() => onGo('premios')}>Ver premios</button>
        </div>
        <p className={styles.xmasHeroPlace}>En {brandName}{endLabel ? ` · ${endLabel}` : ''}</p>
      </div>

      <section className={styles.toquesPanel} aria-labelledby="toques-title">
        <div className={styles.toquesHeader}>
          <h2 id="toques-title">{firstName ? `${firstName}, tus toques navideños` : 'Tus toques navideños'}</h2>
          <span className={styles.toquesCount}>{collected} de {total}</span>
        </div>
        <div className={styles.toquesBar} aria-hidden="true"><span style={{ width: `${percent}%` }} /></div>
        <button type="button" className={styles.toquesGrid} onClick={() => onGo('esferas')} aria-describedby="toques-hint">
          {Array.from({ length: total }, (_, index) => {
            const foundId = collectedIds[index];
            return (
              <span key={index} className={`${styles.toque} ${foundId ? styles.toqueFound : ''}`}>
                <span className={styles.toqueBall} aria-hidden="true">{foundId ? '✓' : index + 1}</span>
                <small>{foundId ? wishForCard(shopping, foundId) : 'Falta'}</small>
              </span>
            );
          })}
        </button>
        <p id="toques-hint" className={styles.toquesHint}>
          {collected >= total ? '¡Encontraste todas las esferas! Gracias por sumar tus deseos.' : 'Cada esfera es un toque: un deseo para el mundo y un premio para vos.'}
        </p>
        {collected > 0 && <button type="button" className={styles.xmasLinkButton} onClick={() => onGo('mis-premios')}>Ver mis premios →</button>}
      </section>

      <section className={styles.xmasSteps} aria-labelledby="steps-title">
        <h2 id="steps-title">Cómo participar</h2>
        <ol>
          <li><StepIcon kind="search" /><div><b>Encontrá una esfera</b><span>Hay {total} repartidas por el shopping, cada una con un deseo.</span></div></li>
          <li><StepIcon kind="scan" /><div><b>Hacé tu toque</b><span>Escaneá el QR con la cámara o acercá el celular a la esfera.</span></div></li>
          <li><StepIcon kind="spark" /><div><b>Descubrí la magia de la Navidad y ganá</b><span>Cada toque revela un deseo para el mundo y un premio para vos, al instante.</span></div></li>
          <li><StepIcon kind="gift" /><div><b>Retirá tu premio</b><span>Mostrá tu DNI y tu código en el local adherido, hasta el 24 de diciembre.</span></div></li>
        </ol>
        <HowToPlay total={total} brandName={brandName} />
        <a className={styles.basesLink} href={`/${shopping}/bases`}>Bases y condiciones</a>
        {prizeCount > 0 && <button type="button" className={styles.xmasClue} onClick={() => onGo('premios')}><span>{prizeCount} premios distintos para ganar</span><b aria-hidden="true">Ver →</b></button>}
      </section>

      <div className={styles.homeShare}><ShareButton brandName={brandName} /></div>
    </section>
  );
}

/** Grilla de esferas: una por cartel, con su deseo y si ya recibió el toque. */
function SpheresScreen({ shopping, posterIds, collectedIds, total, clue }: { shopping: ShoppingBrandId; posterIds: readonly string[]; collectedIds: string[]; total: number; clue?: string }) {
  const found = new Set(collectedIds);
  // Con los carteles impresos se sabe qué esfera es cada una; si la campaña usa otros códigos, se muestran por orden de hallazgo.
  const known = posterIds.length === total && collectedIds.every((id) => posterIds.includes(id));
  const spheres = Array.from({ length: total }, (_, index) => {
    const id = known ? posterIds[index] : collectedIds[index];
    const done = known ? found.has(posterIds[index]) : Boolean(collectedIds[index]);
    const wish = known ? WISHES[index % WISHES.length] : id ? wishForCard(shopping, id) : null;
    return { number: index + 1, done, wish };
  });
  const missing = total - collectedIds.length;

  return (
    <section className={styles.xmasScreen} aria-labelledby="spheres-title">
      <div className={styles.xmasScreenHead}>
        <h2 id="spheres-title">Esferas con deseos</h2>
        <p>{missing > 0 ? `Te ${missing === 1 ? 'falta 1 esfera' : `faltan ${missing} esferas`}. Buscalas por el shopping y hacé tu toque.` : '¡Encontraste todas las esferas!'}</p>
      </div>

      <ul className={styles.sphereGrid}>
        {spheres.map((sphere) => (
          <li key={sphere.number} className={`${styles.sphereCard} ${sphere.done ? styles.sphereDone : ''}`}>
            <span className={styles.sphereBall} aria-hidden="true">{sphere.done ? '✓' : sphere.number}</span>
            <b>{sphere.wish ?? `Esfera ${sphere.number}`}</b>
            <small>{sphere.done ? 'Toque hecho' : 'Por encontrar'}</small>
          </li>
        ))}
      </ul>

      {clue && missing > 0 && (
        <div className={styles.xmasNote}><b>Pista</b><p>{clue}</p></div>
      )}

      <p className={styles.xmasNote}><b>Cómo hacer tu toque</b><br />Escaneá el código QR de la esfera con la cámara o acercá el celular a la etiqueta NFC. No hace falta escribir nada.</p>
    </section>
  );
}

/** Premios que se pueden ganar en este shopping. */
function PrizesScreen({ prizes, loading, hasCampaign, onGo }: { prizes: Prize[]; loading: boolean; hasCampaign: boolean; onGo: (view: View) => void }) {
  return (
    <section className={styles.xmasScreen} aria-labelledby="prizes-title">
      <div className={styles.xmasScreenHead}>
        <h2 id="prizes-title">Premios para ganar</h2>
        <p>En cada esfera te toca un premio al azar entre los disponibles del día.</p>
      </div>
      {loading && <p className={styles.xmasEmpty} role="status">Cargando premios…</p>}
      {!loading && prizes.length === 0 && (
        <p className={styles.xmasEmpty}>{hasCampaign ? 'Los premios se publican acá en cuanto estén cargados.' : 'Los premios se publican cuando empiece la campaña.'}</p>
      )}
      <ul className={styles.prizeList}>
        {prizes.map((prize) => {
          const out = !prize.available || prize.remainingStock <= 0;
          const where = formatMerchants(prize.merchants, 4);
          return (
            <li key={prize.id} className={`${styles.prizeItem} ${out ? styles.prizeOut : ''}`}>
              <StepIcon kind="gift" />
              <div>
                <b>{formatPrizeName(prize.name).title}</b>
                {prize.description && <p style={{ whiteSpace: 'pre-line' }}>{prize.description}</p>}
                {where && <small>Se retira en {where}</small>}
              </div>
              <span className={styles.prizeState}>{out ? 'Agotado' : 'Disponible'}</span>
            </li>
          );
        })}
      </ul>
      <button type="button" className={styles.xmasLinkButton} onClick={() => onGo('mis-premios')}>Ver los premios que ya gané →</button>
    </section>
  );
}

/** Premios ganados (con su QR para el local) y avance de toques. */
function MyPrizesScreen({ shopping, collected, total, rulesUrl, onGo }: { shopping: ShoppingBrandId; collected: number; total: number; rulesUrl?: string | null; onGo: (view: View) => void }) {
  const missing = total - collected;
  return (
    <section className={styles.xmasScreen} aria-labelledby="mine-title">
      <div className={styles.xmasScreenHead}>
        <h2 id="mine-title">Mis premios</h2>
        <p>Mostrá el QR de cada premio en el local adherido para retirarlo.</p>
      </div>
      <button type="button" className={styles.mineSummary} onClick={() => onGo('esferas')}>
        <b>{collected} de {total}</b>
        <span>{missing <= 0 ? 'Hiciste todos tus toques navideños' : `toques hechos · te ${missing === 1 ? 'falta 1 esfera' : `faltan ${missing} esferas`}`}</span>
        <i aria-hidden="true">→</i>
      </button>
      <CouponWallet shopping={shopping} />
      {rulesUrl && <a className={styles.xmasLinkButton} href={rulesUrl} target="_blank" rel="noreferrer">Bases y condiciones ↗</a>}
    </section>
  );
}

// Cielo decorativo de la portada: estrellas doradas y polvo de brillo, como en el cartel de la campaña.
function XmasSky() {
  const star = 'M12 1.5l2.7 6.6 7.1.6-5.4 4.7 1.7 6.9L12 16.6 5.9 20.3l1.7-6.9L2.2 8.7l7.1-.6z';
  const dust = [[70, 96, 1.6], [104, 78, 1.1], [140, 66, 1.8], [176, 60, 1.2], [210, 52, 1.6], [250, 40, 1.1], [120, 104, 1], [196, 84, 1], [300, 110, 1.4], [44, 130, 1.1], [330, 150, 1], [160, 94, 0.9]];
  return (
    <svg className={styles.xmasSky} viewBox="0 0 360 200" preserveAspectRatio="xMidYMin slice" aria-hidden="true" focusable="false">
      <g fill="currentColor">
        <path d={star} transform="translate(18 6) scale(2.1)" />
        <path d={star} transform="translate(286 -4) scale(3)" />
        <path d={star} transform="translate(232 70) scale(.7)" opacity=".7" />
        {dust.map(([cx, cy, r]) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={r} opacity=".75" />)}
      </g>
    </svg>
  );
}

/** Ayuda "Cómo se juega": el paso a paso completo en una ventana, sin salir de la portada. */
function HowToPlay({ total, brandName }: { total: number; brandName: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const steps: Array<[string, string]> = [
    ['Buscá las esferas', `En ${brandName} hay ${total} esferas navideñas. Cada una tiene un cartel con un código QR y un deseo: Paz, Amor, Salud, Felicidad o Éxitos.`],
    ['Escaneá el QR o acercá el celular', 'Abrí la cámara del celular y apuntá al código QR del cartel. Si tu celular tiene NFC, también podés apoyarlo sobre el cartel. No hace falta instalar nada.'],
    ['Completá tus datos una sola vez', 'La primera vez te pedimos nombre, apellido, DNI y celular. Solo pueden participar mayores de 18 años, y cada persona participa una sola vez con su DNI.'],
    ['Hacé tu toque', 'Tocá “Hacer mi toque”. La esfera se enciende y te muestra el deseo y el premio que ganaste.'],
    ['Guardá tu premio', 'Cada premio queda guardado en “Mis premios”, con su código y su QR. Podés volver a verlo cuando quieras desde este mismo celular.'],
    ['Retiralo en el local', 'Andá al local adherido que figura en el premio con tu DNI y mostrá el código. El local controla que el DNI sea el de quien ganó. Tenés tiempo hasta el 24 de diciembre.'],
    ['Seguí buscando', `Vale un toque por esfera y por persona. Cuantas más esferas encuentres, más premios distintos te llevás: son ${total} en total.`],
  ];
  return (
    <>
      <button type="button" className={styles.howLink} onClick={() => ref.current?.showModal()}>
        <span aria-hidden="true">?</span> Cómo se juega, paso a paso
      </button>
      <dialog ref={ref} className={styles.howDialog} aria-labelledby="how-title" onClick={(event) => { if (event.target === ref.current) ref.current?.close(); }}>
        <div className={styles.howDialogBody}>
          <header>
            <h2 id="how-title">Cómo se juega</h2>
            <button type="button" className={styles.howClose} onClick={() => ref.current?.close()} aria-label="Cerrar">×</button>
          </header>
          <ol>
            {steps.map(([title, text], index) => (
              <li key={title}><span className={styles.howNumber} aria-hidden="true">{index + 1}</span><div><b>{title}</b><p>{text}</p></div></li>
            ))}
          </ol>
          <div className={styles.howTips}>
            <b>Para tener en cuenta</b>
            <ul>
              <li>Si cambiás de celular o abrís la página con otro navegador, tocá “Ya me registré” e ingresá el mismo DNI y el mismo número: recuperás tus toques y tus premios.</li>
              <li>Los premios son personales: se entregan solo a quien presenta el DNI con el que se registró.</li>
              <li>Los premios son por sorteo al instante y están sujetos al stock de cada día.</li>
              <li>La campaña va del 1 al 24 de diciembre.</li>
            </ul>
          </div>
          <button type="button" className={styles.howDone} onClick={() => ref.current?.close()}>Entendido</button>
        </div>
      </dialog>
    </>
  );
}

function StepIcon({ kind }: { kind: 'search' | 'scan' | 'gift' | 'spark' }) {
  const paths = {
    spark: <path d="M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9zM18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" />,
    search: <><circle cx="10.8" cy="10.8" r="6.2" /><path d="m15.3 15.3 4.2 4.2" /></>,
    scan: <path d="M8 4H5a1 1 0 0 0-1 1v3m12-4h3a1 1 0 0 1 1 1v3M4 16v3a1 1 0 0 0 1 1h3m12-4v3a1 1 0 0 1-1 1h-3M8 12h8" />,
    gift: <><rect x="4" y="10" width="16" height="10" rx="1.5" /><path d="M3 7.5h18V10H3zM12 7.5V20m0-12.5c-2-4-5.5-3-4.5-1S10.5 7.5 12 7.5zm0 0c2-4 5.5-3 4.5-1S13.5 7.5 12 7.5z" /></>,
  };
  return <span className={styles.howIcon} aria-hidden="true"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">{paths[kind]}</svg></span>;
}

// Compartir la campaña con el menú nativo; sin códigos ni datos de premios. Si no hay menú nativo, copia el enlace.
function ShareButton({ brandName }: { brandName: string }) {
  const [copied, setCopied] = useState(false);
  async function share() {
    const url = window.location.origin + window.location.pathname;
    const text = `Estoy participando del Toque Navideño en ${brandName}: encontrá las esferas con deseos y llevate un premio.`;
    if (navigator.share) {
      try { await navigator.share({ title: `Toque Navideño · ${brandName}`, text, url }); } catch { /* la persona canceló */ }
      return;
    }
    try { await navigator.clipboard.writeText(`${text} ${url}`); setCopied(true); window.setTimeout(() => setCopied(false), 2200); } catch { /* sin portapapeles */ }
  }
  return <button type="button" className={styles.shareButton} onClick={share}>{copied ? 'Enlace copiado' : 'Contale a alguien'}</button>;
}

function Icon({ name }: { name: View }) {
  const paths: Record<View, ReactNode> = {
    inicio: <path d="M3.5 11 12 4l8.5 7V19a1 1 0 0 1-1 1h-5v-5h-5v5h-5a1 1 0 0 1-1-1z" />,
    esferas: <><circle cx="12" cy="14" r="7" /><path d="M10 5.5h4V7h-4zM12 3v2.5" /></>,
    premios: <><rect x="4" y="10" width="16" height="10" rx="1.5" /><path d="M3 7.5h18v2.5H3zM12 7.5V20M12 7.5C10 3.5 6.5 4.5 7.5 6.5S10.5 7.5 12 7.5zm0 0c2-4 5.5-3 4.5-1S13.5 7.5 12 7.5z" /></>,
    'mis-premios': <><path d="M5 5h14v4a2 2 0 0 0 0 4v6H5v-6a2 2 0 0 0 0-4z" /><path d="M10 9v6" /></>,
  };
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

/** Último día en que se puede usar un cupón que vence en `iso` (vence a las 00:00 del día siguiente, hora argentina). */
function lastValidDay(iso: string) {
  return new Date(new Date(iso).getTime() - 1).toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: 'numeric', month: 'numeric' });
}

/** Días que faltan (contando hoy como 0) hasta el último día válido, en hora argentina. */
function daysLeft(iso: string) {
  const ar = (date: Date) => date.toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' });
  const last = Date.parse(ar(new Date(new Date(iso).getTime() - 1)));
  const today = Date.parse(ar(new Date()));
  return Math.round((last - today) / 86_400_000);
}

/** Aviso configurable desde la campaña: settings.homeNotice = { title?, text }. */
function readHomeNotice(settings: Record<string, unknown> | undefined) {
  const raw = settings?.homeNotice;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { title, text } = raw as { title?: unknown; text?: unknown };
  if (typeof text !== 'string' || !text.trim()) return null;
  return { title: typeof title === 'string' ? title.trim() : '', text: text.trim() };
}
