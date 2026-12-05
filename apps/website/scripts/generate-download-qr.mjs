import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const siteUrl = (process.env.SITE_URL || 'https://waslny-orders.up.railway.app').replace(/\/+$/, '');
const output = path.join(root, 'assets', 'qr-download.svg');

fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, await QRCode.toString(`${siteUrl}/download`, {
  type: 'svg',
  errorCorrectionLevel: 'Q',
  margin: 2,
  color: { dark: '#071B2D', light: '#FFFFFF' },
}));
