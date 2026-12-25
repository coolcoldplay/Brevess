'use strict';
// Managed Node entry. The legacy Windows SEA remains self-contained in host.js.
// Chrome supplies the caller origin; never accept an extension ID from a message.
const path = require('node:path');
const fs = require('node:fs');
const { extensionIdsFromManifest } = require('../mcp/server.js');
const { control } = require('../mcp/connection-service.js');
const { CodexBridgeHost, createNativeMessageParser, encodeNativeMessage } = require('./host.js');
const root = path.resolve(__dirname, '..');
let origin;
try { origin = new URL(process.argv[2]); } catch { process.exit(1); }
if (origin.protocol !== 'chrome-extension:' || origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password || origin.port ||
    !extensionIdsFromManifest(path.join(root, 'manifest.json')).includes(origin.hostname)) process.exit(1);
const companionVersion = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')).version_name;
const active = JSON.parse(fs.readFileSync(path.resolve(root, '..', '..', 'active.json'), 'utf8'));
if (fs.realpathSync(active.payloadRoot) !== fs.realpathSync(root) || !path.isAbsolute(active.nativeStateDir)) process.exit(1);
process.env.BREVESS_NATIVE_STATE_DIR = active.nativeStateDir;
const send = message => process.stdout.write(encodeNativeMessage(message));
const host = new CodexBridgeHost({ send });
let closed = false;
const agentJobs=new Set();
const logins=new Map();
const agentClients=require('../core/agent-setup-prompt.js').getAgentSetupClients();
const knownClient=id=>agentClients.some(client=>client.id===id);
// One native round trip, no account probes, config edits or model calls.
function inspectClients() {
  const installed = configuredClients();
  const host = require('./host.js');
  return agentClients.map(({id, transport}) => {
    let cliAvailable = null, issue, binary;
    try {
      if (id === 'codex') cliAvailable = !!host.findCodexBinary();
      else if (id === 'dsh' || transport) {
        binary = id === 'dsh' ? host.findHarnessInstallation() : require('./workbench-agents.cjs').locate(id);
        cliAvailable = !!binary;
      }
    } catch (error) {
      cliAvailable = false;
      if (error.code === 'HARNESS_VERSION_UNSUPPORTED') issue = error.code;
    }
    return {id, registered:installed.includes(id), cliAvailable, issue, ...require('./agent-login.cjs').target(id, binary)};
  });
}
function settingsCommand(message) {
  const {type,requestId,client} = message;
  const sendStage = data => { if (!closed) send({type:type+'.result',requestId,client,...data}); };
  const reject = error => sendStage({ok:false, error:{code:/^(AGENT_|CONFIG_|NODE_REQUIRED)/.test(error.code||'') ? error.code : 'AGENT_CONNECTION_FAILED'}});
  if (!requestId || !knownClient(client)) { reject({code:'AGENT_CLIENT_INVALID'}); return; }
  if (type === 'agent.settings.inspect') {
    const inventory=inspectClients();
    const {registered,cliAvailable}=inventory.find(item=>item.id===client);
    sendStage({ok:true,registered,cliAvailable,inventory,companionVersion});return;
  }
  if (type === 'agent.settings.openLogin') {
    require('./agent-login.cjs').openLogin(client)
      .then(target => sendStage({ok:true,target}), reject);
    return;
  }
  if (type === 'agent.settings.code') {
    try {
      const flow = logins.get(requestId);
      if (!flow || client !== 'antigravity') throw Object.assign(Error(),{code:'AGENT_LOGIN_EXPIRED'});
      flow.submit(message.code);
    } catch (error) { reject(error); }
    return;
  }
  const abort = new AbortController();
  agentJobs.add(abort);
  const timeout=setTimeout(()=>abort.abort(), type==='agent.settings.configure'?30000:600000);
  (async()=>{
    if(type === 'agent.settings.configure' || type === 'agent.settings.enable') {
      const directOnly = type === 'agent.settings.enable';
      if (directOnly && !require('./workbench-agents.cjs').locate(client)) throw Object.assign(Error(),{code:'AGENT_CLI_MISSING'});
      const {registerInstalledClient} = await import('../scripts/setup-agent-connection.mjs');
      const result=registerInstalledClient({payloadRoot:root,extensionId:origin.hostname,client,directOnly});
      sendStage({ok:true,...result});
    } else {
      if(client!=='antigravity')throw Object.assign(Error(),{code:'AGENT_CLIENT_INVALID'});
      const runtime=require('./antigravity-runtime.cjs');
      const command=require('./workbench-agents.cjs').locate(client);
      if(type==='agent.settings.install') {
        if(!command)await runtime.install(active.nativeStateDir,abort.signal);
        sendStage({ok:true,stage:'installed'});
      } else {
        if(!command)throw Object.assign(Error(),{code:'AGENT_CLI_MISSING'});
        const flow=runtime.login(command, data=>sendStage({ok:true,...data}), abort.signal);
        logins.set(requestId,flow);await flow.done;sendStage({ok:true,stage:'complete'});
      }
    }
  })().catch(reject).finally(()=>{clearTimeout(timeout);logins.delete(requestId);agentJobs.delete(abort);});
}
const configuredClients=(key='configuredClients')=>{
  const current=JSON.parse(fs.readFileSync(path.resolve(root,'..','..','active.json'),'utf8'));
  return Array.isArray(current[key]) ? current[key].filter(knownClient) : [];
};
// Compatibility path for the public, token-free MinerU file-slot endpoint.
// Never accept a URL, filename, credential or PDF bytes from the extension.
async function prepareMineruSlot(args, signal) {
  if (!args || typeof args.language !== 'string' || !/^[a-z_]{2,24}$/i.test(args.language) ||
      !['enable_table','enable_formula','is_ocr'].every(key => typeof args[key] === 'boolean') ||
      Object.keys(args).length !== 4) throw Error('Invalid options');
  const response = await fetch('https://mineru.net/api/v1/agent/parse/file', {
    method:'POST', credentials:'omit', redirect:'error', signal,
    headers:{'Content-Type':'application/json'}, body:JSON.stringify({...args, file_name:'article.pdf'})
  });
  if (!response.ok) throw Error('MinerU unavailable');
  const parts = [];
  let total = 0;
  for await (const chunk of response.body) {
    if ((total += chunk.length) > 16384) throw Error('Oversize receipt');
    parts.push(chunk);
  }
  const payload = JSON.parse(Buffer.concat(parts).toString('utf8'));
  const {file_url, task_id} = payload.data || {};
  const url = new URL(file_url);
  if (Number(payload.code) !== 0 || typeof task_id !== 'string' || !/^[a-z0-9_-]{8,128}$/i.test(task_id) ||
      url.origin !== 'https://mineru.oss-cn-shanghai.aliyuncs.com' || url.username || url.password ||
      url.hash || !url.pathname.startsWith('/api-upload/')) throw Error('Invalid receipt');
  return {file_url:url.href, task_id};
}

