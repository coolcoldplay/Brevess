import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { inflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

// The workbench imports these two bundled examples with response.json().
// Preserve string contents, escape sequences and number literals verbatim.
export function compactDemoBundles(files) {
  let savedBytes = 0;
  for (const name of ['workbench/demo.json', 'workbench/demo-en.json']) {
    const bytes = files.get(name);
    if (!bytes) throw new Error('Missing workbench example: ' + name);
    const source = bytes.toString('utf8');
    const original = JSON.parse(source);
    const compact = source.replace(/"(?:[^"\\]|\\.)*"|[ \t\r\n]+/g, match => match[0] === '"' ? match : '');
    if (!isDeepStrictEqual(original, JSON.parse(compact))) throw new Error('Changed example data: ' + name);
    const result = Buffer.from(compact);
    if (result.length < bytes.length) {
      files.set(name, result);
      savedBytes += bytes.length - result.length;
    }
  }
  return savedBytes;
}

// Try a second DEFLATE stream for every non-empty member, including binary
// CMaps, fonts and WASM. createZip keeps the smaller stream for each member.
export function compactArchiveEntries(entries, python, run = spawnSync) {
  const inputs = entries.filter(({bytes}) => bytes.length > 0);
  if (!inputs.length) return;
  const input = Buffer.concat(inputs.flatMap(({bytes}) => {
    const header = Buffer.alloc(4);
    header.writeUInt32LE(bytes.length);
    return [header, bytes];
  }));
  const result = run(python, [fileURLToPath(new URL('./compact-deflate.py', import.meta.url))],
    { input, maxBuffer: Math.max(input.length * 2, 65536) });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('Compact archive encoder failed: ' + result.stderr);
  let offset = 0;
  for (const entry of inputs) {
    const length = result.stdout.readUInt32LE(offset);
    offset += 4;
    const deflated = result.stdout.subarray(offset, offset + length);
    if (deflated.length !== length || !inflateRawSync(deflated, { maxOutputLength: entry.bytes.length }).equals(entry.bytes))
      throw new Error('Invalid DEFLATE stream: ' + entry.name);
    entry.deflated = deflated;
    offset += length;
  }
  if (offset !== result.stdout.length) throw new Error('Unexpected archive encoder output');
}
