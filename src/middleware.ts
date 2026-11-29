import { NextResponse, type NextRequest } from 'next/server';
import { resolveShoppingAlias } from '@/lib/shopping-alias';

// Si alguien escribe mal el nombre del shopping en la dirección (/centenari, /Sarmiento, /unipla/uaksn),
// se lo lleva a la página correcta conservando el resto de la dirección, en lugar de mostrar un 404.
export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const [, first, ...rest] = pathname.split('/');
  if (!first) return NextResponse.next();
  const slug = resolveShoppingAlias(first);
  if (!slug) return NextResponse.next();
  const url = request.nextUrl.clone();
  url.pathname = `/${[slug, ...rest].join('/')}`.replace(/\/+$/, '') || `/${slug}`;
  return NextResponse.redirect(url, 307);
}

export const config = {
  // No corre sobre la API, los archivos internos de Next ni los archivos estáticos con extensión.
  matcher: ['/((?!api/|_next/|.*\\.[a-zA-Z0-9]+$).*)'],
};
