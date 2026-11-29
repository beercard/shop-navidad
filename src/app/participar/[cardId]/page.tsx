import { notFound } from 'next/navigation';
import ParticipateClient from './participate-client';

export const metadata = { title: 'Toque navideño' };

type RouteProps = { params: Promise<{ cardId: string }>; searchParams: Promise<{ c?: string | string[] }> };

export default async function ParticipateRoute({ params, searchParams }: RouteProps) {
  const [{ cardId }, { c }] = await Promise.all([params, searchParams]);
  if (!/^[a-zA-Z0-9_-]{1,40}$/.test(cardId)) notFound();
  const channel = c === 'qr' || c === 'nfc' ? c : undefined;
  return <ParticipateClient cardId={cardId} channel={channel} />;
}
