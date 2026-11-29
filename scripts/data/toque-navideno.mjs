// Datos fijos de la campaña "Llegó el Toque Navideño" (1 al 24 de diciembre de 2026).
// Carteles: hoja de control impresa (QR + NFC). Marcas: piezas POP de cada shopping.

export const SHOPPINGS = [
  { slug: 'centenario', name: 'Centenario Shopping', rulesUrl: 'https://www.centenarioshopping.com.ar' },
  { slug: 'uniplaza', name: 'UniPlaza Shopping', rulesUrl: 'https://uniplazashopping.com.ar' },
  { slug: 'sarmiento', name: 'Sarmiento Shopping', rulesUrl: 'https://sarmientoshopping.com.ar' },
];

/** Identificadores de los diez carteles de cada shopping, en el orden de la hoja de control (cartel 01 a 10). */
export const CARTELES = {
  centenario: ['uaksn', 'szeuc', 'htt4j', 'ze62m', 'gnxt6', '23nah', 'cv46u', 'dfdyt', '4dd5j', 'ut9gr'],
  uniplaza: ['jasnb', '59mda', 'k8f2w', 'mn4m6', 'gw38d', 'jh8pe', 'z6p5q', 'wvgja', 'gvjvj', 'hzsdw'],
  sarmiento: ['zu9ug', '4ry7c', 'kwxyb', 'xv6mt', 'h7m2v', '9eavp', '2pjsn', 'gbzcc', 'uerbv', '2negx'],
};

export const WISHES = ['Paz', 'Amor', 'Salud', 'Felicidad', 'Éxitos'];

/** Marcas adheridas según el POP de cada shopping. Sarmiento se completa cuando llegue su pieza. */
export const MERCHANTS = {
  centenario: [
    'Accento', 'Akiabara', 'Arama', 'Bensimon', 'Broer', 'Brooksfield', 'Cheeky', 'Como Quieres', 'Desiderata', 'Devré',
    'Elepants', 'Extra Large', 'Grimoldi', 'Grisino', 'Hardfield', 'Indiastyle', 'La Martina', 'Las Pepas', 'Legacy',
    'Los Cines de la Costa', 'Macowens', 'Marta Obregón', 'Melocotón', 'Montagne', 'Oxford', 'Pato Pampa', 'Penguin',
    'Portsaid', 'Prototype', 'Prune', 'Riccollini', 'Sail', 'Santa Bohemia', 'Selú', 'Showsport', 'Subway', 'Sweet',
    'Tateti', 'Tipa Detroit', 'Union Good', 'Visión Óptica Confort', 'Wrangler',
  ],
  uniplaza: [
    'Broer', 'Cabo Polonio', 'Delidrinks', 'Grisino', 'Grün Mujer', 'Herencia', 'Kosiuko', 'Le Pain Quotidien',
    'Lo de Pepe', 'Mostacho', 'Riccollini', 'Selú', 'Showsport', 'Tateti',
  ],
  sarmiento: [],
};

/** "Visión Óptica Confort" -> "vision-optica-confort" */
export function slugify(name) {
  return name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
