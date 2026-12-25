'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {execFile} = require('node:child_process');
const {pathToFileURL} = require('node:url');

function locate() {
  // Both the official terminal distribution and the desktop app ship this
  // Node entry. Avoid unrelated "zcode" executables or parsing shell scripts.
  const home = os.homedir(), dist = process.env.ZCODE_DIST_HOME || path.join(home,'.zcode','runtime');
  const roots = process.platform === 'darwin'
    ? ['/Applications',path.join(home,'Applications')].map(dir=>path.join(dir,'ZCode.app','Contents','Resources'))
    : process.platform === 'win32'
      ? [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA,'Programs'),process.env.ProgramFiles]
          .filter(Boolean).map(dir=>path.join(dir,'ZCode','resources'))
      : ['/opt/ZCode/resources','/opt/zcode/resources'];
  const entries = [path.join(dist,'current','agent','zcode.cjs'), ...roots.map(dir=>path.join(dir,'glm','zcode.cjs'))];
  for (const dir of (process.env.PATH||'').split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    try {
      const target=fs.realpathSync(path.join(dir,'zcode'));
      if (path.basename(target)==='zcode.cjs') entries.push(target);
      if (path.basename(target)==='zcode.mjs') entries.push(path.resolve(target,'../../agent/zcode.cjs'));
    } catch {}
  }
  for (const file of entries) {
    if (!path.isAbsolute(file) || file===__filename || !fs.statSync(file,{throwIfNoEntry:false})?.isFile()) continue;
    const config = path.resolve(file,'../../config/provider/zcode-builtin.json');
    const env=fs.existsSync(config)?{ZCODE_BUILTIN_PROVIDER_CONFIG_FILE:config}:{};
    return {cmd:process.execPath,args:[file],env};
  }
  return null;
}

// The CLI accepts --prompt only as a value. Receive it on stdin in a private
// child, then populate the JS argv inside that child, never the OS command line.
async function prompt() {
  const file=process.argv[2];
  if (!path.isAbsolute(file) || path.basename(file)!=='zcode.cjs' || file===__filename) throw Error('Invalid ZCode entry');
  const blocked=['Agent','AskUserQuestion','Bash','Edit','EnterPlanMode','ExitPlanMode','Read','SendMessage','Skill',
    'Task','TaskOutput','TaskStop','TodoRead','TodoWrite','WebFetch','WebSearch','Write','Glob','Grep','ListSessions',
    'ReadSession','CreateSession','ForkSession','SendToSession','WaitSessions','InterruptSession','RenameSession',
    'ListModels','mcp__node_repl__js'];
  for(const plugin of ['documents','pdf','presentations','spreadsheets']){
    for(const tool of ['get_view','open_document','read_document','search_document','show_in_viewer']){
      blocked.push('mcp__plugin_'+plugin+'_'+plugin+'__'+tool);
    }
  }
  let text='';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) text+=chunk;
  process.argv=[process.execPath,file,'--prompt',text,'--mode','plan',
    '--workflow-mode','disabled','--disallowed-tools',blocked.join(','),'--json','--no-color'];
  await import(pathToFileURL(file).href);
}

const fail=(code,message)=>Object.assign(new Error(message),{code});
async function run(command,id,op,args,signal) {
  if(signal.aborted)throw fail('CANCELLED','已取消');
  if(op==='models')return {model:'auto',models:[{id:'auto',name:'ZCode 默认模型',reasoningEfforts:[]}],label:'ZCode'};
  if(args.model!=='auto'||args.reasoningEffort && args.reasoningEffort!=='auto')throw fail('MODEL_UNAVAILABLE','请在 ZCode 中选择默认模型。');
  const cwd=await fs.promises.mkdtemp(path.join(os.tmpdir(),'brevess-zcode-'));
  try {
    const env={...process.env,...command.env,ZCODE_STORAGE_DIR:cwd,ZCODE_SESSION_DB_PATH:path.join(cwd,'session.db'),ZCODE_LOG_DIR:path.join(cwd,'log')};
    await fs.promises.mkdir(path.join(cwd,'.zcode'));
    await fs.promises.writeFile(path.join(cwd,'.zcode','config.json'),JSON.stringify({
      features:{mcp:false,subagent:false,memory:false,skill:false},plugins:{enabled:false},skills:{enabled:false},hooks:{enabled:false}
    }),{mode:0o600});
    return await new Promise((resolve,reject)=>{
      const child=execFile(command.cmd,[__filename,command.args[0]],{
        cwd,env,windowsHide:true,shell:false,timeout:285000,killSignal:'SIGKILL',maxBuffer:2*1024*1024
      },(err,stdout,stderr)=>{
        signal.removeEventListener('abort',abort);
        if(signal.aborted)return reject(fail('CANCELLED','已取消'));
        if(err?.killed)return reject(fail('REQUEST_TIMEOUT','ZCode 回复超时。'));
        if(err && /select a model before|model not set|not (?:signed|logged) in|please (?:log|sign) in|run .?zcode login|请先登录|未选择模型/i.test(stderr))
          return reject(fail('AGENT_CLIENT_LOGIN_REQUIRED','请登录 ZCode 并选好默认模型。'));
        let data;
        if(!err)try{data=JSON.parse(stdout);}catch{}
        const answer=data?.response;
        if(data?.error||typeof answer!=='string'||!answer.trim()||answer.length>262144)
          return reject(fail('AGENT_CLIENT_TURN_FAILED','ZCode 没有返回有效回答。请检查默认模型和账号权限。'));
        resolve(answer.trim());
      });
      const abort=()=>child.kill('SIGKILL');
      signal.addEventListener('abort',abort,{once:true});
      child.stdin.on('error',()=>{});
      if(signal.aborted)abort();
      else child.stdin.end('Please answer in text without using tools.\n'+args.systemPrompt+'\n\n'+args.userPrompt);
    });
  }finally{await fs.promises.rm(cwd,{recursive:true,force:true}).catch(()=>{});}
}
if(require.main===module)void prompt().catch(()=>{process.exitCode=1;});
module.exports={locate,run};
