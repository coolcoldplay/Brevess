'use strict';
// Synthetic header fixtures for acquisition/hash/admission tests. Their decoder
// boundary is deliberately mocked: these bytes are not a real JPEG decode test.
function jpegDataUrl(width, height) {
  const bytes = Buffer.from([0xff,0xd8,0xff,0xc0,0,11,8,0,0,0,0,1,1,0x11,0,0xff,0xd9]);
  bytes.writeUInt16BE(height, 7); bytes.writeUInt16BE(width, 9);
  return 'data:image/jpeg;base64,' + bytes.toString('base64');
}
function pngImage(width, height) {
  const bytes = Buffer.alloc(33);
  Buffer.from([137,80,78,71,13,10,26,10]).copy(bytes);
  bytes.writeUInt32BE(13,8); bytes.write('IHDR',12);
  bytes.writeUInt32BE(width,16); bytes.writeUInt32BE(height,20);
  bytes[24]=8; bytes[25]=2;
  return {dataUrl:'data:image/png;base64,'+bytes.toString('base64'), width, height};
}
module.exports={jpegDataUrl,pngImage};
