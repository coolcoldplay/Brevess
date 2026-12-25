#!/usr/bin/env node
// Use the installer's own inventory to avoid copying development assets or user state.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createPlan } from './setup-agent-connection.mjs';
import { extensionIdsFromManifest } from '../extension/mcp/server.js';

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifestFile = path.join(project,'extension','manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestFile));
const id = extensionIdsFromManifest(manifestFile)[0];
const label = manifest.version_name.replace(/[^A-Za-z0-9. -]/gu, '-');
const name = 'Brevess-Agent-' + manifest.version_name.replace(/[^A-Za-z0-9.-]/gu, '-');
const out = path.join(project,'dist','agent');
const staging = fs.mkdtempSync(path.join(os.tmpdir(),'brevess-build-'));
try {
  const plan = createPlan({home:path.join(staging,'empty'),platform:'darwin',env:{},hostOnly:true,extensionId:id});
  const folder = path.join(staging,name);
  function write(relative,data,mode=0o644){
    const file = path.join(folder,relative);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,data,{flag:'wx',mode});
    fs.chmodSync(file,mode);
  }
  for(const item of plan.changes){
    if(item.file.startsWith(plan.payloadRoot + path.sep))write(path.relative(plan.payloadRoot,item.file),item.after);
  }
  write('LICENSE',fs.readFileSync(path.join(project,'LICENSE')));
  const install='scripts/setup-agent-connection.mjs --host-only --extension-id '+id;
  write('Install-Mac.command',`#!/bin/sh
unset NODE_OPTIONS NODE_PATH CDPATH
echo 'BREVESS ${label} · 正在检查本机组件…'
finish() {
  if [ -t 0 ]; then
    printf '按回车键结束。'
    read -r done
  fi
  exit "$1"
}
incomplete() {
  echo '无法启动安装。请在访达中完整解压官方 ZIP，保留文件夹里的所有文件后重试。'
  finish 1
}
cd -- "$(/usr/bin/dirname "$0")" 2>/dev/null || incomplete
[ -f scripts/setup-agent-connection.mjs ] && [ -f manifest.json ] || incomplete
try_node() {
  case "$1" in /*/node) ;; *) return ;; esac
  [ -f "$1" ] && [ -x "$1" ] && [ ! "$1" -ef ./node ] || return
  "$1" -e 'process.exit(parseInt(process.versions.node)>=22?0:1)' >/dev/null 2>&1 || return
  "$1" ${install} --guided 2>/dev/null
  result=$?
  case "$result" in 0|2) finish "$result" ;; *) incomplete ;; esac
}
for NODE in "$BREVESS_NODE" /opt/homebrew/bin/node /usr/local/bin/node /opt/homebrew/opt/node@*/bin/node /usr/local/opt/node@*/bin/node \\
  "$HOME/.local/bin/node" "$HOME/.volta/bin/node" "$HOME/.nvm/versions/node/"*/bin/node "$(command -v node)" \\
  /Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node; do
  try_node "$NODE"
done
echo '未找到可用的 Node.js 22 或更新版本。已安装到其他位置？请选择可信的 node 文件，否则点取消。'
if [ -t 0 ]; then
  NODE=$(/usr/bin/osascript -e 'POSIX path of (choose file with prompt "请选择已安装的 Node.js 22 或更高版本的 node 文件。未安装请点取消。")' 2>/dev/null)
  try_node "$NODE"
fi
echo '请从 https://nodejs.org 安装 Node.js 22 或更新版本，再双击 Install-Mac.command。'
finish 1
`,0o755);
  // A fixed PowerShell command avoids interpolating executable names into cmd
  // syntax. Never run a node.exe found in the extraction folder.
  const windowsSetup = String.raw`
    $here = (Get-Location).Path
    $paths = @($env:BREVESS_NODE, ($env:ProgramFiles + '\nodejs\node.exe'), ($env:ProgramW6432 + '\nodejs\node.exe'), ($env:LOCALAPPDATA + '\Programs\nodejs\node.exe'), ($env:NVM_SYMLINK + '\node.exe'))
    foreach ($dir in $env:Path.Split(';')) { $paths += $dir.Trim([char]34) + '\node.exe' }
    function Install-IfSupported($node) {
      if ($node -notmatch '^[A-Za-z]:\\(?:.*\\)?node\.exe$' -or !(Test-Path -LiteralPath $node -PathType Leaf)) { return }
      if ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($node)) -eq $here) { return }
      & $node -e 'process.exit(parseInt(process.versions.node)>=22?0:1)' *> $null
      if ($?) { & $node ${install} --guided; exit $LASTEXITCODE }
    }
    foreach ($node in $paths) { Install-IfSupported $node }
    Write-Host '未找到可用的 Node.js 22 或更新版本。已安装到其他位置？请选择可信的 node.exe，否则点取消。'
    Add-Type -AssemblyName System.Windows.Forms
    $dialog = New-Object System.Windows.Forms.OpenFileDialog
    $dialog.Title = '选择已安装的 Node.js 22 或更新版本。未安装请点取消。'
    $dialog.Filter = 'Node.js|node.exe'
    if ($dialog.ShowDialog() -eq 'OK') { Install-IfSupported $dialog.FileName }
    Write-Host '请从 https://nodejs.org 安装 Node.js 22 或更新版本，再双击 Install-Windows.cmd。'
    exit 2
  `.trim().replace(/\n\s*\}/gu, ' }').replace(/\{\n\s*/gu, '{ ').replace(/\n\s*/gu, '; ');
  write('Install-Windows.cmd',String.raw`@echo off
setlocal DisableDelayedExpansion
set "NODE_OPTIONS="
set "NODE_PATH="
"%SystemRoot%\System32\chcp.com" 65001 >nul
echo BREVESS ${label} · 正在检查本机组件…
pushd "%~dp0" 2>nul || goto incomplete
if not exist "scripts\setup-agent-connection.mjs" goto incomplete
if not exist "manifest.json" goto incomplete
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -STA -Command "${windowsSetup}" 2>nul
set "result=%errorlevel%"
popd
if "%result%"=="0" goto done
if "%result%"=="2" goto done
:incomplete
echo 无法启动安装。请在资源管理器中先点“全部解压”，再双击文件。如 Windows PowerShell 受限，请联系管理员。
set "result=1"
:done
pause
exit /b %result%
`.replaceAll('\n','\r\n'));
  write('README.txt',`BREVESS ${manifest.version_name} 本机组件

1. 核对官方来源和版本。将 ZIP 完整解压到本机，保留文件夹中的所有文件。
2. Mac 双击 Install-Mac.command。Windows 双击 Install-Windows.cmd。使用日常浏览器所在的用户账号即可。
3. 安装完成后回到 BREVESS 的「本机 Agent」，选择应用并完成连接测试。首次测试会向所选服务发送一条简短消息，可能消耗额度。Chrome 和 Edge 分别保存连接。

如果找不到 Node.js 22 或更新版本，已安装的用户可选择可信的 node 或 node.exe 文件。未安装请取消选择，从 https://nodejs.org 安装后再双击。安装程序不会下载软件。
如果系统阻止打开，请先核对下载来源和校验值，保留系统保护。受管电脑请联系管理员。
更新或修复时，解压与扩展同版本的组件，再次双击安装。安装仅登记本机通信组件，保留原有权限和各 Agent 的 MCP 配置。访问总库时需另行开启 MCP。

高级选项
使用其他 Node.js 路径，可将 BREVESS_NODE 设为该程序的完整路径，或在解压目录运行 node ${install}。末尾添加 --dry-run 只预览。
回退记录按安装时显示的编号保存在以下目录，首次安装或更新有改动时才会创建。
Mac   ~/Library/Application Support/BrevessCodexBridge/agent/backups/
Windows   %LOCALAPPDATA%\\BrevessCodexBridge\\agent\\backups\\
仅使用自己电脑上对应编号下的 receipt.json。在解压目录运行 node scripts/setup-agent-connection.mjs --restore "receipt.json 的完整路径"。若安装后文件发生更改，回退会停止。请保留记录并联系维护者。
`);
  execFileSync(process.execPath,[path.join(folder,'scripts/setup-agent-connection.mjs'),'--host-only','--extension-id',id,'--dry-run'],{
    cwd:folder,env:{HOME:staging,PATH:process.env.PATH}
  });
  execFileSync('zip',['-q','-X','-r',name+'.zip',name],{cwd:staging});
  const bytes=fs.readFileSync(path.join(staging,name+'.zip'));
  fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,name+'.zip'),bytes);
  const sum=createHash('sha256').update(bytes).digest('hex')+'  '+name+'.zip';
  fs.writeFileSync(path.join(out,name+'.zip.sha256'),sum+'\n');
  console.log(sum);
}finally{
  fs.rmSync(staging,{recursive:true,force:true});
}