const parse = createNativeMessageParser(message => {
  const type = String(message?.type || '');
  if (type === 'pdf.mineru.prepareLight') {
    const abort = new AbortController();
    agentJobs.add(abort);
    const timer = setTimeout(() => abort.abort(), 15000);
    prepareMineruSlot(message.args, abort.signal)
      .then(data => { if (!closed) send({success:true, data}); })
      .catch(() => { if (!closed) send({success:false, error:'MINERU_SLOT_FAILED'}); })
      .finally(() => { clearTimeout(timer); agentJobs.delete(abort); });
    return;
  }
  if (['agent.settings.inspect','agent.settings.openLogin','agent.settings.configure','agent.settings.enable','agent.settings.install','agent.settings.login','agent.settings.code'].includes(type)) {settingsCommand(message);return;}
  if (['agent.sdk.models','agent.sdk.turn','agent.sdk.probe'].includes(type)) {
    const abort=new AbortController();agentJobs.add(abort);
    const timeout=setTimeout(()=>abort.abort(),type.endsWith('.turn')?290000:26000);
    Promise.resolve().then(()=>{
      const mcp= configuredClients(), direct= configuredClients('directClients');
      const args = mcp.includes(message.args?.source) ? message.args : {...message.args,directOnly:true};
      return require('./workbench-agents.cjs').run(type.split('.').pop(),args,[...mcp,...direct],abort.signal);
    })
      .then(data=>{if(!closed)send({requestId:message.requestId,success:true,data});},e=>{if(!closed)send({requestId:message.requestId,success:false,error:{code:/^[A-Z_]{3,80}$/.test(e.code)?e.code:'AGENT_CLIENT_UNAVAILABLE',message:/^[A-Z_]{3,80}$/.test(e.code)?e.message:'客户端暂时不可用。'}});})
      .finally(()=>{clearTimeout(timeout);agentJobs.delete(abort);});return;
  }
  if (type.startsWith('presentation.')) {
    const op = type.slice('presentation.'.length);
    if (!['open','image','publish','status','read','cancel','setup','clients','respond'].includes(op)) return;
    const respond = data => { if (!closed) send({type: type+'.result', requestId: message.requestId, ...data}); };
    if(op==='clients'){respond({success:true,data:configuredClients().filter(id=>Object.hasOwn(require('../core/article-presentation.js').agents,id))});return;}
    if (op === 'setup') {
      const agent = Object.hasOwn(require('../core/article-presentation.js').agents,message.args?.agent) ? message.args.agent : 'workbuddy';
      respond({success:true,data:{platform:process.platform,command:process.execPath,args:[path.join(root,'mcp','presentation-client.cjs'),agent]}});
      return;
    }
    require('../mcp/lib/presentation-jobs.cjs').createStore().command(op,message.args || {})
      .then(data => respond({success:true,data})).catch(e => respond({success:false,error:e.code || 'PPT_JOB_FAILED'}));
    return;
  }
  if (type.startsWith('agent.connection.')) {
    const action = type.slice('agent.connection.'.length);
    Promise.resolve().then(() => control({ action, extensionId: origin.hostname, fingerprint:message.fingerprint }, { payloadRoot: root }))
      .then(result => { if (!closed) send({ type: type + '.result', requestId: String(message.requestId || ''), ...result }); })
      .catch(error => { if (!closed) send({ type: 'agent.connection.error', requestId: String(message.requestId || ''),
        error: { code: /^AGENT_|^SERVICE_/u.test(error?.code) ? error.code : 'AGENT_CONNECTION_FAILED' } }); });
    return;
  }
  Promise.resolve(host.handle(message)).catch(() => { if (!closed) send({ type: 'host.error', requestId: String(message.requestId || ''), error: { code: 'BRIDGE_FAILURE' } }); });
});
process.stdin.on('data', parse);
process.stdin.on('end', () => { closed = true; for(const job of agentJobs)job.abort();host.close(); });
process.stdin.on('error', () => { closed = true; for(const job of agentJobs)job.abort();host.close(); });
