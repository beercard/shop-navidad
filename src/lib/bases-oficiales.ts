// Bases y condiciones oficiales del concurso "Toque Navideño", transcriptas de los documentos
// entregados por cada shopping (TOQUE NAVIDEÑO <SHOPPING> BASES Y CONDICIONES.docx, 30/11/2026).
// El texto legal es el mismo en los dos; cambia solo la lista de premios. {SHOPPING} se reemplaza por el nombre del shopping.
// Correcciones sobre los documentos (30/11/2026): el nombre del shopping en las cláusulas de imagen y de decisiones
// del organizador venía mal copiado, y se hablaba de "girar la ruleta" en lugar de hacer el toque.
import type { ShoppingBrandId } from '@/lib/brand';

export type BasesBlock = { p: string; prizes?: true } | { list: string[] };

export const BASES_TITLE: [string, string] = [
  "BASES Y CONDICIONES DEL CONCURSO",
  "“TOQUE NAVIDEÑO”"
];

export const BASES_BLOCKS: BasesBlock[] = [
  {
    "p": "Organizador: El presente concurso denominado TOQUE NAVIDEÑO es organizado por CESHMA S.A. La participación en este Concurso implica el conocimiento y aceptación de las presentes Bases y Condiciones (en adelante las “Bases”). Cualquier violación a estas Bases o a los procedimientos establecidos por el Organizador para la realización de este Concurso implicará la inmediata exclusión del Participante (conforme se define más adelante)."
  },
  {
    "p": "Forma de participación: Podrá participar del presente Concurso cualquier persona física mayor a 18 años que durante el Plazo de Vigencia:"
  },
  {
    "list": [
      "Se acerque al cartel de promoción que tiene los códigos QR para acceder al sitio web de la promoción.",
      "En forma voluntaria, gratuita y según su exclusivo criterio, hagan toque en el lugar indicado, ingresen al sitio web, dejen sus datos (nombre y apellido, número de teléfono y dni) y hagan su toque para recibir un premio instantáneo",
      "Podrán participar una sola vez por persona durante la vigencia de la promoción, en cada uno de los 10 carteles con los códigos de acceso al sitio, que están distribuidos por el shopping.",
      "El ganador deberá presentarse con el cupón digital que detalle el premio en el local que brinda el mismo.",
      "Cada cupón tiene un código único que será solicitado por el local donde se haga uso y/o entrega del premio por única vez.",
      "Todos los cupones de premios instantáneos tienen validez y vigencia hasta el 24/12/2026"
    ]
  },
  {
    "p": "Exclusiones: No podrán participar de este Concurso los asociados y/o prestadores de servicios del Organizador, así como empleados o socios de empresas proveedoras o tercerizadas y en todos los casos, los familiares directos de cualquiera de ellos."
  },
  {
    "p": "Accesibilidad de las Bases: Las presentes Bases y Condiciones de Concurso estarán a disposición de los interesados en los puntos de promoción en forma destacada y accesible."
  },
  {
    "p": "Este Concurso para los Participantes es “sin obligación de compra."
  },
  {
    "p": "Vigencia: El Concurso estará vigente el día 1/12/26 hasta el 24/12/2026 o hasta agotar stock de premios, lo que suceda primero (en adelante el “Plazo de Vigencia”)."
  },
  {
    "p": "Premios: El Premio no podrá ser canjeable por dinero en efectivo ni ningún otro producto o servicios.{PREMIOS_NOTA} Se detallan a continuación los premios disponibles:",
    "prizes": true
  },
  {
    "p": "Exención de Responsabilidad: El Organizador no será responsable por fallas en el Premio o en la utilización del Premio, ni por los defectos o vicios que el Premio pudiera tener ni tampoco por errores humanos o acciones deliberadas de terceros que pudieren interrumpir o alterar el normal desarrollo del Concurso y/o de la utilización del Premio. El Organizador se reserva el derecho de eliminar y/o no computar aquellos mecanismos de participación que no cumplan con las condiciones establecidas en el presente y/o que, a su exclusiva interpretación, resulten: ilegales, abusivos, fraudulentos, antirreglamentarios, clandestinos y/o que de cualquier forma viole derechos de terceros, asumiendo los Participantes la obligación de mantener totalmente indemne al Organizador frente a eventuales reclamos de terceros al respecto. La decisión será tomada por el Organizador a su exclusivo arbitrio y será inapelable sin que puedan los Participantes y/o el Ganador reclamar suma alguna al respecto. Está prohibido y será anulado cualquier intento o método de participación en el Concurso que se realice por cualquier proceso, técnica, mecánica de participación distinta a la detallada en estas Bases, así como también la utilización de técnicas de naturaleza robótica, repetitiva, automática, programada, mecanizada o similar o que, a criterio del Organizador, sea considerada fraudulenta."
  },
  {
    "p": "Daños y Perjuicios. El Organizador no se responsabiliza por los daños y perjuicios que pudieran sufrir los Participantes, el Ganador y/o terceros en su persona o bienes, con motivo y/o en ocasión del presente Concurso y/o con motivo de la realización del Concurso, incluyendo, pero sin limitarse a fallas, defectos en el uso del Premio o cualquier otro daño causado y/u originado por terceros ajenos al Organizador."
  },
  {
    "p": "El/la ganador/a de este concurso autoriza a {SHOPPING} (Ceshma S.A.) a difundir su nombre e imagen y los de su grupo familiar en los medios y formas que considere conveniente, sin derecho a compensación o retribución alguna."
  },
  {
    "p": "El sólo hecho de participar en la promoción, implica el conocimiento y aceptación de todas y cada una de las cláusulas que componen estas bases."
  },
  {
    "p": "{SHOPPING} (Ceshma S.A.) podrá decidir unilateralmente sobre cualquier punto o cuestión que estuviese o no contemplada en las presentes bases, reservándose el derecho exclusivo de interpretar las mismas. Cuando circunstancias no imputables a la sociedad organizadora ni previstas en estas bases o que constituyen caso fortuito o fuerza mayor lo justifiquen, {SHOPPING} (Ceshma S.A.) podrá suspender, ampliar, cancelar o modificar la promoción, publicitando los hechos y la resolución a adoptar de la misma forma en que se publicitan las presentes bases, supuestos en los cuales los participantes no tendrán derecho a reclamo alguno. Toda modificación que se realice será sin alterar la esencia de la promoción, siendo las decisiones tomadas inapelables."
  }
];

