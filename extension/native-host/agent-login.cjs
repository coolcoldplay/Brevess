'use strict';
// The extension supplies only a catalog ID. Resolve the installation again on
// every click. Never accept a path, argv, shell string, URL or credential.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {execFile, spawnSync} = require('node:child_process');
const execute = require('node:util').promisify(execFile);
const {guide} = require('../core/agent-login.js');
const fail = () => Object.assign(Error('Login launcher unavailable'), {code:'AGENT_LOGIN_UNAVAILABLE'});

function target(id, binary, platform = process.platform) {
  if (!binary || !['darwin','win32'].includes(platform) || !guide(id)) return {};
  if (id === 'dsh' && binary.executable) return {loginTarget:'desktop'};
  if (id === 'workbuddy' && binary.product) return {loginTarget:'desktop', embedded:true};
  if (binary.cursorAlias || !guide(id, 'cli', {loginTarget:'terminal'}).command) return {};
  return {loginTarget:'terminal'};
}

function loginPlan(id, binary, platform = process.platform) {
  const {loginTarget} = target(id, binary, platform);
  if (!loginTarget) throw fail();
  const p = platform === 'win32' ? path.win32 : path.posix;
  const valid = s => typeof s === 'string' && p.isAbsolute(s) && !/[\0\r\n"]/.test(s);
  if (loginTarget === 'desktop') {
    let exe = binary.executable;
    if (id === 'workbuddy') {
      if (!valid(binary.product)) throw fail();
      exe = platform === 'darwin' ? p.resolve(binary.product, '../../../../..')
        : p.resolve(binary.product, '../../../../WorkBuddy.exe');
    } else if (platform === 'darwin' && valid(exe)) exe = p.resolve(exe, '../../..');
    const name = id === 'workbuddy' ? 'WorkBuddy' : 'DeepSeek Harness';
    if (!valid(exe) || p.basename(exe) !== name + (platform === 'darwin' ? '.app' : '.exe')) throw fail();
    return {loginTarget, exe, args:[]};
  }
  const {command, inside} = guide(id, 'cli', {loginTarget});
  if (!valid(binary.cmd)) throw fail();
  const args = command.slice(1);
  // Windows npm packages use our Node runtime plus a resolved JS entry point.
  // Streaming/ACP flags from the model transport never belong in a login.
  if (id === 'zcode' && binary.cmd === process.execPath) {
    const entry = binary.args?.[0];
    if (!valid(entry) || p.basename(entry) !== 'zcode.cjs') throw fail();
    args.unshift(entry);
  } else if (platform === 'win32' && binary.cmd === process.execPath) {
    const entry = binary.args?.[0];
    if (!valid(entry) || !/\.[cm]?js$/i.test(entry)) throw fail();
    args.unshift(entry);
  } else if (p.basename(binary.cmd) !== command[0] + (platform === 'win32' ? '.exe' : '')) throw fail();
  return {loginTarget, exe:binary.cmd, args, inside};
}

// Install these fixed launchers with the companion, once. Browser processes
// never generate executable files, and do not choose shell text or paths.
function launcherPath(root, id) {
  if (!guide(id)?.command) throw fail();
  return path.join(root, 'agent', 'login', 'BREVESS-' + id + '.command');
}
function macLauncher(node, payload, id) {
  if (!guide(id)?.command || [node,payload].some(s => !path.isAbsolute(s) || /[\r\n\0]/.test(s))) throw fail();
  const quote = s => "'" + s.replaceAll("'", "'\\''") + "'";
  return '#!/bin/sh\nexport PATH=' + quote(path.dirname(node)) + ':"$PATH"\nexec ' +
    [node, path.join(payload,'native-host','agent-login.cjs'), id].map(quote).join(' ') + '\n';
}

function terminalLogin(id) {
  if (process.platform !== 'darwin' || !guide(id)?.command) throw fail();
  const command = require('./workbench-agents.cjs').locate(id);
  const {exe, args, inside} = loginPlan(id, command);
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'brevess-login-'));
  try {
    console.log('BREVESS · 请在官方客户端完成登录，再回到浏览器继续连接。');
    if (inside) console.log('进入客户端后，如未出现登录选项，请输入 ' + inside + ' 并回车。');
    const result = spawnSync(exe, args, {cwd, shell:false, stdio:'inherit', env:{...process.env,...command.env}});
    if (result.error) throw fail();
    process.exitCode = result.status ?? 1;
  } finally {
    try { fs.rmdirSync(cwd); } catch {}
  }
}

async function openLogin(id) {
  if (!guide(id)) throw fail();
  const binary = id === 'dsh' ? require('./host.js').findHarnessInstallation() : require('./workbench-agents.cjs').locate(id);
  const plan = loginPlan(id, binary);
  const settings = {timeout:10000, windowsHide:true, shell:false};
  if (process.platform === 'win32') {
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const args = plan.args.map(s => '"' + s + '"').join(' ');
    // Start-Process opens a separate interactive console outside Native Messaging.
    const start = "$ErrorActionPreference='Stop'\nStart-Process -FilePath $env:BREVESS_LOGIN_EXE" +
      (args ? ' -ArgumentList $env:BREVESS_LOGIN_ARGS' : '');
    await execute(ps, ['-NoProfile','-NonInteractive','-Command',start], {...settings, cwd:os.tmpdir(),
      env:{...process.env,...binary.env, BREVESS_LOGIN_EXE:plan.exe, BREVESS_LOGIN_ARGS:args}});
  } else if (plan.loginTarget === 'desktop') {
    await execute('/usr/bin/open', [plan.exe], settings);
  } else {
    const root = path.resolve(__dirname,'../../../..');
    const file = launcherPath(root, id === 'workbuddy' ? 'codebuddy' : id);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || (stat.mode & 0o022) || !(stat.mode & 0o100) || stat.uid !== process.getuid()) throw fail();
    await execute('/usr/bin/open', ['-b','com.apple.Terminal',file], settings);
  }
  return plan.loginTarget;
}
if (require.main === module) {
  try { terminalLogin(process.argv[2]); }
  catch { console.error('未能启动登录，请按 BREVESS 内的步骤手动登录。'); process.exitCode = 1; }
}
module.exports = {target, loginPlan, launcherPath, macLauncher, openLogin};
