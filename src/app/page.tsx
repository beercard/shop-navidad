import Image from 'next/image';
import Link from 'next/link';
import { SHOPPING_IDS, getShoppingBrand } from '@/lib/brand';

export const metadata = { title: 'Toque Navideño · Elegí tu shopping' };

const places: Record<string, string> = { centenario: 'Corrientes', uniplaza: 'La Unidad, Corrientes', sarmiento: 'Resistencia, Chaco' };

export default function ShoppingGateway() {
  return (
    <main className="shopping-gateway">
      <h1><span>Llegó el toque</span><em>Navideño</em></h1>
      <p className="gateway-intro">Encontrá las esferas con deseos, hacé tu toque y llevate un premio. Elegí el shopping donde estás.</p>
      <div className="gateway-options">
        {SHOPPING_IDS.map((id) => {
          const brand = getShoppingBrand(id);
          return (
            <Link key={id} href={`/${id}`} className="gateway-option">
              {brand.logo.src && <Image src={brand.logo.src} alt="" width={160} height={72} unoptimized className={id === 'uniplaza' ? 'gateway-logo-dark' : undefined} />}
              <span><strong>{brand.name}</strong><small>{places[id]}</small></span>
              <b aria-hidden="true">→</b>
            </Link>
          );
        })}
      </div>
      <footer>Del 1 al 24 de diciembre de 2026 o hasta agotar stock de premios.</footer>
      <style>{`
        .shopping-gateway{min-height:100svh;padding:max(56px,9vh) 20px 28px;display:flex;flex-direction:column;align-items:center;text-align:center;color:#fff;font-family:var(--font-dm-sans),Arial,sans-serif;background:radial-gradient(120% 60% at 80% 0%,rgb(255 190 120 / 20%),transparent 55%),linear-gradient(160deg,#8e0b16,#c1121f 46%,#d81b24)}
        .shopping-gateway h1{margin:0;display:grid;justify-items:center;line-height:1}
        .shopping-gateway h1 span{font-size:clamp(20px,6vw,28px);font-weight:600;letter-spacing:.04em;text-transform:uppercase}
        .shopping-gateway h1 em{font:italic 700 clamp(54px,17vw,96px)/1 var(--font-playfair),Georgia,serif;color:#ecd3a2;text-shadow:0 2px 0 rgb(90 6 14 / 45%)}
        .gateway-intro{max-width:34ch;margin:16px auto 26px;line-height:1.5;color:rgb(255 255 255 / 92%)}
        .gateway-options{width:min(100%,460px);display:grid;gap:12px;text-align:left}
        .gateway-option{min-height:84px;padding:14px 16px;display:flex;align-items:center;gap:14px;border-radius:18px;background:#fff;color:#2a1a1a;text-decoration:none;box-shadow:0 10px 24px rgb(60 4 10 / 28%);transition:transform .15s}
        .gateway-option img{width:84px;height:48px;object-fit:contain;flex:none}
        .gateway-option img.gateway-logo-dark{padding:8px;border-radius:10px;background:#203e4d}
        .gateway-option span{flex:1;min-width:0;display:grid;gap:2px}
        .gateway-option strong{font-size:17px}
        .gateway-option small{font-size:13px;color:#6b5a5a}
        .gateway-option b{font-size:20px;color:#c1121f}
        .gateway-option:active{transform:scale(.98)}
        .gateway-option:focus-visible{outline:3px solid #ecd3a2;outline-offset:3px}
        .shopping-gateway footer{margin-top:auto;padding-top:32px;font-size:12.5px;color:rgb(255 255 255 / 80%)}
        @media(prefers-reduced-motion:reduce){.gateway-option{transition:none}}
      `}</style>
    </main>
  );
}