// Sarmiento publica los premios con el stock real cargado en el panel (pedido del 30/11/2026): la página de bases
// los lee de la base de datos en lugar de una lista fija.
const LIVE_PRIZES: ReadonlySet<ShoppingBrandId> = new Set(['sarmiento']);

export type LivePrize = { name: string; description: string | null; stock: number; merchant: string };

/** Renglón de un premio en las bases: "Foodie – 15% off en todos los productos (100 vouchers)." */
export function prizeLine(prize: LivePrize): string {
  const voucher = /% off|gift card|voucher/i.test(prize.name);
  const unit = voucher ? (prize.stock === 1 ? 'voucher' : 'vouchers') : (prize.stock === 1 ? 'unidad' : 'unidades');
  const note = prize.description ? ` ${prize.description.trim().replace(/\.$/, '')}.` : '';
  return `${prize.name} (${prize.stock} ${unit}).${note}`;
}

/** Orden de las bases: por local, primero los descuentos de menor a mayor y después los productos. */
export function sortPrizes<T extends LivePrize>(prizes: T[]): T[] {
  const pct = (name: string) => { const match = /(\d+)%/.exec(name); return match ? Number(match[1]) : null; };
  return [...prizes].sort((a, b) => {
    const pa = pct(a.name); const pb = pct(b.name);
    return a.merchant.localeCompare(b.merchant, 'es')
      || (pa === null ? 1 : 0) - (pb === null ? 1 : 0)
      || (pa ?? 0) - (pb ?? 0)
      || a.name.localeCompare(b.name, 'es');
  });
}

