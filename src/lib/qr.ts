import QRCode from 'qrcode';

/**
 * QR de canje como imagen SVG embebida. Generarlo en SVG cuesta unas 20 veces menos procesador que en PNG,
 * y con miles de personas abriendo "Mis premios" a la vez esa diferencia es la que evita la cola.
 */
export async function redeemQrDataUrl(code: string): Promise<string> {
  const svg = await QRCode.toString(code, { type: 'svg', margin: 2, errorCorrectionLevel: 'M', width: 240 });
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}
