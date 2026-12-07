import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { DOWNLOAD_QR_URL } from './qr-target.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const output = path.join(root, 'assets', 'qr-download.svg');

fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, await QRCode.toString(DOWNLOAD_QR_URL, {
  type: 'svg',
  errorCorrectionLevel: 'Q',
  margin: 2,
  color: { dark: '#071B2D', light: '#FFFFFF' },
}));
