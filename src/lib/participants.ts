import { randomBytes, randomUUID } from 'node:crypto';
import type { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { maskPhone, normalizePhone } from '@/lib/phone';
import { checkRateLimit } from '@/lib/rate-limit';
import { sha256 } from '@/lib/security';

export const participantCookieName = 'navidad_player_session';

export function readParticipantToken(request: NextRequest) {
  return request.cookies.get(participantCookieName)?.value ?? randomUUID();
}

export function setParticipantCookie(response: NextResponse, token: string) {
  response.cookies.set(participantCookieName, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 180,
  });
}

/**
 * Genera un código de rescate legible y seguro de 8 caracteres alfanuméricos.
 * Ej: REC-4B9X-72KY
 */
export function generateRecoveryCode(): string {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // Excluye 0, O, 1, I para evitar ambigüedades visuales
  const bytes = randomBytes(8);
  let code = '';
  for (let i = 0; i < 8; i++) {
    code += chars[bytes[i] % chars.length];
  }
  return `REC-${code.slice(0, 4)}-${code.slice(4)}`;
}

export function hashRecoveryCode(code: string): string {
  const clean = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return sha256(`recovery_code:v1:${clean}`);
}

export async function findOrCreateParticipant(
  db: Prisma.TransactionClient | typeof prisma,
  token: string,
  campaignId: string,
  shoppingId: string,
) {
  const sessionHash = sha256(token);
  return db.participant.upsert({
    where: { sessionHash_campaignId_shoppingId: { sessionHash, campaignId, shoppingId } },
    create: { sessionHash, campaignId, shoppingId },
    update: {},
  });
}

export type PreregistrationInput = {
  token: string;
  shoppingSlug: string;
  campaignSlug?: string;
  firstName: string;
  lastName: string;
  dni: string;
  phone: string;
  consent: boolean;
  adult: boolean;
  consentVersion?: string;
  clientIp?: string;
  /** "Ya me registré": solo DNI + celular. No crea registros nuevos; si no existe, avisa. */
  recoverOnly?: boolean;
};

export type PreregistrationResult =
  | {
      success: true;
      status: 'registered' | 'already_registered' | 'recovered';
      participantId: string;
      phone: string;
      maskedPhone: string;
      firstName: string;
      message: string;
    }
  | {
      success: false;
      status: 'invalid_input' | 'identity_conflict' | 'rate_limited' | 'campaign_not_found' | 'not_registered';
      code: string;
      error: string;
    };

