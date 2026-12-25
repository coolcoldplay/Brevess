#!/usr/bin/env node
// Agent-run setup. No downloads, API keys, browser profiles, or account tokens.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const installerFile = fileURLToPath(import.meta.url);
const parent = path.resolve(path.dirname(installerFile), '..');
// The repository keeps its runtime in extension/. An installed payload is flat.
const SOURCE = fs.existsSync(path.join(parent, 'manifest.json')) ? parent : path.join(parent, 'extension');
const require = createRequire(path.join(SOURCE, 'scripts', 'setup-agent-connection.mjs'));
const { runtimeFiles, runtimeRevision, BOOTSTRAP_VERSION } = require('../mcp/bootstrap.js');
const { extensionIdsFromManifest } = require('../mcp/server.js');
const { getAgentSetupClients } = require('../core/agent-setup-prompt.js');
export const HOST = 'com.sci_reader.codex_bridge';
const BEGIN = '# BEGIN BREVESS MANAGED MCP';
const END = '# END BREVESS MANAGED MCP';
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const json = value => JSON.stringify(value, null, 2) + '\n';
const exists = file => fs.existsSync(file);
const shellQuote = s => "'" + s.replaceAll("'", "'\\''") + "'";

export function readOptional(file) {
  if (!exists(file)) return null;
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8 * 1024 * 1024) fail('CONFIG_UNSAFE', 'Expected a regular, bounded configuration file: ' + file);
  return fs.readFileSync(file);
}

// Add one JSON member without reserializing any existing member or comments.
// JSONC parsing is strict except comments/trailing commas; duplicate keys fail closed.
export function parseJsonc(source) {
  let i = 0;
  const skip = () => {
    while (i < source.length) {
      if (/\s/u.test(source[i])) { i++; continue; }
      if (source.slice(i, i + 2) === '//') { const e = source.indexOf('\n', i); i = e < 0 ? source.length : e; continue; }
      if (source.slice(i, i + 2) === '/*') { const e = source.indexOf('*/', i + 2); if (e < 0) throw Error('comment'); i = e + 2; continue; }
      break;
    }
  };
  const string = () => {
    const start = i++;
    while (i < source.length) { if (source[i] === '\\') { i += 2; continue; } if (source[i++] === '"') return JSON.parse(source.slice(start, i)); }
    throw Error('string');
  };
  const value = () => {
    skip(); const start = i;
    if (source[i] === '{' || source[i] === '[') {
      const object = source[i++] === '{', endChar = object ? '}' : ']';
      const children = new Map(), output = object ? Object.create(null) : [];
      skip(); let trailing = false;
      while (source[i] !== endChar) {
        let key;
        if (object) { if (source[i] !== '"') throw Error('key'); key = string(); skip(); if (source[i++] !== ':') throw Error('colon'); }
        else key = String(output.length);
        if (children.has(key)) throw Error('duplicate');
        const child = value(); children.set(key, child); output[key] = child.value;
        skip(); trailing = source[i] === ',';
        if (trailing) { i++; skip(); } else if (source[i] !== endChar) throw Error('comma');
        if (i >= source.length) throw Error('end');
      }
      i++; return { start, end: i, children, object, trailing, value: output };
    }
    let v;
    if (source[i] === '"') v = string();
    else { const match = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/u.exec(source.slice(i)); if (!match) throw Error('value'); i += match[0].length; v = JSON.parse(match[0]); }
    return { start, end: i, value: v };
  };
  try { const node = value(); skip(); if (i !== source.length || !node.object) throw Error('root'); return node; }
  catch { fail('CONFIG_PARSE_FAILED', 'Configuration is not an unambiguous JSON/JSONC object. Use the client official configuration UI; no file was changed.'); }
}

export function mergeJsonc(source, keys, entry, owns = () => false) {
  source ||= '{}\n';
  const root = parseJsonc(source); let node = root;
  for (let index = 0; index < keys.length; index++) {
    if (!node.object) fail('CONFIG_CONFLICT', 'MCP settings have an unexpected shape.');
    const key = keys[index], child = node.children.get(key), final = index === keys.length - 1;
    if (child && !final) { node = child; continue; }
    if (child) {
      if (JSON.stringify(child.value) === JSON.stringify(entry)) return source;
      if (!owns(child.value)) fail('CONFIG_CONFLICT', 'A different brevess entry already exists; review it in the client before replacing it.');
      return source.slice(0, child.start) + JSON.stringify(entry, null, 2) + source.slice(child.end);
    }
    let nested = entry;
    for (let j = keys.length - 1; j > index; j--) nested = { [keys[j]]: nested };
    // Insert the missing comma immediately after the previous value (before // comments).
    const children = [...node.children.values()], last = children.at(-1);
    let before = source.slice(0, node.end - 1);
    if (last && !node.trailing) before = source.slice(0, last.end) + ',' + source.slice(last.end, node.end - 1);
    return before + '\n  ' + JSON.stringify(key) + ': ' + JSON.stringify(nested, null, 2) + '\n' + source.slice(node.end - 1);
  }
}

