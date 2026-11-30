import type { ReactNode } from 'react';

export const metadata = { manifest: '/manifest-sarmiento.webmanifest' };
export const viewport = { themeColor: '#e4156f' };

export default function SarmientoLayout({ children }: { children: ReactNode }) {
  return children;
}
