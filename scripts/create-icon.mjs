import { mkdir, readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const source = await readFile(new URL('../build/icon.svg', import.meta.url));
const png = await sharp(source).resize(256, 256).png().toBuffer();
const header = Buffer.alloc(22);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(1, 4);
header.writeUInt16LE(1, 10);
header.writeUInt16LE(32, 12);
header.writeUInt32LE(png.length, 14);
header.writeUInt32LE(22, 18);
const icon = Buffer.concat([header, png]);
await mkdir(new URL('../public/', import.meta.url), { recursive: true });
await writeFile(new URL('../build/icon.ico', import.meta.url), icon);
await writeFile(new URL('../public/favicon.ico', import.meta.url), icon);
await writeFile(new URL('../build/icon.png', import.meta.url), png);
