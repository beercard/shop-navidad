// Bases y condiciones del Toque Navideño, una página por shopping (/<shopping>/bases).
// Centenario y UniPlaza muestran sus bases oficiales (src/lib/bases-oficiales.ts). Sarmiento, hasta que entregue
// las suyas, muestra el texto genérico con la lista de locales adheridos cargados en el panel.
import Image from 'next/image';
import Link from 'next/link';
import { officialPrizes, prizeLine, sortPrizes } from '@/lib/bases-oficiales';
import { getShoppingBrand, type ShoppingBrandId } from '@/lib/brand';
import { prisma } from '@/lib/db';
import { OfficialBases, hasOfficialBases } from './official-bases';
import styles from './bases-page.module.css';

const ORGANIZER = 'CESHMA S.A.';
const CAMPAIGN_START = '1 de diciembre de 2026';
const CAMPAIGN_END = '24 de diciembre de 2026';

async function adheredMerchants(shopping: ShoppingBrandId): Promise<string[]> {
  if (!process.env.DATABASE_URL) return [];
  try {
    const rows = await prisma.merchant.findMany({
      where: { active: true, shopping: { slug: shopping } },
      select: { name: true },
      orderBy: { name: 'asc' },
    });
    return rows.map((row) => row.name);
  } catch {
    return [];
  }
}

/** Premios activos de la campaña Toque Navideño del shopping, con el stock cargado en el panel. */
async function livePrizeLines(shopping: ShoppingBrandId): Promise<string[] | undefined> {
  if (!process.env.DATABASE_URL) return undefined;
  try {
    const rows = await prisma.prize.findMany({
      where: { active: true, shopping: { slug: shopping }, campaign: { slug: { startsWith: 'toque-navideno' } } },
      select: { name: true, description: true, totalStock: true, merchants: { select: { merchant: { select: { name: true } } } } },
    });
    if (!rows.length) return undefined;
    return sortPrizes(rows.map((row) => ({ name: row.name, description: row.description, stock: row.totalStock, merchant: row.merchants[0]?.merchant.name ?? row.name }))).map(prizeLine);
  } catch {
    return undefined;
  }
}