// Letras (con acentos), espacios, apóstrofes y guiones. Entre 2 y 60 caracteres.
const NAME_PATTERN = /^\p{L}[\p{L}\p{M} '’-]{1,59}$/u;

/** Limpia un nombre o apellido. Devuelve null si no es válido. */
export function normalizePersonName(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.normalize('NFC').trim().replace(/\s+/g, ' ');
  return NAME_PATTERN.test(clean) ? clean : null;
}

/** Quita puntos y espacios del DNI. Devuelve los 7 u 8 dígitos, o null si no es válido. */
export function normalizeDni(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const digits = raw.replace(/[.\s]/g, '');
  return /^\d{7,8}$/.test(digits) ? digits : null;
}

export function hashDni(dniDigits: string): string {
  return sha256(dniDigits);
}

/**
 * Registro con nombre, apellido, DNI y celular. La identidad dentro de una campaña es DNI + celular:
 * volver a ingresar el mismo par en otro dispositivo recupera el progreso y los cupones (no hay código de recuperación).
 */
export async function registerOrRecoverParticipant(input: PreregistrationInput): Promise<PreregistrationResult> {
  const clientIp = input.clientIp ?? 'unknown';

  // 1. Techo por IP. Es alto a propósito: en el shopping miles de personas comparten la misma conexión.
  //    El abuso fino se frena por sesión, por celular y por DNI.
  const sessionLimit = await checkRateLimit(`phone-reg:session:${sha256(input.token)}`, 15, 15 * 60_000);
  const ipLimit = sessionLimit.allowed
    ? await checkRateLimit(`phone-reg:ip:${sha256(clientIp)}`, 30000, 15 * 60_000)
    : sessionLimit;
  if (!ipLimit.allowed) {
    return {
      success: false,
      status: 'rate_limited',
      code: 'RATE_LIMITED',
      error: 'Muchos intentos seguidos. Por favor esperá unos minutos antes de volver a intentar.',
    };
  }

  // 2. Validación de aceptación de términos y mayoría de edad
  const recoverOnly = input.recoverOnly === true;
  if (!recoverOnly && !input.consent) {
    return {
      success: false,
      status: 'invalid_input',
      code: 'CONSENT_REQUIRED',
      error: 'Debés aceptar las Bases y Condiciones y el Aviso de Privacidad para participar.',
    };
  }
  if (!recoverOnly && input.adult !== true) {
    return {
      success: false,
      status: 'invalid_input',
      code: 'ADULT_REQUIRED',
      error: 'Solo pueden participar mayores de 18 años.',
    };
  }

  // 3. Nombre, apellido y DNI
  const firstName = recoverOnly ? '' : normalizePersonName(input.firstName);
  const lastName = recoverOnly ? '' : normalizePersonName(input.lastName);
  if (!recoverOnly && (!firstName || !lastName)) {
    return {
      success: false,
      status: 'invalid_input',
      code: 'INVALID_NAME',
      error: !firstName
        ? 'Ingresá tu nombre (solo letras, entre 2 y 60 caracteres).'
        : 'Ingresá tu apellido (solo letras, entre 2 y 60 caracteres).',
    };
  }
  const dni = normalizeDni(input.dni);
  if (!dni) {
    return {
      success: false,
      status: 'invalid_input',
      code: 'INVALID_DNI',
      error: 'Ingresá tu DNI sin puntos (7 u 8 números).',
    };
  }
  const dniHash = hashDni(dni);

  // 4. Normalización del celular
  const norm = normalizePhone(input.phone);
  if (!norm.valid || !norm.e164) {
    return {
      success: false,
      status: 'invalid_input',
      code: 'INVALID_PHONE',
      error: norm.error ?? 'Número de celular inválido.',
    };
  }

  const phoneE164 = norm.e164;
  const phoneHash = sha256(phoneE164);

  // 5. Rate limiting por teléfono y por DNI (máximo 10 intentos cada 15 minutos)
  const phoneLimit = await checkRateLimit(`phone-reg:phone:${phoneHash}`, 10, 15 * 60_000);
  if (!phoneLimit.allowed) {
    return {
      success: false,
      status: 'rate_limited',
      code: 'RATE_LIMITED',
      error: 'Demasiadas solicitudes para este número. Esperá unos minutos.',
    };
  }
  const dniLimit = await checkRateLimit(`phone-reg:dni:${dniHash}`, 10, 15 * 60_000);
  if (!dniLimit.allowed) {
    return {
      success: false,
      status: 'rate_limited',
      code: 'RATE_LIMITED',
      error: 'Demasiadas solicitudes para este DNI. Esperá unos minutos.',
    };
  }

  // 6. Resolver shopping y campaña activa
  const shopping = await prisma.shopping.findUnique({
    where: { slug: input.shoppingSlug },
    select: { id: true, slug: true, active: true },
  });
  if (!shopping?.active) {
    return {
      success: false,
      status: 'campaign_not_found',
      code: 'SHOPPING_NOT_FOUND',
      error: 'No se encontró el shopping especificado.',
    };
  }

  const now = new Date();
  const campaign = await prisma.campaign.findFirst({
    orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
    where: {
      shoppingId: shopping.id,
      ...(input.campaignSlug ? { slug: input.campaignSlug } : {}),
      status: 'ACTIVE',
      startsAt: { lte: now },
      endsAt: { gt: now },
    },
    select: { id: true, slug: true },
  });
  if (!campaign) {
    return {
      success: false,
      status: 'campaign_not_found',
      code: 'CAMPAIGN_NOT_ACTIVE',
      error: 'No hay una campaña activa en este shopping en este momento.',
    };
  }

  const currentSessionHash = sha256(input.token);
  const maskedPhone = maskPhone(phoneE164);
  const consentVersion = input.consentVersion ?? '2026-v1';
  // Nunca se guarda el DNI ni el celular completo en los eventos.
  const eventMetadata = { phoneMasked: maskedPhone, clientIp: sha256(clientIp) };

  // 7. Transacción para registro o recuperación
  return prisma.$transaction(async (tx): Promise<PreregistrationResult> => {
    // Candados por DNI y por celular dentro de la campaña: dos registros simultáneos de la misma persona
    // no pueden crear filas duplicadas. Se toman en orden fijo para evitar interbloqueos.
    const lockKeys = [`reg:${campaign.id}:dni:${dniHash}`, `reg:${campaign.id}:phone:${phoneHash}`].sort();
    for (const key of lockKeys) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    }

    const matches = await tx.participant.findMany({
      where: {
        shoppingId: shopping.id,
        campaignId: campaign.id,
        OR: [{ dniHash }, { phoneHash }],
      },
      orderBy: { createdAt: 'asc' },
    });
    const byDni = matches.find((row) => row.dniHash === dniHash);
    const byPhone = matches.find((row) => row.phoneHash === phoneHash);

    // El DNI ya participa con otro celular.
    if (byDni && byDni.phoneHash !== phoneHash) {
      return {
        success: false,
        status: 'identity_conflict',
        code: 'DNI_IN_USE',
        error: 'Este DNI ya está participando con otro celular. Ingresá el mismo celular que usaste al registrarte.',
      };
    }
    // El celular ya participa con otro DNI (un registro viejo sin DNI se considera coincidencia y se completa).
    if (!byDni && byPhone && byPhone.dniHash && byPhone.dniHash !== dniHash) {
      return {
        success: false,
        status: 'identity_conflict',
        code: 'PHONE_IN_USE',
        error: 'Este celular ya está participando con otro DNI. Ingresá el mismo DNI que usaste al registrarte.',
      };
    }

    const identityData = {
      // En la recuperación no se pisan el nombre y el apellido ya guardados.
      ...(recoverOnly ? {} : { firstName, lastName }),
      dni,
      dniHash,
      phone: phoneE164,
      phoneNormalized: phoneE164,
      phoneHash,
    };

    const sessionRow = await tx.participant.findUnique({
      where: {
        sessionHash_campaignId_shoppingId: {
          sessionHash: currentSessionHash,
          campaignId: campaign.id,
          shoppingId: shopping.id,
        },
      },
    });

    const found = byDni ?? byPhone;
    if (recoverOnly && (!found || !found.dniHash)) {
      return {
        success: false,
        status: 'not_registered',
        code: 'NOT_REGISTERED',
        error: 'No encontramos un registro con ese DNI y ese celular. Revisá los datos o completá el formulario.',
      };
    }
    if (found) {
      const knownFirstName = recoverOnly ? (found.firstName ?? '') : (firstName ?? '');
      const keepOrSetConsent = {
        adultConfirmedAt: found.adultConfirmedAt ?? now,
        consentAt: found.consentAt ?? now,
        consentVersion: found.consentVersion ?? consentVersion,
      };

      // Caso A: esta sesión ya es de esa persona. Solo se actualizan los datos.
      if (found.sessionHash === currentSessionHash) {
        await tx.participant.update({ where: { id: found.id }, data: { ...identityData, ...keepOrSetConsent } });
        return {
          success: true,
          status: 'already_registered',
          participantId: found.id,
          phone: phoneE164,
          maskedPhone,
          firstName: knownFirstName,
          message: 'Tus datos ya están registrados en este dispositivo.',
        };
      }

      // Caso B: mismo DNI + celular desde otra sesión (otro teléfono o cookies borradas): se recupera la cuenta.
      // Si esta sesión ya tenía otra fila, se la aparta sin borrarla porque puede tener jugadas.
      const replaced = sessionRow && sessionRow.id !== found.id ? sessionRow : null;
      if (replaced) {
        await tx.participant.update({
          where: { id: replaced.id },
          data: { sessionHash: sha256(`merged:${replaced.id}`) },
        });
      }
      await tx.participant.update({
        where: { id: found.id },
        data: { ...identityData, ...keepOrSetConsent, sessionHash: currentSessionHash },
      });
      await tx.event.create({
        data: {
          eventType: 'PARTICIPANT_RECOVERED',
          shoppingId: shopping.id,
          campaignId: campaign.id,
          participantId: found.id,
          metadata: { ...eventMetadata, replacedParticipantId: replaced?.id ?? null },
        },
      });
      return {
        success: true,
        status: 'recovered',
        participantId: found.id,
        phone: phoneE164,
        maskedPhone,
        firstName: knownFirstName,
        message: '¡Te reconocimos! Tu progreso y tus cupones ya están en este dispositivo.',
      };
    }

    // Caso C: persona nueva en la campaña.
    const registrationData = {
      ...identityData,
      adultConfirmedAt: now,
      consentAt: now,
      consentVersion,
    };
    let participantId: string;
    if (sessionRow && !sessionRow.dniHash && !sessionRow.phoneHash) {
      // La sesión ya tenía una fila anónima (por una jugada previa): se completa con los datos.
      const updated = await tx.participant.update({ where: { id: sessionRow.id }, data: registrationData });
      participantId = updated.id;
    } else {
      // Si la sesión era de otra persona ya registrada (teléfono compartido), no se pisan sus datos:
      // se aparta esa fila (la recupera ingresando su DNI + celular) y se crea una nueva.
      if (sessionRow) {
        await tx.participant.update({
          where: { id: sessionRow.id },
          data: { sessionHash: sha256(`merged:${sessionRow.id}`) },
        });
      }
      const created = await tx.participant.create({
        data: {
          sessionHash: currentSessionHash,
          shoppingId: shopping.id,
          campaignId: campaign.id,
          ...registrationData,
        },
      });
      participantId = created.id;
    }

    await tx.event.create({
      data: {
        eventType: 'PARTICIPANT_REGISTERED',
        shoppingId: shopping.id,
        campaignId: campaign.id,
        participantId,
        metadata: eventMetadata,
      },
    });

    return {
      success: true,
      status: 'registered',
      participantId,
      phone: phoneE164,
      maskedPhone,
      firstName: firstName ?? '',
      message: '¡Registro completado! Ya podés participar y ver tus premios.',
    };
    // Con mucha gente a la vez puede tardar en liberarse una conexión: se espera en vez de fallar a los 2 segundos.
  }, { maxWait: 12_000, timeout: 15_000 });
}

export async function readCollectionProgress(
  participantId: string,
  campaignId: string,
  db: Prisma.TransactionClient | typeof prisma = prisma,
) {
  const progress = await db.collectionProgress.findUnique({
    where: { participantId_campaignId: { participantId, campaignId } },
    include: { cards: { select: { card: { select: { publicId: true } } } } },
  });
  const cardIds = progress?.cards.map(({ card }) => card.publicId) ?? [];
  return { count: cardIds.length, cardIds };
}
