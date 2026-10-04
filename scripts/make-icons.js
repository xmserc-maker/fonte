// Génère les icônes PNG de l'app (haltère vert citron sur fond noir) sans dépendance.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
mkdirSync(out, { recursive: true });

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

function png(size, { padding = 0.18 } = {}) {
  const bg = [11, 12, 14], fg = [200, 255, 46];
  const px = Buffer.alloc(size * size * 3);
  // formes en coordonnées normalisées (0..1) dans la zone utile
  const s = 1 - padding * 2;
  const rects = [
    [0.08, 0.44, 0.92, 0.56, 0.02], // barre
    [0.16, 0.24, 0.27, 0.76, 0.05], // gros disque gauche
    [0.73, 0.24, 0.84, 0.76, 0.05], // gros disque droit
    [0.29, 0.32, 0.36, 0.68, 0.03], // petit disque gauche
    [0.64, 0.32, 0.71, 0.68, 0.03]  // petit disque droit
  ];
  const inRect = (x, y, [x0, y0, x1, y1, r]) => {
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r);
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };
  const SS = 3; // anticrénelage
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let hit = 0;
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const nx = ((x + (sx + 0.5) / SS) / size - padding) / s;
        const ny = ((y + (sy + 0.5) / SS) / size - padding) / s;
        if (rects.some((r) => inRect(nx, ny, r))) hit++;
      }
      const a = hit / (SS * SS);
      const i = (y * size + x) * 3;
      for (let c = 0; c < 3; c++) px[i + c] = Math.round(bg[c] * (1 - a) + fg[c] * a);
    }
  }
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) { raw[y * (size * 3 + 1)] = 0; px.copy(raw, y * (size * 3 + 1) + 1, y * size * 3, (y + 1) * size * 3); }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

writeFileSync(join(out, 'icon-192.png'), png(192));
writeFileSync(join(out, 'icon-512.png'), png(512));
writeFileSync(join(out, 'maskable-512.png'), png(512, { padding: 0.26 }));
writeFileSync(join(out, 'apple-touch-icon.png'), png(180, { padding: 0.16 }));
console.log('Icônes générées dans', out);
