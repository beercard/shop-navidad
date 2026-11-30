'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Image from 'next/image';
import { getShoppingBrand, type ShoppingBrandId } from '@/lib/brand';
import { OfficialBases, hasOfficialBases } from './official-bases';

type ParticipantRegistrationProps = {
  shopping: ShoppingBrandId;
  campaignName?: string;
  rulesUrl?: string | null;
  /** Texto del botón principal; por defecto "Guardar". */
  submitLabel?: string;
  onSuccess: (data: { participantId: string; phone: string; firstName?: string }) => void;
  onDismiss?: () => void;
};

type Field = 'firstName' | 'lastName' | 'dni' | 'phone' | 'consent';
type FieldErrors = Partial<Record<Field, string>>;

const FIELD_ORDER: Field[] = ['firstName', 'lastName', 'dni', 'phone', 'consent'];

const MALL_SITES: Record<ShoppingBrandId, string> = {
  centenario: 'centenarioshopping.com.ar',
  uniplaza: 'uniplazashopping.com.ar',
  sarmiento: 'sarmientoshopping.com.ar',
};

// Logos entregados en blanco sobre transparente: necesitan una placa del color de la marca.
// Logos blancos que van sobre fondo oscuro. UniPlaza usa desde el 30/11 su logo a color, sobre fondo claro.
const WHITE_LOGOS: ReadonlySet<ShoppingBrandId> = new Set([]);