const PRIZES: Partial<Record<ShoppingBrandId, string[]>> = {
  centenario: [
  "Arama – 10% off, en todos los productos (15 vouchers).",
  "Hardfield – 20% off, en todos los productos (15 vouchers).",
  "Hardfield – 30% off, en todos los productos (15 vouchers).",
  "Extra Large – 10% off, en productos seleccionados (20 vouchers).",
  "Accento – 20% off, en productos seleccionados (20 vouchers).",
  "Oxford – 20% off, en todos los productos (50 vouchers).",
  "Oxford – 25% off, en todos los productos (50 vouchers).",
  "Oxford – 30% off, en todos los productos (50 vouchers).",
  "Oxford – 35% off, en todos los productos (50 vouchers).",
  "Oxford – 35% off, en productos seleccionados (10 vouchers).",
  "Oxford – 40% off, en productos seleccionados (10 vouchers).",
  "Oxford – 45% off, en productos seleccionados (10 vouchers).",
  "Oxford – 50% off, en productos seleccionados (10 vouchers).",
  "Oxford – 15% off, en productos seleccionados (100 vouchers).",
  "Akiabara – 20% off, en todos los productos (40 vouchers).",
  "Akiabara – 30% off, en todos los productos (30 vouchers).",
  "Akiabara – 35% off, en todos los productos (20 vouchers).",
  "Akiabara – 50% off, en productos seleccionados (10 vouchers).",
  "Las Pepas – 20% off, en todos los productos (50 vouchers).",
  "Penguin – 20% off, en todos los productos (15 vouchers).",
  "Penguin – 30% off, en productos seleccionados (20 vouchers).",
  "Como Quieres – 30% off, en productos seleccionados (100 vouchers).",
  "Grisino – 30% off, en productos seleccionados (100 vouchers).",
  "Broer – 30% off, en productos seleccionados (100 vouchers).",
  "Selú – 20% off, en productos seleccionados (30 vouchers).",
  "Sweet – 10% off, en productos seleccionados (50 vouchers).",
  "Visión Óptica Confort – 20% off, en todos los productos (100 vouchers).",
  "Visión Óptica Confort – 20% off, en productos seleccionados (15 vouchers).",
  "Subway – 10% off, en productos seleccionados (50 vouchers).",
  "Montagne – 20% off, en todos los productos (50 vouchers).",
  "Montagne – 25% off, en todos los productos (40 vouchers).",
  "Montagne – 30% off, en todos los productos (30 vouchers).",
  "Montagne – 35% off, en todos los productos (20 vouchers).",
  "Montagne – 50% off, en productos seleccionados (35 vouchers).",
  "India style – 20% off, en todos los productos (20 vouchers).",
  "India style – 25% off, en todos los productos (20 vouchers).",
  "India style – 30% off, en todos los productos (20 vouchers).",
  "India style – 35% off, en todos los productos (20 vouchers).",
  "India style – 40% off, en productos seleccionados (10 vouchers).",
  "India style – 50% off, en productos seleccionados (10 vouchers).",
  "Cheeky – 25% off, en todos los productos (150 vouchers).",
  "Marta Obregón – 20% off, en todos los productos (80 vouchers).",
  "Marta Obregón – 35% off, en productos seleccionados (30 vouchers).",
  "Bensimon – 20% off, en todos los productos (70 vouchers).",
  "Bensimon – 25% off, en todos los productos (30 vouchers).",
  "Prune – 15% off, en productos seleccionados (50 vouchers).",
  "Prototype – 25% off, en todos los productos (10 vouchers).",
  "Sail – 25% off, en todos los productos (100 vouchers).",
  "Sail – 30% off, en todos los productos (50 vouchers).",
  "Sail – 50% off, en productos seleccionados (50 vouchers).",
  "Union Good – 15% off, en productos seleccionados (60 vouchers).",
  "Union Good – 20% off, en productos seleccionados (50 vouchers).",
  "Riccollini – 25% off, en productos seleccionados (50 vouchers).",
  "Riccollini – 50% off, en productos seleccionados (30 vouchers).",
  "Tipa Detroit – 25% off, en todos los productos (30 vouchers).",
  "Patopampa – 20% off, en todos los productos (15 vouchers).",
  "Melocoton – 20% off, en todos los productos (60 vouchers).",
  "Melocoton – 25% off, en todos los productos (20 vouchers).",
  "Santa Bohemia – 20% off, en todos los productos (50 vouchers).",
  "Brooksfield – 25% off, en todos los productos (40 vouchers).",
  "Brooksfield – 50% off, en productos seleccionados (20 vouchers).",
  "Wrangler – 25% off, en todos los productos (40 vouchers).",
  "Wrangler – 50% off, en productos seleccionados (20 vouchers).",
  "Showsport – 35% off, en productos seleccionados (50 vouchers).",
  "Tateti – 20% off, en todos los productos (50 vouchers).",
  "Devre – 20% off, en todos los productos (20 vouchers).",
  "Macowens – 20% off, en todos los productos (20 vouchers).",
  "Legacy – 20% off, en todos los productos (20 vouchers).",
  "Legacy – 25% off, en todos los productos (10 vouchers).",
  "Legacy – 30% off, en todos los productos (10 vouchers).",
  "Legacy – 35% off, en todos los productos (5 vouchers).",
  "La Martina – 20% off, en todos los productos (20 vouchers).",
  "La Martina – 25% off, en todos los productos (15 vouchers).",
  "La Martina – 30% off, en todos los productos (10 vouchers).",
  "La Martina – 35% off, en todos los productos (5 vouchers).",
  "Elepants – 25% off, en todos los productos (25 vouchers).",
  "Elepants – 30% off, en todos los productos (15 vouchers).",
  "Elepants – 50% off, en productos seleccionados (15 vouchers).",
  "Portsaid – 20% off, en productos seleccionados (60 vouchers).",
  "Grimoldi – 20% off, en productos seleccionados (60 vouchers).",
  "Desiderata – 20% off, en productos seleccionados (60 vouchers).",
  "Estancias – 20% off, en todos los productos (15 vouchers), disponible a partir del 3 de diciembre.",
  "Arama – 1 par de plumines (40 pares de productos)",
  "Los Cines de la Costa – entrada al cine (100 entradas 2x1)",
  "Subway – Sandwich de pollo a elección (10 productos)",
  "Subway – Ensaladas a elección (5 productos)",
  "Subway – Wraps a elección (5 productos)",
  "Subway – Bebidas 500ml. (10 productos)",
  "Subway – Cookies (10 productos)",
  "Marta Obregon – Piezas de joyería (24 productos)",
  "Riccollini – Lasagna congelada (20 productos)",
  "Riccollini – Pasta clásica (10 productos)"
],
  uniplaza: [
  "Selú – 10% off, en productos seleccionados (50 vouchers)",
  "Cabo Polonio – 20% off, en todos los productos (50 vouchers)",
  "Cabo Polonio – 25% off, en todos los productos (40 vouchers)",
  "Cabo Polonio – 30% off, en todos los productos (30 vouchers)",
  "Cabo Polonio – 35% off, en todos los productos (35 vouchers)",
  "Cabo Polonio – 50% off, en productos seleccionados (30 vouchers)",
  "Mostacho – 20% off, en todos los productos (100 vouchers)",
  "Riccollini – 25% off, en productos seleccionados (30 vouchers)",
  "Riccollini – 50% off, en productos seleccionados (20 vouchers)",
  "Showsport – 35% off, en todos los productos (50 vouchers)",
  "Tateti – 20% off, en todos los productos (50 vouchers)",
  "Grisino – 30% off, en todos los productos (100 vouchers)",
  "Broer – 30% off, en todos los productos (100 vouchers)",
  "Le Pain Quotidien – 20% off, en todos los productos (20 vouchers)",
  "Le Pain Quotidien – 10% off, en productos seleccionados (20 vouchers)",
  "Lo de Pepe – 20% off, en productos seleccionados (25 vouchers)",
  "Kosiuko – 35% off, en todos los productos (5 vouchers)",
  "Herencia – 35% off, en todos los productos (5 vouchers)",
  "Grün Mujer – 20% off, en todos los productos (100 vouchers)",
  "Riccollini – Lasagna congelada (10 productos)",
  "Riccollini – Pastas clásicas (10 productos)",
  "Delidrinks – Vino Emilia Cocktails 750 ml. (12 productos)",
  "Delidrinks – Vino La Puerta 750 ml. (12 productos)",
  "Delidrinks – Cerveza Peroni 330 ml. (24 pares)"
],
};