export function mergeBlock(source, block, kind) {
  const text = source || '';
  const start = text.indexOf(BEGIN), end = text.indexOf(END);
  if ((start < 0) !== (end < 0) || (start >= 0 && (end < start || text.indexOf(BEGIN, start + BEGIN.length) >= 0))) fail('CONFIG_CONFLICT', 'An incomplete BREVESS block needs review.');
  const unmanaged = start < 0 ? text : text.slice(0, start) + text.slice(end + END.length);
  if (kind === 'toml' && /\[\s*mcp_servers\s*\.\s*["']?brevess["']?\s*[.\]]/u.test(unmanaged)) fail('CONFIG_CONFLICT', 'An unmanaged Codex brevess entry already exists.');
  if (kind === 'yaml') {
    if (/\b(?:serverName|id):\s*["']?brevess(?:["'\s]|-mcp)/u.test(unmanaged)) fail('CONFIG_CONFLICT', 'An unmanaged Harness brevess entry already exists.');
    const meaningful = unmanaged.split(/\r?\n/u).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
    if (meaningful.length && (!meaningful[0].startsWith('- ') || meaningful.some(l => l === '---' || l === '...'))) fail('CONFIG_CONFLICT', 'Harness patch is not a single sequence; use official MCP settings.');
  }
  const managed = BEGIN + '\n' + block.trimEnd() + '\n' + END;
  return start < 0 ? text + (text.endsWith('\n') || !text ? '' : '\n') + managed + '\n'
    : text.slice(0, start) + managed + text.slice(end + END.length);
}

export function defaultPaths(platform = process.platform, home = os.homedir(), env = process.env) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const app = platform === 'darwin' ? p.join(home, 'Library', 'Application Support') : platform === 'win32' ? env.LOCALAPPDATA || p.join(home, 'AppData', 'Local') : env.XDG_DATA_HOME || p.join(home, '.local', 'share');
  return { root: p.join(app, 'BrevessCodexBridge'), stateDir: p.join(app, 'BrevessMcp') };
}

export function clientConfigPath(client, home, env = process.env) {
  const dir = (custom, fallback) => custom && path.isAbsolute(custom) ? custom : path.join(home, fallback);
  const codebuddy = dir(env.CODEBUDDY_CONFIG_DIR, '.codebuddy');
  const candidates = {
    codex: [path.join(dir(env.CODEX_HOME, '.codex'), 'config.toml')],
    dsh: [path.join(dir(env.DSH_HOME, '.dsh'), 'cordis.patch.yml')],
    antigravity: [path.join(home, '.gemini', 'config', 'mcp_config.json')],
    claude: [path.join(home, '.claude.json')], gemini: [path.join(home, '.gemini', 'settings.json')],
    cursor: [path.join(home, '.cursor', 'mcp.json')], copilot: [path.join(home, '.copilot', 'mcp-config.json')],
    qwen: [path.join(home, '.qwen', 'settings.json')], kimi: [path.join(dir(env.KIMI_CODE_HOME, '.kimi-code'), 'mcp.json')],
    qoder: [path.join(dir(env.QODER_CONFIG_DIR, '.qoder'), 'settings.json')],
    codebuddy: [path.join(codebuddy, '.mcp.json'), path.join(codebuddy, 'mcp.json'), path.join(home, '.codebuddy.json')]
  }[client];
  return candidates?.find(exists) || candidates?.[0] || null;
}

function dirForOpenCode(home, env) {
  return path.join(env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(home,'.config'), 'opencode');
}

export function nativeTargets(platform, home, root) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  if (platform === 'win32') return [p.join(root, HOST + '.json')];
  return (platform === 'darwin'
    ? ['Google/Chrome', 'Microsoft Edge'].map(x => p.join(home, 'Library/Application Support', x, 'NativeMessagingHosts'))
    : ['google-chrome', 'microsoft-edge'].map(x => p.join(home, '.config', x, 'NativeMessagingHosts'))).map(x => p.join(x, HOST + '.json'));
}

export function launcherText(platform, node, entry, env = process.env) {
  if ([node, entry].some(x => /[\r\n\0]/u.test(x))) fail('PATH_INVALID', 'Invalid launcher path.');
  if (platform !== 'win32') return '#!/bin/sh\nunset NODE_OPTIONS NODE_PATH\nexec ' + shellQuote(node) + ' ' + shellQuote(entry) + ' "$@"\n';
  // Batch expansion remains active within double quotes. Reject such paths instead of guessing escaping.
  if ([node, entry].some(x => /[%!"^&|<>]/u.test(x))) fail('PATH_INVALID', 'Windows launcher path contains a command-expansion character.');
  // Keep the installed script ASCII even for a non-ASCII user profile. The
  // browser may launch cmd without a console, where chcp is unavailable.
  const relative = /\\agent\\(versions\\[0-9a-f]{20}\\native-host\\entry\.cjs)$/iu.exec(entry);
  const target = relative ? '%~dp0' + relative[1] : entry;
  const profile = ['LOCALAPPDATA','APPDATA','USERPROFILE'].find(key =>
    env[key] && node.toLowerCase().startsWith(env[key].toLowerCase() + '\\'));
  const runtime = profile ? '%' + profile + '%' + node.slice(env[profile].length) : node;
  if (/[^\x20-\x7e]/u.test(runtime)) fail('PATH_INVALID', 'Choose Node.js in Program Files or local app data.');
  return '@echo off\r\nsetlocal DisableDelayedExpansion\r\nset "NODE_OPTIONS="\r\nset "NODE_PATH="\r\n"' + runtime + '" "' + target + '" %*\r\n';
}

// A live service can finish its existing sessions during a companion upgrade.
// Pin only the exact already-installed server and process reported at upgrade.
function runningPreviousService(active, root, payloadRoot, allowWrite) {
  if (!active || active.allowWrite !== allowWrite) return null;
  try {
    const prior=fs.realpathSync(active.payloadRoot);
    if (path.dirname(prior)!==fs.realpathSync(path.join(root,'agent','versions'))) return null;
    const live=JSON.parse(fs.readFileSync(path.join(active.stateDir,'service.json'),'utf8'));
    if (live.bootstrapVersion!==BOOTSTRAP_VERSION || live.port!==active.port || live.allowWrite!==allowWrite ||
        !Number.isInteger(live.pid) || live.pid<=0) return null;
    const pin={revision:live.revision,pid:live.pid,port:live.port};
    if (active.retiringService?.pid===pin.pid && active.retiringService?.port===pin.port && active.retiringService?.revision===pin.revision) return pin;
    if (prior===payloadRoot || runtimeRevision(prior)!==pin.revision) return null;
    process.kill(pin.pid,0);
    return pin;
  } catch { return null; }
}

export function createPlan(options = {}) {
  const sourceRoot = options.sourceRoot || SOURCE, home = options.home || os.homedir();
  const platform = options.platform || process.platform, env = options.env || process.env;
  const defaults = defaultPaths(platform, home, env), root = options.root || defaults.root;
  if (options.hostOnly && options.clients) fail('ARGUMENT_INVALID', 'Use --host-only without --client.');
  const clients = options.hostOnly ? [] : [...new Set((options.clients || ['codex']).flatMap(x => x.split(',')))];
  if (clients.some(x => !getAgentSetupClients().some(c => c.id === x))) fail('CLIENT_INVALID', 'Choose a listed Agent client.');
  const extensionIds = extensionIdsFromManifest(path.join(sourceRoot, 'manifest.json'));
  const extensionId = options.extensionId;
  if (!/^[a-p]{32}$/u.test(extensionId || '') || !extensionIds.includes(extensionId)) fail('EXTENSION_MISMATCH', 'The extension ID does not match this source package. Use the installed extension version.');
  const files = options.registerOnly ? [] : [...new Set([...runtimeFiles(sourceRoot), 'native-host/host.js', 'native-host/entry.cjs', 'native-host/workbench-agents.cjs', 'native-host/zcode.cjs', 'native-host/agent-login.cjs', 'core/agent-login.js', 'native-host/antigravity-runtime.cjs', 'scripts/setup-agent-connection.mjs'])].sort();
  const sourceBytes = name => fs.readFileSync(name === 'scripts/setup-agent-connection.mjs'
    ? installerFile : path.join(sourceRoot, name));
  const hash = crypto.createHash('sha256');
  for (const name of files) hash.update(name).update(sourceBytes(name));
  const revision = options.registerOnly ? path.basename(sourceRoot) : hash.digest('hex').slice(0, 20);
  const payloadRoot = path.join(root, 'agent', 'versions', revision);
  const activePath = path.join(root, 'agent', 'active.json'), beforeActive = readOptional(activePath);
  let active; try { active = beforeActive ? JSON.parse(beforeActive) : null; } catch { fail('CONFIG_PARSE_FAILED', 'Active companion descriptor is invalid.'); }
  if (beforeActive && (active?.version !== 1 || typeof active.stateDir !== 'string' ||
      typeof active.allowWrite !== 'boolean' || !Number.isInteger(active.port) || active.port < 1 || active.port > 65535 ||
      ['configuredClients','directClients'].some(key => key in active && !Array.isArray(active[key])))) {
    fail('CONFIG_UNSAFE', 'Existing companion settings cannot be upgraded safely.');
  }
  if (options.registerOnly && (!active || fs.realpathSync(payloadRoot) !== fs.realpathSync(sourceRoot) ||
      fs.realpathSync(active.payloadRoot) !== fs.realpathSync(sourceRoot))) fail('AGENT_INSTALLATION_MISMATCH', 'Reload the current BREVESS companion.');
  const stateDir = active?.stateDir || options.stateDir || defaults.stateDir;
  const allowWrite = options.allowWrite === undefined ? active?.allowWrite === true : options.allowWrite === true;
  const port = active?.port || 9537, node = options.node || process.execPath;
  if (![root, stateDir, node].every(path.isAbsolute)) fail('PATH_INVALID', 'Runtime paths must be absolute.');
  const args = [path.join(payloadRoot, 'mcp/server.js'), '--stdio-only', '--state-dir', stateDir, '--port', String(port), allowWrite ? '--allow-write' : '--no-write'];
  const entry = { command: node, args };
  const changes = [], recipes = [];
  const add = (file, data, mode = 0o600) => {
    const before = readOptional(file), after = Buffer.from(data);
    const beforeMode = before ? fs.statSync(file).mode & 0o777 : null;
    if (!before || !before.equals(after) || (platform !== 'win32' && mode === 0o700 && beforeMode !== mode)) {
      changes.push({ file, before, after, mode, beforeMode });
    }
  };
  const owns = value => Array.isArray(value?.args) && value.args[0]?.startsWith(path.join(root, 'agent', 'versions') + path.sep) && value.args[0]?.endsWith(path.join('mcp', 'server.js'));
  // Direct Q&A only authorizes named local adapters in our own companion.
  // No client config, MCP servers, or browser pairing on this path.
  if (options.directOnly && (!options.registerOnly || clients.some(id =>
      !getAgentSetupClients().some(c => c.id === id && c.transport)))) fail('CLIENT_INVALID', 'Unsupported direct adapter.');
  for (const client of options.directOnly ? [] : clients) {
    const registration = {command:node, args:[path.join(payloadRoot,'mcp','presentation-client.cjs'),client]};
    const managedPresenter = val => val?.args?.[1]===client && val.args[0]?.startsWith(path.join(root,'agent','versions')+path.sep) && val.args[0].endsWith(path.join('mcp','presentation-client.cjs'));
    if (client === 'opencode') {
      const cli = require('../native-host/workbench-agents.cjs').locate(client);
      const version = options.openCodeMajor ?? (cli && Number(/^v?([12])\./m.exec(spawnSync(cli.cmd,
        [...cli.args.slice(0,-1), '--version'], {encoding:'utf8', timeout:4000, windowsHide:true}).stdout || '')?.[1]));
      if ([1,2].includes(version)) {
        const configDir = dirForOpenCode(home, env);
        const candidates = ['opencode.jsonc','opencode.json'].map(name => path.join(configDir, name));
        const file = candidates.find(exists) || candidates[0], old = readOptional(file)?.toString('utf8') || '';
        const parents = version === 2 ? ['mcp','servers'] : ['mcp'];
        const entryFor = item => ({type:'local', command:[item.command, ...item.args]});
        const managed = (fn, value) => Array.isArray(value?.command) && fn({args:value.command.slice(1)});
        const base = mergeJsonc(old, [...parents,'brevess'], entryFor(entry), value => managed(owns,value));
        add(file, mergeJsonc(base, [...parents,'brevess-presentations'], entryFor(registration), value => managed(managedPresenter,value)));
        continue;
      }
    }
    if (client === 'zcode') {
      const baseDir = env.ZCODE_DATA_BASE_DIR || home;
      const file = path.join(baseDir, '.zcode', 'cli', 'config.json');
      const old = readOptional(file)?.toString('utf8') || '';
      const stdio = item => ({type:'stdio', ...item, enabled:true});
      const base = mergeJsonc(old, ['mcp','servers','brevess'], stdio(entry), owns);
      add(file, mergeJsonc(base, ['mcp','servers','brevess-presentations'], stdio(registration), managedPresenter));
      continue;
    }
    if (client === 'workbuddy') {
      const file = path.join(home, '.workbuddy', 'mcp.json');
      const old = readOptional(file)?.toString('utf8') || '';
      const base = mergeJsonc(old, ['mcpServers','brevess'], { type:'stdio', ...entry }, owns);
      add(file, mergeJsonc(base, ['mcpServers','brevess-presentations'], {type:'stdio',...registration}, managedPresenter));
      continue;
    }
    const file = clientConfigPath(client, home, env), old = file ? readOptional(file)?.toString('utf8') || '' : '';
    if (client === 'codex') add(file, mergeBlock(old, '[mcp_servers.brevess]\ncommand = ' + JSON.stringify(node) + '\nargs = ' + JSON.stringify(args) + '\nstartup_timeout_sec = 30\ntool_timeout_sec = 120\n\n[mcp_servers.brevess_presentations]\ncommand = ' + JSON.stringify(node) + '\nargs = ' + JSON.stringify([path.join(payloadRoot,'mcp','presentation-client.cjs'),'codex']) + '\ntool_timeout_sec = 120', 'toml'));
    else if (client === 'dsh') add(file, mergeBlock(old, '- insert:\n    - id: brevess-mcp\n      name: "@deepseek-ai/dsh-mcp-client"\n      config:\n        serverName: brevess\n        transport: stdio\n        command: ' + JSON.stringify(node) + '\n        args: ' + JSON.stringify(args) + '\n        env: {}\n        cwd: ' + JSON.stringify(payloadRoot) + '\n    - id: brevess-presentations\n      name: "@deepseek-ai/dsh-mcp-client"\n      config:\n        serverName: brevess-presentations\n        transport: stdio\n        command: ' + JSON.stringify(node) + '\n        args: ' + JSON.stringify([path.join(payloadRoot,'mcp','presentation-client.cjs'),'dsh']) + '\n        env: {}\n        cwd: ' + JSON.stringify(payloadRoot), 'yaml'));
    else if (file) {
      const entryFor = data => client === 'copilot' ? {type:'local',...data,tools:['*']} : data;
      const base=mergeJsonc(old,['mcpServers','brevess'],entryFor(entry),owns);
      add(file,mergeJsonc(base,['mcpServers','brevess-presentations'],entryFor(registration),managedPresenter));
    }
    else {
      const file = path.join(root, 'agent', 'client-configs', client + '.json');
      add(file, json({ mcpServers: { brevess: entry, 'brevess-presentations':registration } }));
      recipes.push({ client, state: 'client-setup-required', configurationFile: file,
        next: client === 'opencode' ? 'Detect installed OpenCode version. Use its official mcp add --global command; V1 and V2 config schemas differ. Pass command and args from this file without a shell.'
          : 'Add the generated stdio server in this client official MCP settings. Do not mark complete until actual tools/call succeeds.' });
    }
  }
  for (const f of files) add(path.join(payloadRoot, f), sourceBytes(f));
  const configuredClients=[...new Set([...(Array.isArray(active?.configuredClients)?active.configuredClients:[]),
    ...clients.filter(id=>!options.directOnly&&!recipes.some(recipe=>recipe.client===id))])];
  const directClients=[...new Set([...(Array.isArray(active?.directClients)?active.directClients:[]),
    ...(options.directOnly ? clients : [])])];
  const retiringService=runningPreviousService(active,root,payloadRoot,allowWrite);
  const { retiringService: _oldService, ...existing } = active || {};
  add(activePath, json({ ...existing, version: 1, payloadRoot, stateDir, nativeStateDir: root, port, allowWrite, configuredClients,
    ...(directClients.length ? {directClients} : {}), ...(retiringService ? {retiringService} : {}) }));
  if (options.registerOnly) return {root, clients, platform, revision, payloadRoot, node, extensionId, stateDir, allowWrite, changes, recipes, registry:[]};
  const launcher = path.join(root, 'agent', platform === 'win32' ? 'native-host.cmd' : 'native-host');
  add(launcher, launcherText(platform, node, path.join(payloadRoot, 'native-host/entry.cjs'), env), 0o700);
  if (platform === 'darwin') {
    const {guide} = require('../core/agent-login.js');
    const {launcherPath, macLauncher} = require('../native-host/agent-login.cjs');
    for (const {id} of getAgentSetupClients()) {
      if (guide(id)?.command) add(launcherPath(root,id), macLauncher(node,payloadRoot,id), 0o700);
    }
  }
  const manifest = { name: HOST, description: 'BREVESS local Agent connection', path: launcher, type: 'stdio', allowed_origins: extensionIds.map(id => `chrome-extension://${id}/`) };
  const nativeFiles = nativeTargets(platform, home, root); for (const f of nativeFiles) add(f, json(manifest));
  const registry = platform === 'win32' ? ['Google\\Chrome', 'Microsoft\\Edge'].map(x => ({ key: 'HKCU\\Software\\' + x + '\\NativeMessagingHosts\\' + HOST, value: nativeFiles[0] })) : [];
  return { root, clients, platform, revision, payloadRoot, node, extensionId, stateDir, allowWrite, changes, recipes, registry };
}

function writeAtomic(file, bytes, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.' + crypto.randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, bytes, { flag: 'wx', mode });
    if (process.platform !== 'win32' && mode !== null) fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, file);
  }
  finally { if (exists(tmp)) fs.unlinkSync(tmp); }
}
// reg query writes localized console text. Unicode paths and access failures
// must round-trip exactly, including the previous registration for rollback.
function regRead(key) {
  const command = [
    "$ErrorActionPreference='Stop'",
    "$k=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($env:BREVESS_REG_KEY)",
    "if (!$k -or ($k.GetValueNames() -notcontains '')) { exit 3 }",
    "if ($k.GetValueKind('') -ne 'String') { exit 4 }",
    "[Console]::Write([Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($k.GetValue(''))))"
  ].join('; ');
  const exe = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const r = spawnSync(exe, ['-NoProfile', '-NonInteractive', '-Command', command], {
    encoding:'ascii', windowsHide:true, shell:false, timeout:10000,
    env:{ ...process.env, BREVESS_REG_KEY: key.slice('HKCU\\'.length) }
  });
  if (r.status === 3) return null;
  if (r.status === 4) fail('REGISTRY_CONFLICT', 'Existing native host registration is not REG_SZ.');
  if (r.status !== 0) fail('REGISTRY_FAILED', 'Could not read native host registration.');
  const bytes = Buffer.from(r.stdout, 'base64');
  if (bytes.toString('base64') !== r.stdout) fail('REGISTRY_FAILED', 'Unexpected registration output.');
  return bytes.toString('utf16le');
}
function regWrite(key, value) {
  const args = value === null ? ['delete', key, '/ve', '/f'] : ['add', key, '/ve', '/t', 'REG_SZ', '/d', value, '/f'];
  const r = spawnSync(path.join(process.env.SystemRoot, 'System32', 'reg.exe'), args,
    { windowsHide:true, shell:false, timeout:10000 });
  if (r.status !== 0) fail('REGISTRY_FAILED', 'Could not update native host registration.');
}

export function applyPlan(plan) {
  const check = spawnSync(plan.node, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 5000, shell: false });
  if (check.status !== 0 || !(Number(/^v(\d+)\./u.exec(check.stdout)?.[1]) >= 22)) fail('NODE_REQUIRED', 'Use an installed Node.js 22 or newer runtime.');
  // Read the registry before the last file checks. Starting PowerShell can
  // take time, during which a live client might change its settings.
  const registry = plan.registry.map(r => ({ ...r, before: regRead(r.key) })).filter(r => r.before !== r.value);
  for (const c of plan.changes) {
    const now = readOptional(c.file);
    if ((now === null) !== (c.before === null) || (now && !now.equals(c.before))) fail('CONFIG_CHANGED', 'Configuration changed while preparing setup. Retry.');
  }
  if (!plan.changes.length && !registry.length) return { status: plan.recipes.length ? 'client-setup-required' : 'already-configured', recipes: plan.recipes };
  const backupDir = path.join(plan.root, 'agent', 'backups', new Date().toISOString().replaceAll(':', '-') + '-' + crypto.randomUUID().slice(0, 8));
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  const records = plan.changes.map((c, i) => {
    const backup = c.before ? path.join(backupDir, i + '.bak') : null;
    if (backup) fs.writeFileSync(backup, c.before, { mode: 0o600, flag: 'wx' });
    return { file: c.file, backup, beforeHash: c.before ? digest(c.before) : null, afterHash: digest(c.after), beforeMode: c.beforeMode };
  });
  const receiptFile = path.join(backupDir, 'receipt.json');
  const receipt = { version: 1, state: 'prepared', clients: plan.clients, files: records, registry };
  writeAtomic(receiptFile, json(receipt), 0o600);
  const applied = [], appliedRegistry = [];
  try {
    for (const c of plan.changes) { writeAtomic(c.file, c.after, c.mode); applied.push(c); }
    for (const r of registry) {
      regWrite(r.key, r.value);
      appliedRegistry.push(r);
      if (regRead(r.key) !== r.value) fail('REGISTRY_FAILED', 'Could not verify native host registration.');
    }
    receipt.state = 'applied'; writeAtomic(receiptFile, json(receipt), 0o600);
  } catch (error) {
    for (const r of appliedRegistry.reverse()) regWrite(r.key, r.before);
    for (const c of applied.reverse()) { if (c.before) writeAtomic(c.file, c.before, c.beforeMode); else fs.unlinkSync(c.file); }
    receipt.state = 'rolled-back'; writeAtomic(receiptFile, json(receipt), 0o600); throw error;
  }
  return { status: plan.recipes.length ? 'client-setup-required' : 'configured-not-tested', receipt: receiptFile, recipes: plan.recipes };
}

export function restoreReceipt(receiptFile) {
  const receipt = JSON.parse(fs.readFileSync(receiptFile, 'utf8'));
  if (receipt.version !== 1 || receipt.state !== 'applied') fail('RESTORE_INVALID', 'This receipt is not an applied setup.');
  // Check everything first: never roll over later user edits or changed backups.
  for (const r of receipt.files) {
    const now = readOptional(r.file);
    if (!now || digest(now) !== r.afterHash) fail('RESTORE_CONFLICT', 'A file has changed after setup; no files restored: ' + r.file);
    if (r.backup && digest(fs.readFileSync(r.backup)) !== r.beforeHash) fail('RESTORE_INVALID', 'Backup checksum mismatch.');
  }
  for (const r of receipt.registry || []) if (regRead(r.key) !== r.value) fail('RESTORE_CONFLICT', 'Native host registration changed after setup.');
  for (const r of [...(receipt.registry || [])].reverse()) regWrite(r.key, r.before);
  for (const r of [...receipt.files].reverse()) { if (r.backup) writeAtomic(r.file, fs.readFileSync(r.backup), r.beforeMode); else fs.unlinkSync(r.file); }
  receipt.state = 'restored'; writeAtomic(receiptFile, json(receipt), 0o600);
  return { status: 'restored', files: receipt.files.length, researchDataRemoved: false };
}

export function registerInstalledClient({payloadRoot, extensionId, client, directOnly=false}) {
  const root = path.resolve(payloadRoot, '../../..');
  const directory = path.join(root, 'agent', 'client-settings-locks');
  fs.mkdirSync(directory, {recursive:true, mode:0o700});
  // Publish our own marker before checking for another writer. A stale marker
  // has a unique name and can never be acquired by a new settings request.
  const marker = process.pid + '-' + crypto.randomUUID();
  const lockPath = path.join(directory, marker);
  fs.writeFileSync(lockPath, '', {flag:'wx', mode:0o600});
  try {
    for (const name of fs.readdirSync(directory)) {
      const match = /^(\d+)-[a-f0-9-]{36}$/.exec(name);
      if (!match || name === marker) continue;
      try { process.kill(Number(match[1]), 0); }
      catch (error) {
        if (error.code === 'ESRCH') { fs.rmSync(path.join(directory, name), {force:true}); continue; }
      }
      fail('AGENT_CONNECTION_BUSY', 'Another client setup is in progress.');
    }
    const plan = createPlan({sourceRoot:payloadRoot, root, clients:[client], extensionId, registerOnly:true, directOnly});
    const result = applyPlan(plan);
    return {client, registered:plan.recipes.length === 0, state:result.status,
      ...(plan.recipes.length ? {configuration:JSON.parse(fs.readFileSync(plan.recipes[0].configurationFile,'utf8'))} : {})};
  } finally {
    fs.rmSync(lockPath, {force:true});
  }
}

export function parseArgs(args) {
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--host-only') options.hostOnly = true;
    else if (arg === '--guided') options.guided = true;
    else if (arg === '--allow-write') options.allowWrite = true;
    else if (arg === '--read-only') options.allowWrite = false;
    else if (['--client', '--extension-id', '--restore'].includes(arg)) {
      const value = args[++i]; if (!value || value.startsWith('--')) fail('ARGUMENT_INVALID', 'Missing argument for ' + arg);
      if (arg === '--client') options.clients = value.split(','); else options[arg === '--restore' ? 'restore' : 'extensionId'] = value;
    } else fail('ARGUMENT_INVALID', 'Unknown setup argument: ' + arg);
  }
  return options;
}

function installHint(code) {
  switch (code) {
    case 'NODE_REQUIRED': return '请从 https://nodejs.org 安装 Node.js 22 或更新版本，再双击安装文件。';
    case 'REGISTRY_CONFLICT':
    case 'REGISTRY_FAILED': return '无法确认当前用户的浏览器注册信息。请联系管理员检查 Windows PowerShell 和本机消息传递策略。';
    case 'PATH_INVALID': return '请使用默认位置安装的 Node.js，并检查安装路径是否含特殊字符。';
    case 'CONFIG_CHANGED':
    case 'EBUSY': return '正在修改安装文件。请等待其他安装或连接操作结束后重试。';
    case 'CONFIG_PARSE_FAILED':
    case 'CONFIG_UNSAFE': return '现有配置无法安全更新。请保留原文件和备份，联系维护者。';
    case 'EPERM':
    case 'EACCES': return '无法写入当前用户目录。请检查文件权限或联系管理员，不要关闭系统保护。';
    case 'ENOSPC': return '磁盘空间不足。请腾出空间后重试。';
    default: return '请重新下载与扩展同版本的官方组件，完整解压后再试。';
  }
}

if (import.meta.main ?? (process.argv[1] && exists(process.argv[1]) && !path.relative(fs.realpathSync(process.argv[1]), installerFile))) {
  const guided = process.argv.includes('--guided');
  try {
    const options = parseArgs(process.argv.slice(2));
    if (Number(process.versions.node.split('.')[0]) < 22) fail('NODE_REQUIRED', installHint('NODE_REQUIRED'));
    if (guided && (!options.hostOnly || options.restore || options.dryRun || options.allowWrite !== undefined)) {
      fail('ARGUMENT_INVALID', 'Guided installation supports host-only setup.');
    }
    if (options.restore) {
      if (options.dryRun) fail('ARGUMENT_INVALID', '--restore and --dry-run cannot be combined.');
      console.log(json(restoreReceipt(options.restore)));
    } else {
      if (options.hostOnly && options.dryRun && !options.extensionId) {
        options.extensionId = extensionIdsFromManifest(path.join(SOURCE, 'manifest.json'))[0];
      }
      const plan = createPlan(options);
      if (guided) {
        const result = applyPlan(plan);
        console.log(result.status === 'already-configured' ? '本机组件已是当前版本，无需重复安装。' : '本机组件已安装。');
        if (result.receipt) console.log('回退记录编号 ' + path.basename(path.dirname(result.receipt)) + '（见 README.txt）。');
        console.log('现在可以关闭此窗口。回到 BREVESS 的「本机 Agent」，选择应用并完成连接测试。');
      } else console.log(json(options.dryRun ? { status: 'plan-only', clients: plan.clients, root: plan.root,
        files: plan.changes.map(c => c.file), registry: plan.registry.map(r => r.key), recipes: plan.recipes,
        officialLogin: 'unchanged', modelRoutes: 'unchanged', allowWrite: plan.allowWrite }
        : applyPlan(plan)));
    }
  } catch (error) {
    if (guided) console.log('安装未完成。' + installHint(error.code));
    else console.error(json({ error: error.code || 'SETUP_FAILED', message: error.code ? error.message : 'Setup failed; review file permissions and the configuration format.' }));
    process.exitCode = guided ? 2 : 1;
  }
}
