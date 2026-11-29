import Link from 'next/link';
import { SHOPPING_IDS, getShoppingBrand } from '@/lib/brand';

export const metadata = { title: 'Toque Navideño · Elegí tu shopping' };

// Cualquier dirección que no exista ofrece entrar al shopping en vez de dejar a la persona en un error.
export default function NotFound() {
  return (
    <main className="nf">
      <h1><span>Llegó el toque</span><em>Navideño</em></h1>
      <p>No encontramos esa página, pero estás a un toque. Elegí el shopping donde estás:</p>
      <nav aria-label="Shoppings">
        {SHOPPING_IDS.map((id) => <Link key={id} href={`/${id}`}>{getShoppingBrand(id).name} <b aria-hidden="true">→</b></Link>)}
      </nav>
      <style>{`
        .nf{min-height:100svh;padding:max(56px,10vh) 20px 28px;display:flex;flex-direction:column;align-items:center;text-align:center;color:#fff;font-family:var(--font-dm-sans),Arial,sans-serif;background:linear-gradient(160deg,#8e0b16,#c1121f 46%,#d81b24)}
        .nf h1{margin:0;display:grid;justify-items:center;line-height:1}
        .nf h1 span{font-size:clamp(20px,6vw,28px);font-weight:600;letter-spacing:.04em;text-transform:uppercase}
        .nf h1 em{font:italic 700 clamp(54px,17vw,96px)/1 var(--font-playfair),Georgia,serif;color:#ecd3a2}
        .nf p{max-width:32ch;margin:16px auto 24px;line-height:1.5}
        .nf nav{width:min(100%,420px);display:grid;gap:12px}
        .nf a{min-height:60px;padding:0 18px;display:flex;align-items:center;justify-content:space-between;border-radius:16px;background:#fff;color:#2a1a1a;font-weight:700;font-size:17px;text-decoration:none}
        .nf a b{color:#c1121f}
        .nf a:focus-visible{outline:3px solid #ecd3a2;outline-offset:3px}
      `}</style>
    </main>
  );
}