// Texto que agregaron al párrafo de Premios Centenario y UniPlaza (versiones del 30/11/2026).
const DISCOUNT_NOTE = 'En el caso de cupones de descuentos, esas promociones no son acumulables con otras promociones, y el medio de pago aceptado en cada local sería efectivo o transferencia. En caso de descuento sobre artículos seleccionados, consultar en el local adherido producto, precio y forma de pago.';
const PRIZES_NOTE: Partial<Record<ShoppingBrandId, string>> = {
  centenario: DISCOUNT_NOTE,
  uniplaza: DISCOUNT_NOTE,
};

/** Nota extra del párrafo de Premios para el shopping, o cadena vacía. */
export function prizesNote(shopping: ShoppingBrandId): string {
  const note = PRIZES_NOTE[shopping];
  return note ? ` ${note}` : '';
}

// Diferencias del texto legal de cada shopping respecto del texto común.
const TEXT_CHANGES: Partial<Record<ShoppingBrandId, Array<[string, string]>>> = {
  uniplaza: [
    ['estarán a disposición de los interesados en los puntos de promoción en forma destacada y accesible.', 'estarán a disposición de los interesados en los puntos de promoción en forma destacada y accesible, y en la web https://uniplazashopping.com.ar/bases-y-condiciones-toque-navideno/'],
  ],
  sarmiento: [
    ['(nombre y apellido, número de teléfono y dni)', '(nombre y apellido, DNI y número de teléfono)'],
    ['estarán a disposición de los interesados en los puntos de promoción en forma destacada y accesible.', 'estarán a disposición de los interesados en la web www.sarmientoshopping.com.ar'],
    ['es “sin obligación de compra.', 'es sin obligación de compra.'],
  ],
};

/** Aplica al texto común los cambios propios del shopping. */
export function shoppingText(shopping: ShoppingBrandId, text: string): string {
  return (TEXT_CHANGES[shopping] ?? []).reduce((current, [from, to]) => current.replace(from, to), text);
}

/** Premios de las bases oficiales: lista fija, o `live` si se leen del panel; null si ese shopping todavía no entregó sus bases. */
export function officialPrizes(shopping: ShoppingBrandId): { list: string[] } | { live: true } | null {
  if (LIVE_PRIZES.has(shopping)) return { live: true };
  const list = PRIZES[shopping];
  return list ? { list } : null;
}