export async function BasesPage({ shopping }: { shopping: ShoppingBrandId }) {
  const brand = getShoppingBrand(shopping);
  const official = hasOfficialBases(shopping);
  const merchants = official ? [] : await adheredMerchants(shopping);
  const prizesSource = officialPrizes(shopping);
  const livePrizes = prizesSource && 'live' in prizesSource ? await livePrizeLines(shopping) : undefined;
  const mall = brand.name;

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Link href={`/${shopping}`} className={styles.back}>← Volver al Toque Navideño</Link>
        {brand.logo.src && (
          <span className={styles.logo}>
            <Image src={brand.logo.src} alt={brand.logo.alt} width={220} height={70} unoptimized style={{ height: shopping === 'sarmiento' ? 64 : 40, width: 'auto' }} />
          </span>
        )}
        <h1>Bases y condiciones</h1>
        <p className={styles.lead}>Promoción “Llegó el Toque Navideño” en {mall}</p>
      </header>

      {official ? (
        <article className={styles.body}>
          <section><OfficialBases shopping={shopping} livePrizes={livePrizes} /></section>
        </article>
      ) : (
      <article className={styles.body}>
        <section>
          <h2>1. Organizador</h2>
          <p>La promoción “Llegó el Toque Navideño” (en adelante, la “Promoción”) es organizada por {ORGANIZER} (en adelante, el “Organizador”) y se desarrolla en {mall}, con la colaboración de los locales adheridos que se detallan al final de estas bases.</p>
          <p>La participación en la Promoción implica el conocimiento y la aceptación íntegra de estas bases y condiciones.</p>
        </section>

        <section>
          <h2>2. Vigencia</h2>
          <p>La Promoción rige desde el {CAMPAIGN_START} hasta el {CAMPAIGN_END} inclusive, dentro del horario de atención de {mall}, o hasta agotar el stock de premios, lo que ocurra primero. No se admiten participaciones fuera de ese período.</p>
        </section>

        <section>
          <h2>3. Participantes</h2>
          <p>Pueden participar las personas humanas mayores de 18 años con domicilio en la República Argentina que cumplan los requisitos de estas bases.</p>
          <p>No pueden participar los empleados del Organizador ni de los locales adheridos, ni sus familiares directos hasta el segundo grado.</p>
          <p>La participación es gratuita y no implica obligación de compra.</p>
        </section>

        <section>
          <h2>4. Mecánica de participación</h2>
          <ol>
            <li>En {mall} hay 10 esferas navideñas. Cada una tiene un cartel con un código QR y una etiqueta NFC, y un deseo: Paz, Amor, Salud, Felicidad o Éxitos.</li>
            <li>La persona escanea el código QR con la cámara del celular o acerca el celular al cartel. Se abre la página de esa esfera. No hace falta instalar ninguna aplicación.</li>
            <li>La primera vez completa un formulario con nombre, apellido, DNI y número de celular, y acepta estas bases. Los datos deben ser reales y propios.</li>
            <li>Al tocar “Hacer mi toque”, el sistema registra el toque de esa esfera y asigna el resultado al instante.</li>
            <li>Vale un toque por esfera y por persona, con un máximo de 10 toques (uno por cada esfera) durante toda la Promoción.</li>
          </ol>
          <p><strong>Un registro por persona.</strong> Cada DNI puede registrarse una sola vez en {mall}, junto con un único número de celular. Quien cambie de celular o de navegador recupera sus toques y sus premios ingresando el mismo DNI y el mismo número con los que se registró.</p>
        </section>

        <section>
          <h2>5. Premios</h2>
          <p>Los premios son aportados por los locales adheridos y se informan en la sección “Premios” de la Promoción, donde se indica en qué local se retira cada uno.</p>
          <p>En cada toque, un sistema informático asigna de forma aleatoria uno de los premios disponibles en ese momento. La cantidad de premios es limitada y se distribuye a lo largo de toda la vigencia, con un cupo por día para cada premio. Mientras haya premios distintos disponibles, una misma persona no recibe dos veces el mismo premio.</p>
          <p>Si al momento del toque no quedan premios disponibles para ese día, el toque queda registrado sin premio.</p>
          <p>Los premios son personales e intransferibles. No se canjean por dinero ni por otros bienes o servicios distintos de los indicados.</p>
        </section>

        <section>
          <h2>6. Retiro de los premios</h2>
          <p>Cada premio genera un código y un código QR que quedan guardados en la sección “Mis premios”.</p>
          <p>Para retirarlo, la persona ganadora debe presentarse en el local adherido que indica el premio, dentro de su horario de atención, y mostrar <strong>su DNI y el código</strong>. El local verifica que el DNI coincida con el de la persona que se registró; si no coincide, el premio no se entrega.</p>
          <p>Los premios pueden retirarse hasta el {CAMPAIGN_END}. Pasada esa fecha los códigos pierden validez automáticamente, sin derecho a reclamo. Cada código se puede usar una sola vez.</p>
        </section>

        <section>
          <h2>7. Participaciones no válidas</h2>
          <p>El Organizador puede anular las participaciones y los premios obtenidos con datos falsos o de terceros, con más de un registro por persona, mediante sistemas automáticos o por cualquier medio que altere el funcionamiento normal de la Promoción.</p>
        </section>

        <section>
          <h2>8. Datos personales</h2>
          <p>Los datos solicitados (nombre, apellido, DNI y celular) se usan únicamente para administrar la Promoción: identificar la participación, evitar registros duplicados, recuperar los premios al cambiar de dispositivo y validar su retiro. Al momento del retiro, el local adherido ve el nombre y el DNI de la persona ganadora para compararlos con su documento.</p>
          <p>La persona titular de los datos puede ejercer los derechos de acceso, rectificación y supresión previstos en la Ley 25.326 de Protección de Datos Personales, comunicándose con la administración de {mall}.</p>
        </section>

        <section>
          <h2>9. Uso de imagen</h2>
          <p>Quienes participen de las acciones de difusión de la Promoción dentro de {mall} autorizan al Organizador y a los locales adheridos a utilizar su nombre, imagen y voz en fotografías y registros audiovisuales con fines promocionales e institucionales, sin compensación económica.</p>
        </section>

        <section>
          <h2>10. Responsabilidad</h2>
          <p>El Organizador no es responsable por fallas técnicas, cortes del servicio de internet, problemas de los dispositivos de los participantes ni por otras circunstancias ajenas a su voluntad que impidan o demoren la participación.</p>
          <p>La entrega y la calidad de cada premio son responsabilidad del local adherido que lo aporta.</p>
        </section>

        <section>
          <h2>11. Aceptación</h2>
          <p>La participación implica la aceptación íntegra de estas bases. El Organizador puede interpretarlas y resolver las situaciones no previstas para asegurar el normal desarrollo de la Promoción, y sus decisiones son definitivas.</p>
        </section>

        <section>
          <h2>12. Locales adheridos en {mall}</h2>
          {merchants.length > 0 ? (
            <ul className={styles.merchants}>
              {merchants.map((name) => <li key={name}>{name}</li>)}
            </ul>
          ) : (
            <p>La lista de locales adheridos se publica en esta página y en la sección “Premios” antes del inicio de la Promoción.</p>
          )}
        </section>
      </article>
      )}

      <footer className={styles.footer}>
        <Link href={`/${shopping}`} className={styles.cta}>Volver al Toque Navideño</Link>
      </footer>
    </main>
  );
}
