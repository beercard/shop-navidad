// Deja lista la campaña "Toque Navideño" en cada base: shoppings, campaña, los 30 carteles impresos,
// las marcas adheridas y las cuentas de acceso. Es idempotente: se puede correr en cada despliegue.
// No pisa lo que un administrador haya cambiado (fechas, estado, ubicaciones, contraseñas).
//
// Uso:  node scripts/setup-toque-navideno.mjs [--abrir-ya] [--credenciales <archivo>]
//   --abrir-ya       solo fuera de producción: la campaña empieza hoy y pausa las campañas demo, para probar.
//   --credenciales   escribe en ese archivo local la lista de usuarios y contraseñas (no se imprime en pantalla).
import bcrypt from 'bcryptjs';
import { createHmac } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import nextEnv from '@next/env';
import { CARTELES, MERCHANTS, SHOPPINGS, WISHES, slugify } from './data/toque-navideno.mjs';

nextEnv.loadEnvConfig(process.cwd());

const args = process.argv.slice(2);
const openNow = args.includes('--abrir-ya');
const credentialsFile = args.includes('--credenciales') ? args[args.indexOf('--credenciales') + 1] : null;
const onVercel = Boolean(process.env.VERCEL);
const seed = process.env.ACCOUNTS_PASSWORD_SEED;

if (openNow && (onVercel || process.env.NODE_ENV === 'production')) throw new Error('--abrir-ya no se puede usar en producción.');

/** Muestra host y base sin credenciales. */
function safeTarget(url) {
  try { const u = new URL(url); return `${u.host}/${u.pathname.slice(1)}`; } catch { return '(URL no válida)'; }
}

/** Contraseña estable por cuenta, derivada de una semilla secreta: la misma semilla da las mismas claves en cada base. */
function passwordFor(email) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const digest = createHmac('sha256', seed).update(email).digest();
  let out = '';
  for (let i = 0; i < 12; i += 1) out += alphabet[digest[i] % alphabet.length];
  return `Toque-${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8, 12)}`;
}

const START = new Date('2026-12-01T00:00:00-03:00');
const END = new Date('2026-12-25T00:00:00-03:00'); // incluye todo el 24 de diciembre

// En Vercel solo se toca la base del despliegue; en local, la de desarrollo y la de pruebas.
const targets = onVercel
  ? [process.env.DATABASE_URL].filter(Boolean)
  : [...new Set([process.env.DATABASE_URL, process.env.QA_DATABASE_URL].filter(Boolean))];

const credentials = [];
let wroteCredentials = false;

