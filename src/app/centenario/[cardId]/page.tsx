import { notFound } from 'next/navigation';
import { toqueNumber } from '@/lib/toques';
import ParticipateClient from '../../participar/[cardId]/participate-client';

export const metadata = { title: 'Toque navideño | Centenario Shopping' };

type RouteProps = { params: Promise<{ cardId: string }>; searchParams: Promise<{ c?: string | string[] }> };

export default async function CentenarioToqueRoute({ params, searchParams }: RouteProps) {
  const [{ cardId }, { c }] = await Promise.all([params, searchParams]);
  if (!/^[a-zA-Z0-9_-]{1,40}$/.test(cardId)) notFound();
  // Los carteles impresos usan códigos en minúscula; un código tipeado en mayúsculas apunta a la misma esfera.
  const lower = cardId.toLowerCase();
  const id = toqueNumber('centenario', lower) !== null ? lower : cardId;
  const channel = c === 'qr' || c === 'nfc' ? c : undefined;
  return <ParticipateClient cardId={id} lockedShopping="centenario" channel={channel} />;
}
