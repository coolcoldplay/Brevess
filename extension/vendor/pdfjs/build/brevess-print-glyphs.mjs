// These publisher CFF subsets use private glyph names, or "slash" for a
// printed arrow. Match the embedded, self-contained Type 2 outline as well
// as the font and glyph names. Subset prefixes and encoded byte slots vary.
const outlines = new Map([
  ['AdvP4C4E74/C0', ['d5ce5b9c6b59d39043a97b8d7e21ce345ff0f37fa6c31ee43fa3b27bb6acd050', '−']],
  ['AdvP4C4E74/C14', ['dcc4dada95451231b63306a93051a213687478d3c7386fcfa9781c7519c87d2a', '°']],
  ['AdvP4C4E74/C24', ['8328aaf88205d0aff656e65cae3183b5691dd61f61402ae374d678854cc62a83', '∼']],
  ['AdvPi2/slash', ['75f92810698888b74c1a7123a05434a4d29a1288236b17772a77fc5a58ebe6fe', '←']],
  ['AdvP80675/comma', ['c28af0b252165cb9253d668df4a5fb9fde1e73b7a07a7643da60372944713604', '<']],
  ['AdvP80675/period', ['10cec319b0f7aa54873a32486c44d4296c4dbfd37cba64d6fac227bdc6c7a739', '>']],
  ['AdvP80675/six', ['64bcfbfaec6aa6cc98fdc0e206c67ee3e58a2d3f442153005519eb517f430ebf', '±']],
  ['AdvP80675/semicolon', ['8324b4ccdc35066294a2df3cd9c024b04453092d11c44018cfde2e08cdd1382b', '∼']],
  ['AdvP7DA6/m', ['838712fc56b9501fc51029ca2f7fedc744d18c66f38c465ee944b44577c92a9e', 'μ']]
]);
const families = new Set([...outlines.keys()].map(key => key.split('/')[0]));

export function repairPrintGlyphs(font, properties, mapping, sha256) {
  const family = properties.name?.replace(/^[A-Z]{6}\+/, '');
  if (!families.has(family) || properties.composite ||
      properties.isInternalFont || !font.cff?.charStrings || !properties.toUnicode?.amend ||
      properties.fontMatrix?.join(',') !== '0.001,0,0,0.001,0,0') return;
  const names = font.getCharset();
  const corrected = [];
  for (const [slot, gid] of Object.entries(mapping)) {
    if (!gid || (properties.hasIncludedToUnicodeMap && properties.toUnicode.has(Number(slot)))) continue;
    const match = outlines.get(family + '/' + names[gid]);
    if (!match) continue;
    const program = font.cff.charStrings.get(gid);
    if (!program?.length || program.length > 256) continue;
    const digest = Array.from(sha256(program, 0, program.length), b => b.toString(16).padStart(2,'0')).join('');
    if (digest === match[0]) corrected[slot] = match[1];
  }
  if (corrected.length) properties.toUnicode.amend(corrected);
}