for (const url of targets) {
  const prisma = new PrismaClient({ datasourceUrl: url });
  const summary = { merchants: 0, cards: 0, accounts: 0 };
  try {
    const accounts = [];
    for (const shop of SHOPPINGS) {
      const shopping = await prisma.shopping.upsert({ where: { slug: shop.slug }, update: {}, create: { slug: shop.slug, name: shop.name } });

      const campaignSlug = `toque-navideno-2026-${shop.slug}`;
      let campaign = await prisma.campaign.findUnique({ where: { slug: campaignSlug } });
      if (!campaign) {
        campaign = await prisma.campaign.create({
          data: {
            slug: campaignSlug,
            shoppingId: shopping.id,
            name: `Toque Navideño · ${shop.name}`,
            description: 'Encontrá las esferas con deseos para el mundo, hacé tu toque y llevate un premio para vos.',
            status: 'ACTIVE',
            startsAt: START,
            endsAt: END,
            rulesUrl: shop.rulesUrl,
            settings: {
              requireRegistration: true,
              collectionTarget: CARTELES[shop.slug].length,
              maxPrizesPerPerson: 0,
              completionRewardEnabled: false,
              alwaysWin: true,
              autoPaceStock: true,
              couponsValidUntilCampaignEnd: true,
              participationLimit: 'Un toque por esfera y por persona.',
              terms: 'Promoción válida del 1/12/2026 al 24/12/2026 o hasta agotar stock de premios. Solo pueden participar mayores de 18 años.',
            },
          },
        });
      }
      // Reglas que se sumaron después de crear la campaña: se agregan solo si faltan, sin pisar lo que se haya cambiado.
      const current = campaign.settings && typeof campaign.settings === 'object' ? campaign.settings : {};
      const added = { completionRewardEnabled: false, alwaysWin: true, autoPaceStock: true, couponsValidUntilCampaignEnd: true };
      const missing = Object.fromEntries(Object.entries(added).filter(([key]) => !(key in current)));
      if (Object.keys(missing).length) {
        campaign = await prisma.campaign.update({ where: { id: campaign.id }, data: { settings: { ...current, ...missing } } });
      }
      if (openNow) {
        await prisma.campaign.update({ where: { id: campaign.id }, data: { startsAt: new Date(Date.now() - 60 * 60_000), status: 'ACTIVE' } });
        await prisma.campaign.updateMany({ where: { shoppingId: shopping.id, id: { not: campaign.id }, status: 'ACTIVE' }, data: { status: 'PAUSED' } });
      }

      // Carteles impresos: el código público es el que figura en la URL del QR y del NFC.
      for (const [index, publicId] of CARTELES[shop.slug].entries()) {
        const exists = await prisma.card.findUnique({ where: { shoppingId_publicId: { shoppingId: shopping.id, publicId } } });
        if (exists) continue;
        const number = String(index + 1).padStart(2, '0');
        await prisma.card.create({
          data: { publicId, shoppingId: shopping.id, campaignId: campaign.id, location: `Esfera ${number} · ${WISHES[index % WISHES.length]}`, status: 'ACTIVE', activatedAt: new Date() },
        });
        summary.cards += 1;
      }

      // Marcas adheridas.
      const merchants = [];
      for (const name of MERCHANTS[shop.slug]) {
        const slug = slugify(name);
        const before = await prisma.merchant.findUnique({ where: { shoppingId_slug: { shoppingId: shopping.id, slug } } });
        const merchant = before ?? await prisma.merchant.create({ data: { shoppingId: shopping.id, slug, name } });
        if (!before) summary.merchants += 1;
        merchants.push(merchant);
      }

      accounts.push({ role: 'SHOPPING_OPERATOR', email: `admin@${shop.slug}.toque`, name: `Administración ${shop.name}`, shopping, shop });
      for (const merchant of merchants) {
        accounts.push({ role: 'MERCHANT_VALIDATOR', email: `${merchant.slug}@${shop.slug}.toque`, name: `${merchant.name} · ${shop.name}`, shopping, shop, merchant });
      }
    }
    accounts.unshift({ role: 'SUPERADMIN', email: 'general@admin.toque', name: 'Administración general' });

    if (!seed || seed.length < 24) {
      console.log('Sin ACCOUNTS_PASSWORD_SEED (mínimo 24 caracteres): no se crean cuentas de acceso.');
    } else {
      for (const account of accounts) {
        const password = passwordFor(account.email);
        const existing = await prisma.adminUser.findUnique({ where: { email: account.email } });
        if (!existing) {
          await prisma.adminUser.create({
            data: {
              email: account.email,
              name: account.name,
              role: account.role,
              passwordHash: await bcrypt.hash(password, 12),
              shoppingScopes: account.shopping ? { create: [{ shoppingId: account.shopping.id }] } : undefined,
              merchantScopes: account.merchant ? { create: [{ merchantId: account.merchant.id }] } : undefined,
            },
          });
          summary.accounts += 1;
        }
        if (!wroteCredentials) {
          credentials.push({
            shopping: account.shop?.name ?? 'Todos',
            tipo: account.role === 'SUPERADMIN' ? 'Administrador general' : account.role === 'SHOPPING_OPERATOR' ? 'Administrador del shopping' : 'Local comercial',
            local: account.merchant?.name ?? '',
            ingreso: account.role === 'MERCHANT_VALIDATOR' ? '/merchant' : '/admin',
            usuario: account.email,
            clave: password,
          });
        }
      }
      wroteCredentials = true;
    }
    console.log(`Toque Navideño listo en ${safeTarget(url)}: +${summary.cards} carteles, +${summary.merchants} marcas, +${summary.accounts} cuentas.`);
  } catch (error) {
    // Nunca frena el despliegue: el aviso queda en el registro de la compilación.
    console.warn(`No se pudo preparar ${safeTarget(url)}: ${error.message}`);
  } finally {
    await prisma.$disconnect();
  }
}

if (credentialsFile && credentials.length) {
  const rows = credentials.map((c) => [c.shopping, c.tipo, c.local, c.ingreso, c.usuario, c.clave].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','));
  writeFileSync(credentialsFile, `﻿shopping,tipo,local,ingreso,usuario,clave\n${rows.join('\n')}\n`, 'utf8');
  console.log(`Credenciales escritas en ${credentialsFile} (${credentials.length} cuentas).`);
}
