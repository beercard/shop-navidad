import { notFound } from 'next/navigation';
import ParticipateClient from '../../../participar/[cardId]/participate-client';

export const metadata = { title: 'Toque navideño | UniPlaza Shopping' };

type RouteProps = { params: Promise<{ cardId: string }>; searchParams: Promise<{ c?: string | string[] }> };

export default async function UniPlazaParticipateRoute({ params, searchParams }: RouteProps) {
  const [{ cardId }, { c }] = await Promise.all([params, searchParams]);
  if (!/^[a-zA-Z0-9_-]{1,40}$/.test(cardId)) notFound();
  const id = cardId;
  const channel = c === 'qr' || c === 'nfc' ? c : undefined;
  return <ParticipateClient cardId={id} lockedShopping="uniplaza" channel={channel} />;
}
