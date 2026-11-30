// Texto de las bases oficiales de un shopping. Sin estado ni datos del servidor: se usa en la página
// /<shopping>/bases y dentro del aviso del formulario de registro.
import { BASES_BLOCKS, BASES_TITLE, officialPrizes, prizesNote } from '@/lib/bases-oficiales';
import { getShoppingBrand, type ShoppingBrandId } from '@/lib/brand';

const LABELS = ['Organizador:', 'Forma de participación:', 'Exclusiones:', 'Accesibilidad de las Bases:', 'Vigencia:', 'Premios:', 'Exención de Responsabilidad:', 'Daños y Perjuicios.'];

function Paragraph({ text: raw, mall, note }: { text: string; mall: string; note: string }) {
  const text = raw.replaceAll('{SHOPPING}', mall).replaceAll('{PREMIOS_NOTA}', note);
  const label = LABELS.find((item) => text.startsWith(item));
  if (!label) return <p>{text}</p>;
  return <p><strong>{label}</strong>{text.slice(label.length)}</p>;
}

export function hasOfficialBases(shopping: ShoppingBrandId) {
  return officialPrizes(shopping) !== null;
}

export function OfficialBases({ shopping, showTitle = true }: { shopping: ShoppingBrandId; showTitle?: boolean }) {
  const prizes = officialPrizes(shopping) ?? [];
  const mall = getShoppingBrand(shopping).name;
  const note = prizesNote(shopping);
  return (
    <>
      {showTitle && <p><strong>{BASES_TITLE[0]} {BASES_TITLE[1]}</strong></p>}
      {BASES_BLOCKS.map((block, index) => (
        'list' in block ? (
          <ul key={index}>{block.list.map((item) => <li key={item}>{item}</li>)}</ul>
        ) : (
          <div key={index}>
            <Paragraph text={block.p} mall={mall} note={note} />
            {block.prizes && <ul>{prizes.map((item) => <li key={item}>{item}</li>)}</ul>}
          </div>
        )
      ))}
    </>
  );
}
