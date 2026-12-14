// The paper Q&A owns the turn, model, tab lease and outbound budget.
// Only an explicit preview acceptance can submit a single editor mutation.
(function(root) {
  'use strict';
  const P=root.SciLLM.mechanismPlan;
  const drawing=q=>/(?:画|绘制|绘图|重做|生成|构建|制作|创建|重构|重排|布局|排布|出图|draft|redraw|draw|create|generate|build|make)\s*/iu.test(q)
    && !/(?:不要画|不要重画|不要绘制|先不画|不用画|不必画|只(?:检查|解释|评价|评估|分析)|如何画|怎么画|how to|do not draw)/iu.test(q);
  const cover=c=>'主图 '+c.main.join('/')+' · 补图 '+c.supplement.join('/')+' · '+c.bindings+' 次连线引用';
  const line=s=>s.spine.map((to,i)=>{
    if(!i)return to;
    const kind=s.links.find(e=>e.from===s.spine[i-1]&&e.to===to)?.kind;
    return ({association:' — ',gap:' ⇢（待证）',inhibits:' ⊣ ',direction:' ⇾ ',promotes:' → '}[kind]||' · ')+to;
  }).join('');
  function review(doc,built,signal,writable,variant){
    const {summary:s,graph}=built;
    if(signal.aborted)throw Error('绘制已停止');
    return new Promise(resolve=>{
      const dialog=doc.createElement('dialog');
      dialog.className='workspace-figure-input-dialog mechanism-plan-preview';
      dialog.setAttribute('aria-label','机制图预览');
      Object.assign(dialog.style,{margin:'auto',padding:'14px',width:'calc(100% - 16px)',maxWidth:'960px',
        maxHeight:'calc(100vh - 24px)',overflow:'auto',boxSizing:'border-box',font:'13px/1.6 system-ui',overflowWrap:'anywhere'});
      const add=(tag,text,parent=dialog)=>{const el=doc.createElement(tag);if(text)el.textContent=text;parent.append(el);return el;};
      add('strong','机制图预览');add('p',s.thesis);add('div',cover(s.coverage));
      if(variant){
        const link=add('button',variant.compact?'查看完整草稿':'预览精简版 · 可省去 '+variant.removed.length+' 条联系');
        link.style.cssText='margin-top:6px;padding:4px 8px;border-radius:6px;background:#eee;color:#222';
        link.onclick=e=>{if(e.isTrusted)finish('switch');};
        if(variant.compact){
          const less=add('details');
          add('summary','精简版保留所有已引用的证据块。以下 '+variant.removed.length+' 条联系不会写入。',less);
          for(const r of variant.removed)add('p',[r.from,r.label,r.to,r.refs.join('、')].join(' · '),less);
        }
      }
      const wrap=add('div');Object.assign(wrap.style,{margin:'10px 0',overflow:'auto',maxHeight:'44vh',border:'1px solid #ddd',borderRadius:'6px',background:'#fff'});
      const img=add('img','',wrap);img.alt=line(s);
      const svg=root.MechanismStudio.exportSvg(graph,root.MechanismStudio.routeEdges(graph),{includeAppendix:false});
      img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
      img.style.cssText='display:block;width:100%;max-width:none;cursor:zoom-in';
      img.onclick=()=>{const zoom=img.style.width==='100%';img.style.width=zoom?Math.ceil(img.naturalWidth>400?img.naturalWidth:1100)+'px':'100%';img.style.cursor=zoom?'zoom-out':'zoom-in';};
      add('div',line(s));add('p','待核实 · '+s.limits);
      for(const w of s.warnings)add('p',w);
      if(s.issues?.length)add('strong','有 '+s.issues.length+' 处实验起点或终点需要复核，核对后再采用。');
      if(s.coverage.withoutBlocks.length)add('p','以下图尚无可用块 · '+s.coverage.withoutBlocks.join('、'));
      for(const [ref,why] of Object.entries(s.coverage.unused))add('div',ref+' 未采用 · '+why);
      for(const [i,link] of s.links.entries()){
        const row=add('details'),edge=graph.edges[i];
        add('summary',link.from+' · '+link.label+' · '+link.to+'  ('+link.evidence.length+')',row);
        add('p',edge.claim,row);
        const refs=graph.bindings.filter(b=>b.edgeId===edge.id);
        link.evidence.forEach(([ref,grade],k)=>add('p',ref+' · '+root.MechanismStudio.figureWorkspace.grades[grade].label+' · '+refs[k].note,row));
      }
      const prior=s.prior;
      if(!writable)add('p','本次仅预览。需要写入时请发送「@@@解图 绘制机制图」。');
      else if(prior.nodes)add('p','采用后将替换原图的 '+prior.nodes+' 个节点、'+prior.edges+' 条联系和 '+prior.bindings+' 次关联。原证据块保留。');
      const footer=add('div');footer.style.cssText='display:flex;justify-content:flex-end;gap:8px;position:sticky;bottom:0;background:inherit;padding:10px 0 0';
      function finish(accept){signal.removeEventListener('abort',cancel);dialog.close();dialog.remove();resolve(accept);}
      const cancel=()=>finish(false);
      add('button','导出预览',footer).onclick=e=>{
        if(!e.isTrusted)return;
        const url=URL.createObjectURL(new Blob([JSON.stringify(graph)],{type:'application/json'}));
        const a=doc.createElement('a');
        a.href=url;a.download='BREVESS-机制图预览-含证据.json';a.click();
        setTimeout(()=>URL.revokeObjectURL(url),30000);
      };
      add('button',writable?'保留原图':'关闭',footer).onclick=cancel;
      if(writable){
        const yes=add('button',prior.nodes?'替换并保存':'采用并保存',footer);
        yes.style.cssText='background:#242424;color:white;padding:5px 12px;border-radius:6px';
        yes.onclick=e=>{if(e.isTrusted)finish(true);};
      }
      signal.addEventListener('abort',cancel,{once:true});
      dialog.oncancel=e=>{e.preventDefault();cancel();};
      doc.body.append(dialog);dialog.showModal();
    });
  }
  // Accept unambiguous alternate field spellings in model text only. Do
  // not infer roles, grades, directions, IDs or sources. All values still
  // pass the same strict validator as plans submitted through MCP.
  // The provider writes a walk, not an independent list of IDs to be
  // reconciled with a second list of links. Every hop is explicit, even a gap.
  // This is an API wire format only. MCP and saved drafts use the same plan.
  const walkFormat=[
    '只返回一个 JSON 对象。用短名直接指代节点。同一对象的名称始终逐字相同。格式如下',
    '{"thesis":"一句话结论","start":"单一起点","steps":[{"to":"下一状态","label":"伴随","kind":"association","claim":"实测结果和限定","evidence":[{"ref":"目录原值","role":"observation","grade":"related","note":"实测与价值"}]}],"branches":[{"from":"主线已有节点短名","to":"独立读出","label":"促进","kind":"promotes","claim":"干预和读出","evidence":[{"ref":"另一个原值","role":"gain","grade":"related","note":"结果与意义"}]}],"unused":[],"limits":"局限"}',
    'steps 每项只写 to、label、kind、claim、evidence。start 接到第一个 to，之后每一步从上一个 to 出发，沿有证据的机制写 3–5 步。禁止把已知起点与第一步合并后再重复，避免把代理信号或并行读出插成中介。若到表型缺少中介检验，则让主线止于关键过程，在阶段确切的起点单独接出表型。不要为凑步数连续画缺口。',
    '先确定每条边“实际被比较的变量”和“直接测得的变量”。不要串起平行的测量指标，不把抑制剂、信号和终末表型压在一个节点。节点名只保留确切背景和名词，去掉增减、升降和结论。对照、阴性、替代解释可就近作为辅助证据，但必须说清适用条件。分子机制、表型分开，一块不要到处挂。',
    'branches 每项多写 from。一个分支至少有一端逐字复用主线或已接通分支的节点名，除非确为独立实验。共用上游必须画出分叉。把验证干预、不同终点和阴性结果在图上落位。将每个实验的主语和右端读出念一遍，不合逻辑就拆线或降级。同义词和同一方向同一命题合并。节点约 12 字，线名 2–6 字。',
    'kind 为 association 无箭头，direction 示踪或时序去向，promotes 促进，inhibits 抑制，gap 未证实。仅 gap 可用空 evidence 且谓词含“待证”。role 用 '+JSON.stringify(P.roles)+' 的英文键，一般干预用 intervention。grade 取 related/necessary/sufficient/both。每项证据一个独立对象，一个 ref 只写目录中的一项，禁止拼接编号或扩大范围。每块 note 约 18 字，claim 约 35 字。逐个清点 required，未用项写入 unused 数组，格式 {"ref":"编号","reason":"原因"}。不要生成编号、坐标或额外层。'
  ].join('\n');
  function expandWalk(raw,changes){
    if(!Array.isArray(raw?.steps)||!raw.steps.length||!Array.isArray(raw.branches)||raw.steps.length+raw.branches.length>64)
      throw Error('检查 steps 主线与 branches 分支。');
    const nodes=[],edges=[],ids=new Map();
    const state=label=>{
      if(typeof label!=='string'||!label.trim()||label.length>80)throw Error('节点名应为简短字符串。');
      const key=label.normalize('NFC').trim().replace(/\s+/g,' ');
      if(!ids.has(key)){
        const id='n'+(nodes.length+1);
        ids.set(key,id);nodes.push({id,label:key});
      }
      return ids.get(key);
    };
    const spine=[state(raw.start)];
    for(const [i,row] of [...raw.steps,...raw.branches].entries()){
      const main=i<raw.steps.length;
      if(!row||typeof row!=='object'||Array.isArray(row))throw Error('steps 和 branches 的每项应为一个 JSON 对象。');
      const {to:target,label,kind,claim,evidence}=row;
      const from=main?spine.at(-1):state(row.from),to=state(target);
      if(main&&row.from!==undefined&&row.from!==nodes.find(n=>n.id===from).label)
        throw Error('主线不连贯。steps 的起点必须是上一步的终点。');
      if(from===to)throw Error('主线与分支不能自连 '+target);
      if(!Array.isArray(evidence))throw Error('证据必须用对象数组，未证的 gap 可用 []。');
      edges.push({from,to,label,kind,claim,evidence});
      if(main){
        // Erase a loop only in the *reading order*. Its edges and evidence
        // remain branches, and the next hop still starts at the exact same
        // vertex. Never add a shortcut or reverse a reference to make a path.
        const earlier=spine.indexOf(to);
        if(earlier<0)spine.push(to);
        else {
          spine.length=earlier+1;
          if(!changes.length)changes.push('主线重复经过同一状态。已将回路保留为支线，请确认是否有反馈证据，或混用了不同条件。');
        }
      }
    }
    return {spine,nodes,edges,thesis:raw.thesis,limits:raw.limits,unused:raw.unused};
  }
  // Confront the proposed visible triple with the original observations.
  // Do not give the reviewer an easy path to copy an unsupported explanation.
  function walkReview(plan,rows){
    const names=new Map(plan.nodes.map(n=>[n.id,n.label]));
    const refs=new Map(rows.map(r=>[r.ref,r]));
    const links=plan.edges.map(e=>{
      const measurements=e.evidence.map(b=>{
        const r=refs.get(b.ref);
        return [b.ref,[r.comparison,r.observed,r.conclusion||r.title].filter(Boolean).join(' ').slice(0,380)];
      });
      return {visible:[names.get(e.from),e.kind,e.label,names.get(e.to)],measurements};
    });
    return {path:plan.spine.map(id=>names.get(id)),links,unbound:plan.unused.map(b=>b.ref)};
  }
  const auditPrompt=[
    '你正在做终审。上一版 visible 为待质疑的[起点,图形,线名,终点]，可能方向颠倒。只信对应的原始 measurements 和 evidence，绝不要因草稿已有某条边就认定正确。先读作者摘要重新确定主线顺序，再画最终稿。',
    '每条因果线做反事实检验。把原始对照读成“与对照相比，实际改变的是____，实际测到的是____，数值方向是____”。前两格原样决定该线的起止点。左右端不一致时，必须改画或降级。不能只把更正写入 claim，读者看见的是线名和两个节点。每个 claim 用“实际干预或比较 → 实际读出”开头。若只有背景条件相同，不要让条件充当干预。',
    '阻断 A 后 B 减少，最稳妥的是“阻断 A ⊣ B”，绝不是“A ⊣ B”。若天然 A 才在主线上，另从“阻断 A”接到同一 B。负向端杠的目标用变量名，不写减少、受抑、下降。药物同时影响多个底物，不用某个底物的变化来代替用药。表达、直接结合、功能响应各自核对。用阴性对照约束主证据时必须保持同一对象。',
    '把直接验证和解释链分开。没有操纵中介就不要硬串，用标出“待证”的 gap 或相关。独立系统可以单独成组。拒绝把平行读出作为前后步骤。相关辅助材料注明用途，保留对应准确的主图和补图，优先纠正误挂，不把复用写成重复验证。'
  ].join('\n');
  function parsePlan(raw,changes){
    const parsed=JSON.parse(raw);
    const plan=parsed&&Object.hasOwn(parsed,'steps')?expandWalk(parsed,changes):parsed;
    const fields=(x,keys,aliases)=>{
      if(Array.isArray(x)&&x.length===keys.length)return Object.fromEntries(keys.map((k,i)=>[k,x[i]]));
      if(!x||typeof x!=='object'||Array.isArray(x))return x;
      for(const [from,to] of Object.entries(aliases)){
        if(Object.hasOwn(x,from)&&!Object.hasOwn(x,to)){x[to]=x[from];delete x[from];}
      }
      return Object.fromEntries(keys.filter(k=>Object.hasOwn(x,k)).map(k=>[k,x[k]]));
    };
    if(Array.isArray(plan?.nodes))plan.nodes=plan.nodes.map(n=>
      fields(n,['id','label','note'],{name:'label',description:'note'}));
    if(Array.isArray(plan?.edges))plan.edges=plan.edges.map(e=>{
      const edge=fields(e,['from','to','label','kind','claim','evidence'],
        {source:'from',target:'to',name:'label',type:'kind',description:'claim',evidences:'evidence'});
      if(Array.isArray(edge?.evidence))edge.evidence=edge.evidence.map(r=>
        fields(r,['ref','role','grade','note'],{reason:'note',reference:'ref'}));
      return edge;
    });
    return fields(plan,['thesis','spine','nodes','edges','unused','limits'],{limitations:'limits',mainPath:'spine'});
  }
  function repairSpine(plan,changes) {
    const edges=plan.edges,declared=plan.spine;
    if(!Array.isArray(declared)||!Array.isArray(edges)||edges.length>64||!edges.length)return;
    const adjacent=new Map();
    for(const {from,to} of edges){
      if(!adjacent.has(from))adjacent.set(from,[]);
      adjacent.get(from).push(to);
    }
    if(declared.length>=2 && new Set(declared).size===declared.length &&
      declared.every((id,i)=>i===0||adjacent.get(declared[i-1])?.includes(id)))return;
    // Pick a connected section of the suggested reading order. Do not
    // convert a missing step into either a causal or a hypothetical edge.
    let best=[],quality=-Infinity;
    for(const start of adjacent.keys()){
      const queue=[[start]],seen=new Set([start]);
      for(const path of queue){
        if(path.length>1){
          const hits=path.filter(k=>declared.includes(k));
          const score=hits.length*10+(path[0]===declared[0]?3:0)+(path.at(-1)===declared.at(-1)?2:0)
            +Math.min(path.length,4)-Math.max(0,path.length-5);
          if(score>quality){quality=score;best=path;}
        }
        if(path.length>=6)continue;
        for(const to of adjacent.get(path.at(-1))||[]){
          if(!seen.has(to)){seen.add(to);queue.push([...path,to]);}
        }
      }
    }
    if(best.length>=2){
      plan.spine=best;delete plan.rows;
      changes.push('原主线有断点，已按现有联系选取连续路径。未增补箭头。');
    }
  }
  function prepareCandidate(plan,cat){
    const changes=[];
    const map={activation:'promotes',promotion:'promotes',inhibition:'inhibits',associated:'association',
      correlation:'association',related:'association',directed:'direction',hypothesis:'gap'};
    const tag=s=>s.toUpperCase().replace(/[–—−]/g,'-').replace(/\s+/g,'');
    const exact=new Map();
    for(const {ref} of cat){
      const key=tag(ref);
      exact.set(key,exact.has(key)?null:ref);
    }
    const canonical=item=>{
      if(typeof item?.ref==='string'&&exact.get(tag(item.ref)))item.ref=exact.get(tag(item.ref));
    };
    const nodes=Array.isArray(plan?.nodes)?plan.nodes:[];
    const ids=new Set(nodes.map(n=>n?.id));
    const byRef=new Map(cat.map(r=>[r.ref,r]));
    for(const edge of Array.isArray(plan?.edges)?plan.edges:[]){
      if(!edge||typeof edge!=='object')continue;
      if(!Array.isArray(edge.evidence))edge.evidence=edge.evidence?.ref?[edge.evidence]:[];
      const seen=new Set();
      // Accept a list only if *each* token names an existing catalog row.
      // Never expand ranges, manufacture a role or treat a group as repeated tests.
      edge.evidence=edge.evidence.flatMap(r=>{
        if(typeof r?.ref!=='string'||exact.has(tag(r.ref)))return [r];
        const parts=r.ref.split(/[,，、;；]/u).map(s=>exact.get(tag(s)));
        if(parts.length<2||parts.length>32||!parts.every(Boolean))return [r];
        changes.push('拆分同组引用 '+parts.join('、')+'，按相关展示，请核对实验范围。');
        return parts.map(ref=>({...r,ref,grade:'related'}));
      });
      edge.evidence=edge.evidence.filter(r=>{
        canonical(r);
        if(!byRef.has(r?.ref)||seen.has(r.ref)||typeof r.note!=='string'||!r.note.trim()){
          changes.push('未采用编号不明、重复或缺少说明的引用 '+String(r?.ref||'').slice(0,64));
          return false;
        }
        seen.add(r.ref);
        if(typeof r.role!=='string'||!Object.hasOwn(P.roles,r.role)){
          changes.push(r.ref+' 的检验类型未确认，按边界材料处理');
          r.role='boundary';r.grade='related';
        }
        if(!['both','related','sufficient','necessary'].includes(r.grade)){
          if(r.grade)changes.push(r.ref+' 分级未确认，按相关处理');
          r.grade='related';
        }
        return true;
      });
      if(typeof edge.kind==='string'&&Object.hasOwn(map,edge.kind))edge.kind=map[edge.kind];
      if((!edge.evidence.length&&edge.kind!=='gap')||!['promotes','inhibits','direction','association','gap'].includes(edge.kind)){
        changes.push(edge.from+' → '+edge.to+' 关系类型无法核对，标为待证');
        edge.kind='gap';edge.label='待证';edge.claim='原分类不明确，需结合证据确认关系。';
      }
      if(edge.kind==='gap'&&!/待证|可能|未明|尚未|未证|假说|推测|未知|uncertain|unproven|possible|unknown|\?/iu.test(edge.label||''))edge.label='待证';
      // A self-referential description of a measured property is not proof
      // of feedback. Only split it if there is a real, named readout.
      if(edge.from===edge.to && ids.has(edge.from) && edge.evidence.length){
        const block=byRef.get(edge.evidence[0]?.ref);
        const text=block?.observed||block?.conclusion||block?.title;
        if(!text||nodes.length>=64)continue;
        let serial=nodes.length+1;
        while(ids.has('readout'+serial))serial++;
        const to='readout'+serial;
        const short=text.split(/[。；;，,]/u)[0].trim();
        const prefix=Array.from(short||text).slice(0,22).join('');
        const label=(prefix.length<short.length?prefix+'…':prefix)+' ('+block.ref+')';
        ids.add(to);nodes.push({id:to,label,note:text});
        edge.to=to;edge.kind='association';edge.label='相关读出';
        edge.claim='原方案为自环。此处单列该组实验的读出，反馈关系未证实。';
        changes.push(block.ref+' 自环已拆为观察分支，请核实实验终点。');
        delete plan.rows;
      }
    }
    // Flash can output an empty map or a dictionary of reasons. Only
    // accept actual catalog items with a reason. A bare omission gets
    // another check in reconcile, never an invented link.
    const skipped=Array.isArray(plan.unused)?plan.unused:plan.unused?.ref?[plan.unused]:
      (plan.unused && typeof plan.unused==='object')?Object.entries(plan.unused).map(([ref,reason])=>({ref,reason})):[];
    plan.unused=[];
    const accounted=new Set((Array.isArray(plan.edges)?plan.edges:[]).flatMap(e=>e?.evidence?.map(r=>r.ref)||[]));
    for(const item of skipped){
      canonical(item);
      if(!byRef.has(item?.ref)||accounted.has(item.ref)||typeof item.reason!=='string'||!item.reason.trim()){
        if(!changes.some(s=>s.startsWith('未采用无效')))changes.push('未采用无效或重复的排除说明。已按真实证据目录重新检查遗漏。');
        continue;
      }
      accounted.add(item.ref);
      plan.unused.push({ref:item.ref,reason:item.reason});
    }
    if(Array.isArray(plan?.edges)&&plan.edges.length<=64&&nodes.length<=64){
      // Surface incomplete or dangling branches instead of silently guessing
      // endpoints. Their catalog entries are accounted for by reconcile().
      plan.edges=plan.edges.filter(e=>{
        if(ids.has(e?.from)&&ids.has(e?.to)&&e.from!==e.to)return true;
        changes.push('未采用端点不明确的联系 '+String(e?.label||'').slice(0,40));
        return false;
      });
      const connected=new Set(plan.edges.flatMap(e=>[e.from,e.to]));
      plan.nodes=nodes.filter(n=>{
        if(connected.has(n.id))return true;
        changes.push('孤立节点未画入 '+String(n.label).slice(0,80));delete plan.rows;
        return false;
      });
      repairSpine(plan,changes);
    }
    changes.push(...P.calibrate(plan));
    // Multiple provider edges can collapse to the same *native* relation
    // after conservative downgrading. Never discard a contradictory grade.
    if(Array.isArray(plan.edges)){
      const seen=new Map();
      plan.edges=plan.edges.filter(e=>{
        const key=JSON.stringify([e.from,e.to,e.kind,e.label,e.claim]);
        const earlier=seen.get(key);
        if(!earlier){seen.set(key,e);return true;}
        for(const b of e.evidence){
          const same=earlier.evidence.find(x=>x.ref===b.ref);
          if(!same)earlier.evidence.push(b);
          else if(same.role!==b.role||same.grade!==b.grade||same.note!==b.note)
            throw Error('同一命题与编号 '+b.ref+' 的证据说明不一致。请核对后只写一次。');
        }
        changes.push('合并重复命题 '+e.label+'，保留其证据。');
        return false;
      });
    }
    return changes;
  }
  // Organize a dense paper by readout before compressing it into a story.
  // This intermediate table is advisory only. It never supplies a binding
  // to the editor or bypasses compile() on the final proposal.
  const outlinePrompt=[
    '第一行先写作者的核心作用顺序。把“问题涉及的模型”和“真正的上游因素”分开。先从每个独立终点反推到读出被操控的最后一步，两个平行表型不可首尾相接。尽量沿原文摘要给出的作用顺序。给 path 选一条稳妥的过程链，停止在可支持的关键中介，把其他表型挂在直接实验所支持的上游分叉。',
    '本轮只输出紧凑实验提纲，合并同一读出，控制在 8–18 组。每组目的少于 20 字。无代码和额外解释。输出 JSON {"thesis":"一句话","path":["状态名"],"pairs":[["来源短名","关系短词","实测终点短名",["ref"],"实验价值或边界"]],"limits":"未测中介"}。',
    '先给出包含 4–6 项的机制 path，把分子作用到生物结局的中间环节按顺序写出，区分实测和待证。若有两种细胞或两个结局，先选最有依据的一条，再列出另一条的分叉点。路径中每个相邻状态在 pairs 中各写一行，缺少直接检验的中介标为待证，避免一路从最初处理直接跳到各个终点。',
    '再把每个 required 对照来源、条件、实际终点，补分支。比较是否只支持某一跳的必要性、充分性、复核或边界。表型不同、处理不同、对象不同要分开，不把同样的结局改几个名字反复画。每行的第五列写最易错的界限。不要凭联系存在推断因果。'
  ].join('\n');
  function readOutline(text,rows){
    let value;
    try{value=JSON.parse(text);}catch{return;}
    if(!Array.isArray(value?.pairs))return;
    const refs=new Set(rows.map(r=>r.ref)),used=new Set();
    const pairs=[];
    for(const row of value.pairs.slice(0,64)){
      if(!Array.isArray(row)||!Array.isArray(row[3])||!row.slice(0,3).every(s=>typeof s==='string'&&s.length&&s.length<=80))continue;
      const keys=[...new Set(row[3].filter(k=>refs.has(k)))];
      if(!keys.length)continue;
      keys.forEach(k=>used.add(k));
      pairs.push([...row.slice(0,3),keys,String(row[4]||'').slice(0,200)]);
    }
    if(!pairs.length)return;
    return {pairs,path:Array.isArray(value.path)?value.path.slice(0,12).filter(s=>typeof s==='string'&&s.length<=80):[],
      limits:String(value.limits||'').slice(0,600),unassigned:[...refs].filter(k=>!used.has(k))};
  }
  // A long rewrite can lose a previously checked reference. Reconcile against
  // the actual catalog and request only the missing decisions on the last pass.
  const unresolved='模型未给出可靠对应，请核对该块的实验终点。';
  function reconcile(plan,catalog){
    plan.unused=plan.unused.filter(r=>r.reason!==unresolved);
    const used=new Set(plan.edges.flatMap(e=>e.evidence.map(b=>b.ref)));
    const omitted=new Set((plan.unused||[]).map(b=>b.ref));
    const missing=catalog.filter(r=>!used.has(r.ref)&&!omitted.has(r.ref));
    if(missing.length){
      plan.unused ||= [];
      for(const {ref} of missing)plan.unused.push({ref,reason:unresolved});
    }
    return missing;
  }
  async function generate({input,draft,paperUrl,choice,selection,signal,authorize,onStatus,assertCurrent}){
    const instructions=P.rules+'\n'+walkFormat;
    const invoke=async(systemPrompt,data)=>{
      assertCurrent();
      const userPrompt=JSON.stringify(data);
      if(userPrompt.length>512000)throw Error('图表资料过多，请先整理本篇证据块。');
      await authorize(new TextEncoder().encode(userPrompt+systemPrompt).length+8192);
      assertCurrent();
      let answer='',complete=false;
      for await(const ev of choice.info.transport.streamTurn({...selection,systemPrompt,userPrompt,images:[],
        signal,ephemeral:true,maxOutputTokens:8192,timeoutMs:300000})){
        assertCurrent();
        if(ev.type==='text_delta')answer+=ev.text||'';
        if(ev.type==='error')throw Error(ev.error?.message||ev.error?.code||'模型调用失败');
        if(ev.type==='completed')complete=ev.success!==false&&!['length','max_tokens','error','failed'].includes(ev.finishReason);
        if(answer.length>131072)throw Error('模型回复过长，未保存。');
      }
      if(!answer.trim()||!complete)throw Error('模型未完整输出，原图保留。');
      return answer.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
    };
    if(!drawing(input.question)){
      const text=await invoke(P.rules+'\n只回答用户的问题。返回 JSON 对象 {"answer":"回答"}，不执行写入。',input);
      const answer=JSON.parse(text).answer;
      if(typeof answer!=='string'||!answer.trim())throw Error('未收到有效的机制图说明。');
      return {answer};
    }
    if(!input.evidence.length)throw Error('本篇尚无可绑定证据块，请先在解图中保存证据块。原图已保留。');
    if(/重新绘制|重新画|重画|从头绘制|从头画|redraw|from scratch/iu.test(input.question)){
      const {current,...independent}=input;
      input=independent;
      if(current?.nodes?.some(n=>n.pinned||n.protected))
        input.retainLabels=current.nodes.filter(n=>n.pinned||n.protected).map(n=>n.label);
    }
    // Only block references are valid identifiers. Sending paragraph IDs
    // alongside them caused providers to cite those IDs as evidence blocks.
    if(Array.isArray(input.excerpts))input={...input,excerpts:input.excerpts.map(p=>typeof p==='string'?p:p?.text).filter(Boolean)};
    let feedback,previous,valid,fill;
    const dense=input.evidence.length>=12;
    if(dense){
      onStatus('正在按模型、干预和实际终点分组（1/3）');
      let table;
      try{
        const raw=await invoke(P.rules+'\n'+outlinePrompt,{...input,required:input.evidence.map(r=>r.ref)});
        table=readOutline(raw,input.evidence);
      }catch(error){
        // An outline is optional. Do not swallow cancellations, quota,
        // auth or permission errors and never parse a truncated response.
        if(error?.code!=='OUTPUT_TRUNCATED'&&error?.message!=='OUTPUT_TRUNCATED')throw error;
        assertCurrent();
        onStatus('提纲超过长度限制，改用原始证据起草（2/3）');
      }
      input={...input,excerpts:input.excerpts?.slice(0,3),readouts:table,required:input.evidence.map(r=>r.ref)};
    }
    for(let attempt=dense?1:0;attempt<3;attempt++){
      onStatus(dense&&attempt===1?'正在按实验关系表绘制主线与独立分支（2/3）':attempt?'正在复核证据、修正主线（'+(attempt+1)+'/3）':'正在梳理主图、补图与关键读出');
      let raw;
      try{
        raw=fill?await invoke(P.rules+'\n只为 missing 中每个 ref 选择一条确切对应的联系。仅返回 JSON 对象 {"decisions":[{"ref":"原值","index":0,"role":"observation","grade":"related","note":"实测与意义"}]}。index 为给出的联系序号。无对应时改为 {"ref":"原值","reason":"原因"}。不修改其他关系。',
        {missing:fill,nodes:previous.nodes,links:previous.edges.map(({from,to,claim},index)=>({index,from,to,claim}))})
        :await invoke(instructions,{...input,...(feedback?{previous,feedback,readouts:undefined}:{}),
        output:'以原证据为准。参考 readouts 和 previous，按材料，特别是摘要明确陈述的生物顺序，先从起点连贯画到有证据的终点，再处理分支。主语明确。把天然状态和特定干预分开。逐一反查所有 required 的模型、效应与实际终点。检查阴性对照和独立干预。只返回 start、steps、branches 等构成的完整 JSON。'});
      }catch(error){
        if(error?.code!=='OUTPUT_TRUNCATED'&&error?.message!=='OUTPUT_TRUNCATED')throw error;
        assertCurrent();
        if(valid){
          valid.built.summary.warnings.push('复核输出超长，保留已通过校验的初稿供核对。');
          return valid;
        }
        if(attempt===2)throw error;
        feedback='回复太长。精简 claim 和 note，证据逐块列出，避免重复引用。';
        continue;
      }
      assertCurrent();
      try{
        let plan;
        const changes=[];
        if(fill){
          plan=structuredClone(previous);
          const todo=new Set(fill.map(r=>r.ref));
          const decisions=JSON.parse(raw).decisions;
          if(!Array.isArray(decisions)||decisions.length!==todo.size)throw Error('补充引用不完整');
          plan.unused=plan.unused.filter(r=>!todo.has(r.ref));
          for(const {ref,index,role,grade,note,reason} of decisions){
            if(!todo.delete(ref))throw Error('补充材料不在待核对列表');
            if(reason&&index==null)plan.unused.push({ref,reason});
            else if(Number.isInteger(index)&&plan.edges[index])plan.edges[index].evidence.push({ref,role,grade,note});
            else throw Error('补充证据未指向已有联系');
          }
        }else plan=parsePlan(raw,changes);
        changes.push(...prepareCandidate(plan,input.evidence));
        const missing=reconcile(plan,input.evidence);
        const built=P.compile(draft,plan,{title:input.title,paperUrl});
        built.summary.warnings.unshift(...changes);
        if(missing.length)built.summary.warnings.push('尚未定位 '+missing.map(r=>r.ref).join('、'));
        if(!attempt || (attempt===1 && (missing.length||dense))){
          if(!valid||built.summary.coverage.unique>=valid.built.summary.coverage.unique)valid={plan,built};
          const broken=changes.some(t=>/端点不明确|孤立节点/.test(t));
          if(attempt===1&&plan.unused.length&&!built.summary.issues.length&&!broken&&!dense){
            const pending=new Set(plan.unused.map(b=>b.ref));
            fill=input.evidence.filter(b=>pending.has(b.ref));
          }
          previous={...plan,unused:plan.unused.filter(r=>r.reason!==unresolved)};
          previous=fill?plan:walkReview(previous,input.evidence);
          feedback=auditPrompt+'\n'+built.summary.warnings.join('。');
          continue;
        }
        if(valid&&valid.built.summary.coverage.unique>built.summary.coverage.unique+Math.max(1,Math.floor(input.evidence.length*0.08))&&
          built.summary.issues.length>=valid.built.summary.issues.length){
          valid.built.summary.warnings.push('复核稿有多项遗漏且未减少方向疑点，保留初稿供核对。');
          return valid;
        }
        if(valid&&built.summary.offPath.length>valid.built.summary.offPath.length+1&&
          built.summary.issues.length>=valid.built.summary.issues.length&&built.summary.coverage.unique<=valid.built.summary.coverage.unique){
          valid.built.summary.warnings.push('复核稿有更多节点脱离主线，保留较连贯的初稿供核对。');
          return valid;
        }
        if(valid&&valid.plan.spine.length>=4&&plan.spine.length<=2&&built.summary.issues.length>=valid.built.summary.issues.length&&
          built.summary.coverage.unique<=valid.built.summary.coverage.unique){
          valid.built.summary.warnings.push('复核稿丢失了主线中介，保留较完整的初稿供核对。');
          return valid;
        }
        if(valid&&built.summary.issues.length>valid.built.summary.issues.length){
          valid.built.summary.warnings.push('复核稿引入了更多终点疑点。保留先前的预览，请人工核对。');
          return valid;
        }
        if(valid&&valid.built.summary.issues.length===built.summary.issues.length&&valid.built.summary.coverage.unique>built.summary.coverage.unique&&
          (missing.length||built.summary.warnings.some(s=>s.includes('未采用无效')))){
          valid.built.summary.warnings.push('复核稿存在新增遗漏，展示先前已验证的版本。');
          return valid;
        }
        if(fill&&valid)built.summary.warnings.unshift(...valid.built.summary.warnings.filter(s=>!s.startsWith('尚未定位 ')));
        return {built,plan};
      }catch(error){
        if(attempt===2&&valid){
          valid.built.summary.warnings.push('复核版预检失败，展示初稿。采用前请逐线核实。');
          return valid;
        }
        if(attempt===2)throw Error('机制图预检未通过，原图保留。'+error.message);
        try{previous=JSON.parse(raw);}catch{previous=undefined;}
        feedback=(error instanceof SyntaxError?'请修正 JSON 语法并压缩文字。':error.message)+' 核对每一条关系和全部材料，再返回完整 JSON。';
      }
    }
  }
  async function run({question,prepared,choice,selection,signal,authorize,onStatus,writable,owner,message}){
    const access=edit=>message('checkConnectedReadingAccess',{module:'figures',edit});
    await access(false);owner();
    const context=captureFigureWorkspaceEditContext(),draft=mechanismWorkspaceDraft();
    if(!draft)throw Error('请先打开当前文献的解图模块。');
    const target=JSON.stringify(SciLLM.documentAgentTarget(context)),cat=P.catalog(draft);
    const assertCurrent=()=>{
      owner();
      if(signal.aborted||target!==JSON.stringify(SciLLM.documentAgentTarget(captureFigureWorkspaceEditContext()))||
        mechanismWorkspaceDraft()?.revision!==draft.revision)throw Error('论文或图表已切换，请重新生成。');
    };
    const view=SciLLM.createMechanismCanvasView(draft);
    const studio=draft.mechanismChain?.drawing?.studio;
    const preserve=new Set([...(studio?.nodeMaterials||[]).map(r=>r.nodeId),...(studio?.nodes||[]).filter(n=>n.locked).map(n=>n.id)]);
    const input={question,title:prepared.materials.title,excerpts:prepared.materials.paragraphs,
      evidence:cat.rows,figuresWithoutBlocks:cat.withoutBlocks,
      current:{nodes:view.nodes.map(n=>({id:n.id,label:n.label,pinned:n.pinned,protected:preserve.has(n.id)})),links:view.edges.map(e=>({
        from:e.from,to:e.to,label:e.label,claim:e.context?.summary,refs:e.evidence.map(r=>r.panelLabel)}))}};
    const result=await generate({input,draft,paperUrl:context.workspaceCanonicalUrl,choice,selection,signal,authorize,onStatus,assertCurrent});
    assertCurrent();
    if(result.answer)return result.answer;
    let {built}=result;
    const shorter=P.compactVariant(result.plan);
    let variant=shorter&&{compact:false,removed:shorter.removed},compact,accepted;
    onStatus('预览已就绪，请核对主线与证据');
    do{
      accepted=await review(root.document,built,signal,writable,variant);
      assertCurrent();
      if(accepted==='switch'&&variant){
        if(!compact){
          try{
            compact=P.compile(draft,shorter.plan,{title:input.title,paperUrl:context.workspaceCanonicalUrl});
            compact.summary.warnings.unshift('精简预览已省去 '+shorter.removed.length+' 条重复使用证据的联系。原材料和未采用清单保持不变。');
            for(const warning of result.built.summary.warnings){
              if(!warning.startsWith('请复核')&&!warning.startsWith('排布后')&&!compact.summary.warnings.includes(warning))
                compact.summary.warnings.push(warning);
            }
          }catch(error){
            built.summary.warnings.push('无法精简，已保留完整草稿。'+error.message);
            variant=null;
            continue;
          }
        }
        variant.compact=!variant.compact;
        built=variant.compact?compact:result.built;
      }
    }while(accepted==='switch');
    const s=built.summary;
    const report=[s.thesis,line(s),cover(s.coverage),'证据边界 · '+s.limits,...s.warnings,
      ...Object.entries(s.coverage.unused).map(([ref,why])=>ref+' 未纳入 · '+why),
      ...(cat.withoutBlocks.length?['暂无证据块 · '+cat.withoutBlocks.join('、')]:[])].join('\n\n');
    if(!accepted)return '已生成预览，未写入画布。\n\n'+report;
    await access(true);
    const guard=()=>{assertCurrent();if(P.catalog(mechanismWorkspaceDraft()).identity!==cat.identity)
      throw Error('材料已变更，请重新核对。');};
    guard();onStatus('正在保存并核对画布');
    const receipt=await mechanismActionCoordinator.run({type:'apply_mechanism_canvas_command',
      expectedRevision:draft.revision,command:built.command},context,{assertCurrent:guard});
    owner();
    if(!receipt?.success||receipt.stale||receipt.draft?.revision!==draft.revision+1||
       !P.verify(built.graph,receipt.draft)||!P.verify(built.graph,mechanismWorkspaceDraft()))
      throw Error('未能核实画布保存结果，请先回读当前图表。');
    return '已保存并核对画布。\n\n'+report;
  }
  root.SciLLM.runMechanismPlanChat=run;
  root.SciLLM.generateMechanismPlan=generate;
  root.SciLLM.reviewMechanismPlan=review;
})(globalThis);
