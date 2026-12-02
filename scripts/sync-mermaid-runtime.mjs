// Rebuild the two shipped renderers from the integrity-locked Mermaid distribution.
// Only internal read sites are redirected. Mermaid's public getConfig, configuration
// setters, validation, sanitization and DOMPurify continue to run upstream code.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const chunks = 'chunks/mermaid.esm.min/';
const configName = 'chunk-OI4SXON4.mjs';
const pinned = {
  [configName]: 'f12dcbedb01fb17515e4e32d2bd3a82597c5c47ce20984afae23a42d0c7278ee',
  'chunk-CBDDXUFN.mjs': 'f8ce7f33c2ee7e77891f4fd43ef72109399de542ae759df7ce3098faa62ae52a',
  'chunk-MTL3NAOM.mjs': 'a7bc55a3872e066061383fef241ec56f36db1074d55e463d0982d06a65b6a9b1',
  'chunk-MQIIWTNC.mjs': 'd1e46f04a53b5dcb8247bcd6014a829a26e686e8aca721765c8b3cf5ef5c85e7',
};
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

// Mermaid publishes a new currentConfig object when its configuration scope changes.
// Draw routines read that configuration for every label and edge. Share a detached,
// immutable view within one scope. Custom non-plain objects retain upstream behavior.
export function createLayoutConfigReader(currentScope, getValidatedConfig) {
  let previousScope, view;
  function immutableCopy(value) {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return Object.freeze(value.map(immutableCopy));
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw new TypeError('Custom Mermaid configuration');
    const entries = Object.entries(value).map(([key, child]) => [key, immutableCopy(child)]);
    return Object.freeze(Object.fromEntries(entries));
  }
  return () => {
    const scope = currentScope();
    if (scope !== previousScope) {
      previousScope = scope;
      const config = getValidatedConfig();
      try { view = immutableCopy(config); }
      catch { view = undefined; return config; }
    }
    return view ?? getValidatedConfig();
  };
}

function replaceCalls(code, expression, count, replacement) {
  if ([...code.matchAll(expression)].length !== count) throw Error('Mermaid read sites have changed');
  return code.replace(expression, replacement);
}

export function shippingMermaidFile(file, upstream) {
  if (!file.startsWith(chunks)) return upstream;
  const name = file.slice(chunks.length);
  if (!Object.hasOwn(pinned, name)) return upstream;
  if (sha(upstream) !== pinned[name]) throw Error('Review updated upstream Mermaid source before building ' + name);
  let code = upstream.toString('utf8');
  if (name === configName) {
    // ei is the private currentConfig binding. ai is the original getConfig function.
    return Buffer.from(code + '\nexport const brevessLayoutConfig = (' + createLayoutConfigReader.toString() + ')(() => ei, ai);\n');
  }
  if (name === 'chunk-CBDDXUFN.mjs') {
    // labelHelper only reads htmlLabels, text sanitization settings and wrapping width.
    for (const before of ['mt(U()?.htmlLabels)', 'Wt(Nt(h),U())', 't.wrappingWidth||U().flowchart?.wrappingWidth', 'markdown:e},U())']) {
      if (code.split(before).length !== 2) throw Error('Mermaid label read site changed');
      code = code.replace(before, before.replace('U()', 'readLayoutConfig()'));
    }
  } else if (name === 'chunk-MQIIWTNC.mjs') {
    // FlowDB reads this.config for text/URL sanitization and the maximum edge count.
    code = replaceCalls(code, /this\.config=\$\(\)/g, 3, 'this.config=readLayoutConfig()');
  } else {
    // edges.js reads styles, label sizing, marker flags and the configured layout.
    code = replaceCalls(code, /\bZ\(\)/g, 8, 'readLayoutConfig()');
  }
  return Buffer.from('import { brevessLayoutConfig as readLayoutConfig } from "./' + configName + '";\n' + code);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const pkg = path.join(root, 'node_modules/mermaid');
  const notice = 'THIRD_PARTY_NOTICES.md';
  const dest = path.join(root, 'extension/vendor/mermaid');
  const demo = path.join(root, 'docs/assets/demo/native');
  const manifestFile = path.join(demo, 'source-manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile));
  const entries = new Map(manifest.entries.map(entry => [entry.file, entry]));
  const names = fs.readdirSync(path.join(pkg, 'dist', chunks)).filter(n => n.endsWith('.mjs'));
  const assets = ['LICENSE', 'mermaid.esm.min.mjs', ...names.map(n => chunks + n)];
  function mirror(file, bytes) {
    const entry = entries.get(file);
    if (!entry) throw Error('Missing website asset manifest entry for ' + file);
    fs.writeFileSync(path.join(demo, file), bytes);
    Object.assign(entry, { sha256: sha(bytes), bytes: bytes.length });
  }
  for (const file of assets) {
    const official = path.join(pkg, file === 'LICENSE' ? file : 'dist/' + file);
    const bytes = shippingMermaidFile(file, fs.readFileSync(official));
    fs.writeFileSync(path.join(dest, file), bytes);
    mirror('vendor/mermaid/' + file, bytes);
  }
  mirror(notice, fs.readFileSync(path.join(root, 'extension', notice)));
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
}