const NAME_PATTERN = /^[\p{L}][\p{L}\s'’.-]{1,59}$/u;

/** Enlace de bases: el reglamento de la campaña si es una URL web válida; si no, el sitio del shopping. */
function rulesLink(rulesUrl: string | null | undefined, shopping: ShoppingBrandId) {
  if (rulesUrl) {
    try {
      const url = new URL(rulesUrl);
      if (url.protocol === 'https:' || url.protocol === 'http:') return { href: url.toString(), label: url.hostname.replace(/^www\./, '') };
    } catch {
      // URL inválida: se usa el sitio del shopping.
    }
  }
  return { href: `https://${MALL_SITES[shopping]}`, label: MALL_SITES[shopping] };
}

function validate(values: { firstName: string; lastName: string; dni: string; phone: string; consent: boolean }, recover = false): FieldErrors {
  const errors: FieldErrors = {};
  if (!recover) {
    if (!values.firstName.trim()) errors.firstName = 'Ingresá tu nombre.';
    else if (!NAME_PATTERN.test(values.firstName.trim())) errors.firstName = 'Escribí tu nombre solo con letras.';
    if (!values.lastName.trim()) errors.lastName = 'Ingresá tu apellido.';
    else if (!NAME_PATTERN.test(values.lastName.trim())) errors.lastName = 'Escribí tu apellido solo con letras.';
  }
  if (!values.dni) errors.dni = 'Ingresá tu DNI.';
  else if (!/^\d{7,8}$/.test(values.dni)) errors.dni = 'El DNI tiene 7 u 8 números, sin puntos.';
  const phoneDigits = values.phone.replace(/\D/g, '');
  if (!phoneDigits) errors.phone = 'Ingresá tu celular.';
  else if (phoneDigits.length < 10 || phoneDigits.length > 13) errors.phone = 'Ingresá el celular con código de área, sin el 0 y sin el 15.';
  if (!recover && !values.consent) errors.consent = 'Marcá la casilla para poder participar.';
  return errors;
}

/** Traduce los códigos de error del servidor al campo que hay que corregir, o a un aviso general. */
function serverError(code: unknown, message: unknown): { field?: Field; text: string } {
  const detail = typeof message === 'string' && message.trim() ? message.trim() : '';
  switch (code) {
    case 'INVALID_NAME':
      return { field: /apellido/i.test(detail) ? 'lastName' : 'firstName', text: detail || 'Revisá tu nombre y apellido.' };
    case 'INVALID_DNI':
      return { field: 'dni', text: 'Revisá el DNI: tiene 7 u 8 números, sin puntos.' };
    case 'DNI_IN_USE':
      return { field: 'dni', text: 'Ese DNI ya está registrado con otro celular. Ingresá el mismo celular que usaste la primera vez.' };
    case 'INVALID_PHONE':
      return { field: 'phone', text: 'Revisá el celular: con código de área, sin el 0 y sin el 15.' };
    case 'PHONE_IN_USE':
      return { field: 'phone', text: 'Ese celular ya está registrado con otro DNI. Revisá los dos datos.' };
    case 'ADULT_REQUIRED':
      return { field: 'consent', text: 'Solo pueden participar mayores de 18 años.' };
    case 'CONSENT_REQUIRED':
      return { field: 'consent', text: 'Marcá la casilla para poder participar.' };
    case 'NOT_REGISTERED':
      return { text: 'No encontramos un registro con ese DNI y ese celular. Revisá los dos datos, o tocá “Es mi primera vez” para registrarte.' };
    case 'RATE_LIMITED':
      return { text: 'Hiciste varios intentos seguidos. Esperá unos minutos y probá de nuevo.' };
    case 'CAMPAIGN_NOT_ACTIVE':
      return { text: 'La campaña no está activa en este momento, así que todavía no podemos guardar tus datos.' };
    default:
      return { text: detail || 'No pudimos guardar tus datos. Probá de nuevo.' };
  }
}

export function ParticipantRegistration({
  shopping,
  campaignName,
  rulesUrl,
  submitLabel = 'Guardar',
  onSuccess,
  onDismiss,
}: ParticipantRegistrationProps) {
  const brand = getShoppingBrand(shopping);
  const uid = useId();
  const id = (name: string) => `${uid}-${name}`;
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [dni, setDni] = useState('');
  const [phone, setPhone] = useState('');
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [loading, setLoading] = useState(false);
  const [legal, setLegal] = useState<'terms' | 'privacy' | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);
  // "Ya me registré": otro navegador u otro celular. Solo pide DNI + celular y recupera toques y premios.
  const [recover, setRecover] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const legalRef = useRef<HTMLDivElement>(null);
  const fieldRefs = useRef<Partial<Record<Field, HTMLInputElement | null>>>({});
  const dismissRef = useRef(onDismiss);
  useEffect(() => { dismissRef.current = onDismiss; }, [onDismiss]);
  const rules = { href: `/${shopping}/bases`, label: 'las bases completas' };
  void rulesLink; void rulesUrl;

  // Diálogo modal: foco inicial en la hoja, la página de fondo no se desplaza y el foco vuelve a donde estaba al cerrar.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    cardRef.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = previousOverflow;
      previous?.focus?.({ preventScroll: true });
    };
  }, []);

  useEffect(() => { if (legal) legalRef.current?.focus({ preventScroll: true }); }, [legal]);

  // Escape cierra primero el texto legal y después el diálogo; Tab queda dentro de la capa visible.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        if (legal) { event.preventDefault(); setLegal(null); return; }
        if (dismissRef.current) { event.preventDefault(); dismissRef.current(); }
        return;
      }
      if (event.key !== 'Tab') return;
      const scope = legal ? legalRef.current : cardRef.current;
      if (!scope) return;
      const focusable = Array.from(scope.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled])'));
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (!scope.contains(active)) { event.preventDefault(); first.focus(); return; }
      if (event.shiftKey && (active === first || active === scope)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [legal]);

  function clearError(field: Field) {
    setFormError('');
    setErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));
  }

  function showErrors(next: FieldErrors) {
    setErrors(next);
    const firstInvalid = FIELD_ORDER.find((field) => next[field]);
    if (firstInvalid) fieldRefs.current[firstInvalid]?.focus();
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (loading) return;
    setFormError('');
    const found = validate({ firstName, lastName, dni, phone, consent }, recover);
    if (Object.keys(found).length) { showErrors(found); return; }
    setErrors({});
    setLoading(true);
    try {
      const response = await fetch('/api/participants/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shoppingSlug: shopping,
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          dni,
          phone: phone.trim(),
          consent: true,
          adult: true,
          consentVersion: '2026-v2',
          recover,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.success === false) {
        const problem = serverError(data.code, data.error);
        if (problem.field) showErrors({ [problem.field]: problem.text });
        else setFormError(problem.text);
        return;
      }
      onSuccess({
        participantId: typeof data.participantId === 'string' ? data.participantId : 'registered',
        // Quien recibe este dato lo muestra en pantalla: se prefiere la versión enmascarada que envía el servidor.
        phone: typeof data.maskedPhone === 'string' ? data.maskedPhone : typeof data.phone === 'string' ? data.phone : phone.trim(),
        firstName: typeof data.firstName === 'string' && data.firstName ? data.firstName : firstName.trim(),
      });
    } catch {
      setFormError('No pudimos conectar. Revisá tu conexión y probá de nuevo: tus datos siguen acá.');
    } finally {
      setLoading(false);
    }
  };

  const describedBy = (field: Field, extra?: string) => [errors[field] ? id(`${field}-error`) : null, extra ?? null].filter(Boolean).join(' ') || undefined;

  return (
    <div
      className="registration-overlay"
      data-testid="registration-modal"
      onMouseDown={(event) => { if (event.target === event.currentTarget && onDismiss && !loading) onDismiss(); }}
    >
      <div
        ref={cardRef}
        className="registration-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby={id('title')}
        aria-describedby={id('subtitle')}
        tabIndex={-1}
      >
        {onDismiss && (
          <button type="button" className="close-modal-btn" onClick={onDismiss} aria-label="Cerrar" data-testid="close-registration-btn">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        )}

        <div className="registration-header">
          <div className="registration-logo" data-dark={WHITE_LOGOS.has(shopping) && !logoFailed ? true : undefined}>
            {brand.logo.src && !logoFailed ? (
              <Image
                src={brand.logo.src}
                alt={brand.logo.alt}
                width={140}
                height={40}
                style={{ width: 'auto', height: 32, maxWidth: 150, objectFit: 'contain' }}
                onError={() => setLogoFailed(true)}
              />
            ) : (
              <span className="registration-wordmark">{brand.name}</span>
            )}
          </div>
          <h2 id={id('title')} className="registration-title">{recover ? 'Recuperá tus toques' : 'Completá tus datos'}</h2>
          <p id={id('subtitle')} className="registration-subtitle">
            {recover
              ? 'Ingresá el mismo DNI y el mismo celular con los que te registraste. Tus toques y tus premios vuelven a este celular.'
              : 'Es una sola vez.'}
          </p>
          <div className="mode-switch" role="group" aria-label="Tipo de ingreso">
            <button type="button" data-testid="registration-mode-new" aria-pressed={!recover} onClick={() => { setRecover(false); setErrors({}); setFormError(''); }}>Es mi primera vez</button>
            <button type="button" data-testid="registration-mode-recover" aria-pressed={recover} onClick={() => { setRecover(true); setErrors({}); setFormError(''); }}>Ya me registré</button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="registration-form" data-testid="registration-form" noValidate>
          {!recover && <div className="form-row">
            <div className="form-group">
              <label htmlFor={id('firstName')} className="form-label">Nombre</label>
              <input
                id={id('firstName')}
                ref={(element) => { fieldRefs.current.firstName = element; }}
                data-testid="registration-first-name-input"
                className="form-input"
                type="text"
                name="given-name"
                autoComplete="given-name"
                autoCapitalize="words"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                maxLength={60}
                value={firstName}
                onChange={(event) => { setFirstName(event.target.value); clearError('firstName'); }}
                aria-invalid={errors.firstName ? true : undefined}
                aria-describedby={describedBy('firstName')}
                required
              />
              {errors.firstName && <p id={id('firstName-error')} className="field-error">{errors.firstName}</p>}
            </div>
            <div className="form-group">
              <label htmlFor={id('lastName')} className="form-label">Apellido</label>
              <input
                id={id('lastName')}
                ref={(element) => { fieldRefs.current.lastName = element; }}
                data-testid="registration-last-name-input"
                className="form-input"
                type="text"
                name="family-name"
                autoComplete="family-name"
                autoCapitalize="words"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                maxLength={60}
                value={lastName}
                onChange={(event) => { setLastName(event.target.value); clearError('lastName'); }}
                aria-invalid={errors.lastName ? true : undefined}
                aria-describedby={describedBy('lastName')}
                required
              />
              {errors.lastName && <p id={id('lastName-error')} className="field-error">{errors.lastName}</p>}
            </div>
          </div>}

          <div className="form-group">
            <label htmlFor={id('dni')} className="form-label">DNI</label>
            <input
              id={id('dni')}
              ref={(element) => { fieldRefs.current.dni = element; }}
              data-testid="registration-dni-input"
              className="form-input"
              type="text"
              name="dni"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="off"
              enterKeyHint="next"
              placeholder="Sin puntos"
              value={dni}
              onChange={(event) => { setDni(event.target.value.replace(/\D/g, '').slice(0, 8)); clearError('dni'); }}
              aria-invalid={errors.dni ? true : undefined}
              aria-describedby={describedBy('dni')}
              required
            />
            {errors.dni && <p id={id('dni-error')} className="field-error">{errors.dni}</p>}
          </div>

          <div className="form-group">
            <label htmlFor={id('phone')} className="form-label">Celular</label>
            <div className="phone-input-wrap" data-invalid={errors.phone ? true : undefined}>
              <span className="phone-prefix" aria-hidden="true">+54</span>
              <input
                id={id('phone')}
                ref={(element) => { fieldRefs.current.phone = element; }}
                data-testid="registration-phone-input"
                className="form-input phone-input"
                type="tel"
                name="tel"
                inputMode="tel"
                autoComplete="tel"
                enterKeyHint="done"
                maxLength={20}
                placeholder="379 412 3456"
                value={phone}
                onChange={(event) => { setPhone(event.target.value); clearError('phone'); }}
                aria-invalid={errors.phone ? true : undefined}
                aria-describedby={describedBy('phone', id('phone-help'))}
                required
              />
            </div>
            {errors.phone && <p id={id('phone-error')} className="field-error">{errors.phone}</p>}
            <p id={id('phone-help')} className="form-help">Con código de área, sin el 0 y sin el 15.</p>
          </div>

          {!recover && <div className="form-group">
            <div className="checkbox-row">
              <input
                id={id('consent')}
                ref={(element) => { fieldRefs.current.consent = element; }}
                type="checkbox"
                data-testid="registration-consent-checkbox"
                className="checkbox-input"
                checked={consent}
                onChange={(event) => { setConsent(event.target.checked); clearError('consent'); }}
                aria-invalid={errors.consent ? true : undefined}
                aria-describedby={describedBy('consent')}
                required
              />
              <span className="checkbox-text">
                <label htmlFor={id('consent')}>Soy mayor de 18 años y acepto las</label>{' '}
                <button type="button" className="link-inline" onClick={() => setLegal('terms')}>Bases y Condiciones</button>{' '}
                <label htmlFor={id('consent')}>y el</label>{' '}
                <button type="button" className="link-inline" onClick={() => setLegal('privacy')}>Aviso de Privacidad</button>
              </span>
            </div>
            {errors.consent && <p id={id('consent-error')} className="field-error">{errors.consent}</p>}
          </div>}

          {formError && (
            <div className="registration-error" data-testid="registration-error-msg" role="alert">{formError}</div>
          )}

          <button type="submit" className="registration-submit-btn" data-testid="registration-submit-btn" disabled={loading} aria-busy={loading}>
            {loading ? (recover ? 'Buscando…' : 'Guardando…') : recover ? 'Recuperar mis toques' : submitLabel}
          </button>

          {!recover && <p className="registration-smallprint">¿Cambiaste de celular o abriste con otro navegador? Tocá “Ya me registré”.</p>}
        </form>

        {legal && (
          <div className="legal-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setLegal(null); }}>
            <div ref={legalRef} className="legal-modal-card" role="dialog" aria-modal="true" aria-labelledby={id('legal-title')} tabIndex={-1}>
              {legal === 'terms' ? (
                <>
                  <h3 id={id('legal-title')}>Bases y condiciones</h3>
                  {hasOfficialBases(shopping) ? (
                    <div className="legal-content legal-official"><OfficialBases shopping={shopping} /></div>
                  ) : (
                  <div className="legal-content">
                    <p><strong>Organizador.</strong> Campaña oficial de {brand.name}{campaignName ? `: ${campaignName}` : ''}.</p>
                    <p><strong>Quiénes participan.</strong> Personas mayores de 18 años que registren su nombre, apellido, DNI y celular.</p>
                    <p><strong>Cómo se juega.</strong> Cada esfera con deseo que encuentres en el shopping habilita un único toque navideño por participante.</p>
                    <p><strong>Premios.</strong> Cada toque sortea al instante un premio entre los disponibles del día, hasta agotar stock. Los premios son personales: se retiran en el local adherido presentando el DNI de quien se registró y el código, hasta el 24 de diciembre de 2026.</p>
                    <p><strong>Una persona, un registro.</strong> Cada DNI participa una sola vez por shopping, aunque use varios celulares.</p>
                    <p>
                      <a href={rules.href} target="_blank" rel="noopener noreferrer" className="link-inline">Ver las bases completas</a>
                    </p>
                  </div>
                  )}
                </>
              ) : (
                <>
                  <h3 id={id('legal-title')}>Aviso de privacidad</h3>
                  <div className="legal-content">
                    <p><strong>Qué datos pedimos.</strong> Nombre, apellido, DNI y celular.</p>
                    <p><strong>Para qué los usamos.</strong> Para identificar tu participación, evitar registros duplicados, recuperar tus premios si cambiás de celular y validar el canje en los locales adheridos. Al canjear, el local ve tu nombre y tu DNI para compararlos con tu documento.</p>
                    <p><strong>Qué no hacemos.</strong> No pedimos contraseñas, no publicamos tus datos y no te enviamos publicidad no deseada.</p>
                  </div>
                </>
              )}
              <button type="button" className="registration-secondary-btn" onClick={() => setLegal(null)}>Entendido</button>
            </div>
          </div>
        )}
      </div>

      <style jsx>{`
        /* Piel ligada a los tokens de marca de cada shopping (--brand-*), con el rojo y el dorado de la campaña
           como capa festiva. Hoja inferior en móvil, diálogo centrado desde 640 px. */
        .registration-overlay {
          --reg-red: #b0061c;
          --reg-red-deep: #8e0b16;
          --reg-gold: #d9b26f;
          position: fixed;
          inset: 0;
          z-index: 9999;
          display: flex;
          align-items: flex-end;
          justify-content: center;
          background: rgb(40 6 10 / 0.6);
          animation: overlayIn 0.2s ease-out;
        }
        .registration-card {
          position: relative;
          width: 100%;
          max-width: 480px;
          max-height: 94vh;
          max-height: 94dvh;
          overflow-y: auto;
          overscroll-behavior: contain;
          display: flex;
          flex-direction: column;
          gap: 16px;
          padding: 22px 20px calc(18px + env(safe-area-inset-bottom));
          border-top: 4px solid var(--reg-gold);
          border-radius: 24px 24px 0 0;
          background: var(--brand-surface-raised, #fffdf8);
          color: var(--brand-text, #203a31);
          font-family: var(--brand-font-body, system-ui, sans-serif);
          text-align: left;
          box-shadow: 0 -12px 40px rgb(0 0 0 / 0.22);
          outline: none;
          animation: sheetIn 0.28s cubic-bezier(0.16, 1, 0.3, 1);
        }
        @keyframes sheetIn {
          from { transform: translateY(28px); opacity: 0; }
          to { transform: none; opacity: 1; }
        }
        @keyframes overlayIn {
          from { background: rgb(40 6 10 / 0); }
          to { background: rgb(40 6 10 / 0.6); }
        }
        @media (min-width: 640px) {
          .registration-overlay { align-items: center; padding: 24px; }
          .registration-card { border-radius: 24px; padding: 26px 28px 24px; box-shadow: 0 24px 60px rgb(0 0 0 / 0.28); }
        }
        @media (prefers-reduced-motion: reduce) {
          .registration-overlay, .registration-card { animation: none; }
          .registration-submit-btn { transition: none; }
        }
        .close-modal-btn {
          position: absolute;
          top: 10px;
          right: 10px;
          width: 44px;
          height: 44px;
          display: flex;
          align-items: center;
          justify-content: center;
          border: none;
          border-radius: 50%;
          background: var(--brand-surface, #f8f5ed);
          color: var(--brand-text, #203a31);
          cursor: pointer;
        }
        .registration-header { display: flex; flex-direction: column; gap: 6px; padding-right: 44px; }
        .registration-logo {
          align-self: flex-start;
          display: flex;
          align-items: center;
          min-height: 40px;
          margin-bottom: 6px;
          padding: 4px 10px;
          border-radius: 10px;
          background: #fff;
        }
        .registration-logo[data-dark] { padding: 6px 12px; background: var(--brand-primary-strong, #203e4d); }
        .registration-wordmark { font-size: 16px; font-weight: 700; color: #33202b; }
        .registration-title {
          margin: 0;
          font: 700 24px/1.2 var(--brand-font-body, system-ui, sans-serif);
          letter-spacing: -0.01em;
          color: var(--brand-text, #203a31);
        }
        .registration-subtitle { margin: 0; font-size: 16px; line-height: 1.45; color: var(--brand-text-muted, #5f6d66); }
        .mode-switch { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; margin-top: 8px; padding: 4px; border-radius: 14px; background: var(--brand-surface, #f1ece2); }
        .mode-switch button { min-height: 44px; padding: 0 8px; border: none; border-radius: 10px; background: transparent; color: var(--brand-text-muted, #5f6d66); font: 700 15px/1.2 var(--brand-font-body, system-ui, sans-serif); cursor: pointer; }
        .mode-switch button[aria-pressed="true"] { background: #fff; color: var(--reg-red); box-shadow: 0 1px 4px rgb(0 0 0 / 0.14); }
        .mode-switch button:focus-visible { outline: 3px solid var(--brand-focus, #8a5a1f); outline-offset: 2px; }
        .registration-form { display: flex; flex-direction: column; gap: 14px; }
        .form-row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
        @media (max-width: 359px) {
          .form-row { grid-template-columns: 1fr; gap: 14px; }
        }
        .form-group { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
        .form-label { font-size: 15px; font-weight: 700; color: var(--brand-text, #203a31); }
        .form-input {
          width: 100%;
          min-width: 0;
          min-height: 52px;
          padding: 0 14px;
          border: 2px solid var(--brand-border, #dfe2d8);
          border-radius: 14px;
          background: #fff;
          color: var(--brand-text, #203a31);
          font: 500 17px/1.2 var(--brand-font-body, system-ui, sans-serif);
          outline: none;
          appearance: none;
        }
        .form-input::placeholder { color: var(--brand-text-muted, #5f6d66); opacity: 0.75; }
        .form-input:focus { border-color: var(--reg-red); box-shadow: 0 0 0 3px rgb(176 6 28 / 0.18); }
        .form-input[aria-invalid="true"] { border-color: var(--brand-danger, #a63f37); }
        .phone-input-wrap {
          display: flex;
          align-items: stretch;
          min-height: 52px;
          border: 2px solid var(--brand-border, #dfe2d8);
          border-radius: 14px;
          background: #fff;
          overflow: hidden;
        }
        .phone-input-wrap:focus-within { border-color: var(--reg-red); box-shadow: 0 0 0 3px rgb(176 6 28 / 0.18); }
        .phone-input-wrap[data-invalid] { border-color: var(--brand-danger, #a63f37); }
        .phone-prefix {
          display: flex;
          align-items: center;
          padding: 0 12px;
          border-right: 1px solid var(--brand-border, #dfe2d8);
          background: var(--brand-surface, #f8f5ed);
          color: var(--brand-text-muted, #5f6d66);
          font-size: 17px;
          font-weight: 700;
        }
        .phone-input { flex: 1; min-height: 48px; border: none; border-radius: 0; }
        .phone-input:focus { box-shadow: none; }
        .form-help { margin: 0; font-size: 14px; line-height: 1.4; color: var(--brand-text-muted, #5f6d66); }
        .field-error { margin: 0; font-size: 14px; font-weight: 600; line-height: 1.4; color: var(--brand-danger, #a63f37); }
        .checkbox-row { display: flex; align-items: flex-start; gap: 12px; }
        .checkbox-input {
          flex-shrink: 0;
          width: 26px;
          height: 26px;
          margin: 0;
          accent-color: var(--reg-red);
          cursor: pointer;
        }
        .checkbox-input:focus-visible { outline: 3px solid var(--brand-focus, #8a5a1f); outline-offset: 3px; }
        .checkbox-text { font-size: 15px; line-height: 1.5; color: var(--brand-text, #203a31); }
        .checkbox-text label { cursor: pointer; }
        .link-inline {
          padding: 0;
          border: none;
          background: none;
          color: var(--reg-red);
          font: inherit;
          font-weight: 700;
          text-decoration: underline;
          text-underline-offset: 3px;
          cursor: pointer;
        }
        .registration-error {
          padding: 12px 14px;
          border: 2px solid var(--brand-danger, #a63f37);
          border-radius: 12px;
          background: #fff;
          color: var(--brand-danger, #a63f37);
          font-size: 15px;
          font-weight: 600;
          line-height: 1.45;
        }
        .registration-submit-btn {
          min-height: 58px;
          padding: 10px 18px;
          border: none;
          border-radius: 999px;
          background: linear-gradient(180deg, #c50d1f, var(--reg-red));
          color: #fff;
          font: 700 18px/1.2 var(--brand-font-body, system-ui, sans-serif);
          cursor: pointer;
          touch-action: manipulation;
          transition: transform 0.12s, opacity 0.15s;
        }
        .registration-submit-btn:active:not(:disabled) { transform: scale(0.98); }
        .registration-submit-btn:disabled { opacity: 0.6; cursor: default; }
        .registration-smallprint { margin: 0; font-size: 13px; line-height: 1.45; color: var(--brand-text-muted, #5f6d66); }
        .registration-secondary-btn {
          width: 100%;
          min-height: 50px;
          padding: 0 16px;
          border: 2px solid var(--reg-red);
          border-radius: 999px;
          background: transparent;
          color: var(--reg-red);
          font: 700 16px/1 var(--brand-font-body, system-ui, sans-serif);
          cursor: pointer;
        }
        .close-modal-btn:focus-visible,
        .link-inline:focus-visible,
        .registration-submit-btn:focus-visible,
        .registration-secondary-btn:focus-visible { outline: 3px solid var(--brand-focus, #8a5a1f); outline-offset: 3px; }
        .legal-modal-backdrop {
          position: fixed;
          inset: 0;
          z-index: 10000;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 16px;
          background: rgb(40 6 10 / 0.6);
        }
        .legal-modal-card {
          width: 100%;
          max-width: 480px;
          max-height: 80vh;
          max-height: 80dvh;
          overflow-y: auto;
          display: flex;
          flex-direction: column;
          gap: 16px;
          padding: 24px;
          border-radius: 20px;
          background: var(--brand-surface-raised, #fffdf8);
          color: var(--brand-text, #203a31);
          outline: none;
        }
        .legal-modal-card h3 { margin: 0; font: 700 20px/1.25 var(--brand-font-body, system-ui, sans-serif); }
        .legal-content { display: flex; flex-direction: column; gap: 10px; font-size: 15px; line-height: 1.55; color: var(--brand-text, #203a31); }
        .legal-content p { margin: 0; }
        .legal-official :global(ul) { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 4px; }
      `}</style>
    </div>
  );
}
