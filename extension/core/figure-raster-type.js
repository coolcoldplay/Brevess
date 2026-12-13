(() => {
  const api=globalThis.SciLLM ||= {};
  // A publisher CDN may serve a raster as generic binary data.
  api.figureBinaryRasterType = bytes => {
    const starts=(pattern,at=0)=>pattern.every((v,i)=>bytes?.[at+i]===v);
    if(starts([0x89,0x50,0x4e,0x47,13,10,26,10]) && starts([73,72,68,82],12))return 'image/png';
    if(starts([255,216,255]) && bytes.length>=4)return 'image/jpeg';
    if(starts([82,73,70,70]) && starts([87,69,66,80],8))return 'image/webp';
    return '';
  };
})();
