'use strict';
const fs = require('fs');
const path = require('path');

const pngPath = path.resolve(__dirname, '../assets/icon.png');
const icoPath = path.resolve(__dirname, '../assets/icon.ico');

const pngBytes = fs.readFileSync(pngPath);
const header = Buffer.alloc(22);

// ICONDIR
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // 1 = icon
header.writeUInt16LE(1, 4); // 1 image

// ICONDIRENTRY
header.writeUInt8(0, 6); // 256 width
header.writeUInt8(0, 7); // 256 height
header.writeUInt8(0, 8); // color count
header.writeUInt8(0, 9); // reserved
header.writeUInt16LE(1, 10); // color planes
header.writeUInt16LE(32, 12); // bpp
header.writeUInt32LE(pngBytes.length, 14); // data size
header.writeUInt32LE(22, 18); // offset

fs.writeFileSync(icoPath, Buffer.concat([header, pngBytes]));
console.log('Successfully created', icoPath, 'Size:', fs.statSync(icoPath).size);
