// Texto de las bases oficiales de un shopping. Sin estado ni datos del servidor: se usa en la página
// /<shopping>/bases y dentro del aviso del formulario de registro.
import { BASES_BLOCKS, BASES_TITLE, officialPrizes, prizesNote, shoppingText } from '@/lib/bases-oficiales';
import { getShoppingBrand, type ShoppingBrandId } from '@/lib/brand';

const LABELS = ['Organizador:', 'Forma de participación:', 'Exclusiones:', 'Accesibilidad de las Bases:', 'Vigencia:', 'Premios:', 'Exención de Responsabilidad:', 'Daños y Perjuicios.'];

function Paragraph({ text: raw, mall, note, shopping }: { text: string; mall: string; note: string; shopping: ShoppingBrandId }) {
  const text = shoppingText(shopping, raw).replaceAll('{SHOPPING}', mall).replaceAll('{PREMIOS_NOTA}', note);
  const label = LABELS.find((item) => text.startsWith(item));
  if (!label) return <p>{text}</p>;
  return <p><strong>{label}</strong>{text.slice(label.length)}</p>;
}

export function hasOfficialBases(shopping: ShoppingBrandId) {
  return officialPrizes(shopping) !== null;
}

/** `livePrizes`: renglones de premios leídos del panel (solo en la página de bases, que corre en el servidor). */
export function OfficialBases({ shopping, showTitle = true, livePrizes }: { shopping: ShoppingBrandId; showTitle?: boolean; livePrizes?: string[] }) {
  const prizes = officialPrizes(shopping);
  const mall = getShoppingBrand(shopping).name;
  const note = prizesNote(shopping);
  return (
    <>
      {showTitle && <p><strong>{BASES_TITLE[0]} {BASES_TITLE[1]}</strong></p>}
      {BASES_BLOCKS.map((block, index) => (
        'list' in block ? (
          <ul key={index}>{block.list.map((item) => <li key={item}>{shoppingText(shopping, item)}</li>)}</ul>
        ) : (
          <div key={index}>
            <Paragraph text={block.p} mall={mall} note={note} shopping={shopping} />
            {block.prizes && prizes && ('live' in prizes ? (
              livePrizes
                ? <ul>{livePrizes.map((item) => <li key={item}>{item}</li>)}</ul>
                : <p>La lista de premios, con la cantidad de cada uno, está en las <a href={`/${shopping}/bases`} target="_blank" rel="noopener noreferrer">bases completas</a>.</p>
            ) : (
              <ul>{prizes.list.map((item) => <li key={item}>{item}</li>)}</ul>
            ))}
          </div>
        )
      ))}
    </>
  );
}
