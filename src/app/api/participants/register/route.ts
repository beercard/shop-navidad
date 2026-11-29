import { getClientIp } from '@/lib/client-ip';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiError, serviceUnavailable } from '@/lib/http';
import {
  readParticipantToken,
  registerOrRecoverParticipant,
  setParticipantCookie,
} from '@/lib/participants';

// El formato fino (nombre, DNI, celular, mayoría de edad) lo valida registerOrRecoverParticipant,
// que devuelve un código de error específico por campo. Acá solo se controla la forma del pedido.
const registerSchema = z.object({
  shoppingSlug: z.string().trim().min(1).max(80),
  campaignSlug: z.string().trim().min(1).max(80).optional(),
  firstName: z.string().max(200).default(''),
  lastName: z.string().max(200).default(''),
  dni: z.union([z.string().max(40), z.number().int().nonnegative()]).default('').transform((value) => String(value)),
  phone: z.string().trim().max(40).default(''),
  consent: z.boolean().default(false),
  adult: z.boolean().default(false),
  consentVersion: z.string().trim().min(1).max(40).optional(),
  recover: z.boolean().default(false),
});

const STATUS_CODES = {
  invalid_input: 400,
  identity_conflict: 409,
  rate_limited: 429,
  campaign_not_found: 400,
  not_registered: 404,
} as const;

export async function POST(request: NextRequest) {
  if (!process.env.DATABASE_URL) return serviceUnavailable();

  // Origin check / CSRF protection
  if (request.headers.get('origin')) {
    const expected = process.env.APP_URL ? new URL(process.env.APP_URL).origin : request.nextUrl.origin;
    const allowedOrigins = new Set([expected, request.nextUrl.origin]);
    if (process.env.VERCEL_URL) allowedOrigins.add(`https://${process.env.VERCEL_URL}`);
    if (process.env.VERCEL_BRANCH_URL) allowedOrigins.add(`https://${process.env.VERCEL_BRANCH_URL}`);
    const origin = new URL(request.headers.get('origin')!).origin;
    const originUrl = new URL(origin);
    const isLoopback = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(originUrl.hostname.toLowerCase());
    const qaLoopbackAllowed = process.env.QA_MODE === 'true' && process.env.NODE_ENV !== 'production' && isLoopback;
    if (!allowedOrigins.has(origin) && !qaLoopbackAllowed) {
      return NextResponse.json({ error: 'Origen no permitido.', code: 'INVALID_ORIGIN' }, { status: 403 });
    }
  }

  const token = readParticipantToken(request);
  const clientIp =
    getClientIp(request);

  try {
    const body = await request.json();
    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Datos de registro incompletos o inválidos.', code: 'INVALID_PAYLOAD' },
        { status: 400 },
      );
    }

    const result = await registerOrRecoverParticipant({
      token,
      shoppingSlug: parsed.data.shoppingSlug,
      campaignSlug: parsed.data.campaignSlug,
      firstName: parsed.data.firstName,
      lastName: parsed.data.lastName,
      dni: parsed.data.dni,
      phone: parsed.data.phone,
      consent: parsed.data.consent,
      adult: parsed.data.adult,
      consentVersion: parsed.data.consentVersion,
      clientIp,
      recoverOnly: parsed.data.recover,
    });

    if (!result.success) {
      const errorRes = NextResponse.json(
        { error: result.error, code: result.code, status: result.status },
        { status: STATUS_CODES[result.status], headers: { 'Cache-Control': 'private, no-store' } },
      );
      setParticipantCookie(errorRes, token);
      return errorRes;
    }

    const response = NextResponse.json(
      {
        success: true,
        status: result.status,
        participantId: result.participantId,
        phone: result.phone,
        maskedPhone: result.maskedPhone,
        firstName: result.firstName,
        message: result.message,
      },
      { status: 200, headers: { 'Cache-Control': 'private, no-store' } },
    );
    setParticipantCookie(response, token);
    return response;
  } catch (error) {
    return apiError(error);
  }
}
