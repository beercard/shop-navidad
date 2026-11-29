/**
 * Capas decorativas del toque navideño: nieve de fondo, polvo dorado mientras el toque viaja al servidor
 * y la lluvia de la revelación. Todo es CSS (solo `transform` y `opacity`); los nodos de cada fase se
 * desmontan al terminar. Nada de esto lleva información: siempre va con `aria-hidden`.
 */
import type { CSSProperties } from 'react';
import styles from './participate.module.css';

type Vars = CSSProperties & Record<`--${string}`, string | number>;

/** Generador determinista: mismas partículas en servidor y cliente, sin `Math.random` en el render. */
function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}
const round = (value: number, digits = 2) => Number(value.toFixed(digits));

const SNOW: Vars[] = (() => {
  const next = seeded(7);
  return Array.from({ length: 9 }, (_, index) => {
    const duration = 12 + next() * 9;
    return {
      '--l': `${round(4 + index * 11.2 + next() * 5)}%`,
      '--s': `${round(3 + next() * 3.5)}px`,
      '--o': round(.35 + next() * .4),
      '--x': `${round(-18 + next() * 36)}px`,
      '--t': `${round(duration)}s`,
      // Demora negativa: la nieve ya está repartida en pantalla al cargar.
      '--d': `${round(-next() * duration)}s`,
    };
  });
})();

const DUST: Vars[] = (() => {
  const next = seeded(23);
  return Array.from({ length: 8 }, (_, index) => {
    const angle = (index / 8) * Math.PI * 2 + next() * .5;
    const from = .44 + next() * .1;
    const to = .82 + next() * .28;
    return {
      '--x0': round(Math.cos(angle) * from, 3),
      '--y0': round(Math.sin(angle) * from, 3),
      '--x1': round(Math.cos(angle) * to, 3),
      // El polvo sube un poco mientras se aleja, como chispas.
      '--y1': round(Math.sin(angle) * to - .22, 3),
      '--s': `${round(5 + next() * 6)}px`,
      '--t': `${Math.round(1500 + next() * 700)}ms`,
      '--d': `${Math.round(index * 150 + next() * 90)}ms`,
    };
  });
})();

const RAYS: Vars[] = Array.from({ length: 6 }, (_, index) => ({
  '--a': `${index * 60 + 18}deg`,
  '--dist': `${118 + (index % 3) * 26}px`,
  '--s': `${index % 2 ? 12 : 16}px`,
  '--d': `${index * 35}ms`,
}));

const CONFETTI_COLORS = ['#ecd3a2', '#c39a5b', '#f6f3ec', '#ecd3a2', '#c1121f', '#c39a5b', '#f6f3ec'];
const CONFETTI: Array<{ kind: 'paper' | 'dot' | 'star'; style: Vars }> = (() => {
  const next = seeded(101);
  return Array.from({ length: 20 }, (_, index) => {
    const kind = index % 4 === 0 ? 'star' : index % 4 === 2 ? 'dot' : 'paper';
    const size = kind === 'star' ? 13 + next() * 8 : kind === 'dot' ? 5 + next() * 4 : 7 + next() * 5;
    return {
      kind,
      style: {
        '--l': `${round(3 + index * 4.8 + next() * 3)}%`,
        '--s': `${round(size)}px`,
        '--c': kind === 'star' ? '#ecd3a2' : CONFETTI_COLORS[index % CONFETTI_COLORS.length],
        '--x': `${round(-46 + next() * 92)}px`,
        '--r': `${Math.round(240 + next() * 480) * (index % 2 ? 1 : -1)}deg`,
        '--t': `${Math.round(1700 + next() * 900)}ms`,
        '--d': `${Math.round(next() * 520)}ms`,
      },
    };
  });
})();

const SOFT_SNOW: Vars[] = (() => {
  const next = seeded(55);
  return Array.from({ length: 14 }, (_, index) => ({
    '--l': `${round(4 + index * 6.8 + next() * 4)}%`,
    '--s': `${round(4 + next() * 5)}px`,
    '--c': index % 5 === 0 ? '#ecd3a2' : '#f6f3ec',
    '--x': `${round(-30 + next() * 60)}px`,
    '--r': '0deg',
    '--t': `${Math.round(2600 + next() * 1300)}ms`,
    '--d': `${Math.round(next() * 900)}ms`,
  }));
})();

/** Duración total de cada revelación: pasado este tiempo, quien la monta la retira del DOM. */
export const REVEAL_MS = { won: 3400, no_prize: 5000 } as const;

/** Nieve muy liviana detrás de todo: la página se siente viva antes del toque. */
export function AmbientSnow() {
  return (
    <div className={styles.snow} aria-hidden="true">
      {SNOW.map((style, index) => <i key={index} style={style} />)}
    </div>
  );
}

/** Mientras el toque viaja: anillos dorados que salen del centro de la esfera, detrás de ella. */
export function TouchRipples() {
  return (
    <>
      <span className={styles.ripple} />
      <span className={`${styles.ripple} ${styles.rippleLate}`} />
    </>
  );
}

/** Polvo dorado que se desprende de la esfera mientras el toque viaja. */
export function TouchDust() {
  return <><span className={styles.touchMark} />{DUST.map((style, index) => <i key={index} className={index % 3 === 0 ? `${styles.dust} ${styles.star}` : styles.dust} style={style} />)}</>;
}

/** Estallido de luz alrededor de la esfera al conocerse el premio. */
export function BurstFx() {
  return (
    <>
      <span className={styles.flash} />
      <span className={styles.halo} />
      {RAYS.map((style, index) => <i key={index} className={`${styles.ray} ${styles.star}`} style={style} />)}
    </>
  );
}

/** Lluvia de la revelación: papelitos, estrellas y nieve si hubo premio; nevada suave si no. */
export function RevealRain({ kind }: { kind: 'won' | 'no_prize' }) {
  return (
    <div className={styles.rain} data-kind={kind} aria-hidden="true">
      {kind === 'won' && <span className={styles.wash} />}
      {kind === 'won'
        ? CONFETTI.map(({ kind: shape, style }, index) => <i key={index} className={`${styles.piece} ${shape === 'star' ? styles.star : shape === 'dot' ? styles.dot : ''}`} style={style} />)
        : SOFT_SNOW.map((style, index) => <i key={index} className={`${styles.piece} ${styles.dot}`} style={style} />)}
    </div>
  );
}
