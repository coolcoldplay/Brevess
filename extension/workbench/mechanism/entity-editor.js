// One local directory shared by both mechanism editors. The graph owns its
// instance identity and layout. Navigation never modifies either one.
(function (root) {
  'use strict';
  const S = root.MechanismStudio, K=()=>root.BrevessKnowledge;
  const E = v => S.esc(String(v??''));
  const empty = {entities:[],attributes:[],revision:0};
  let catalog=empty, unavailable='', folded=new Set();
  const identity = item => item.entityId ? {
    entityId:item.entityId,entityName:item.name,entityType:item.type
  } : {};
  const labels={state:'状态',location:'位置',population:'人群或亚群',species:'物种',model:'模型',
    compartment:'区室',time:'时间窗',dose:'剂量',endpoint:'测量终点',intervention:'处理',control:'对照',
    denominator:'分母',unit:'单位'};
  const changes={unknown:'未知',increase:'增加',decrease:'降低',noDifference:'无显著差异',apply:'施加',remove:'去除',present:'存在'};
  const qualifierKeys=['state','location','population','species','model','compartment','time'];
  const typeNames={entity:'生物学实体',intervention:'干预方法'};
  const typeLabel = n => typeNames[n.entityType] || '待整理';
  const fields=(prefix,keys,values)=>keys.map(k=>input(prefix+k,labels[k],values?.[k])).join('');
  const input=(key,title,value,extra='')=>'<label class="field"><span>'+E(title)+'</span><input name="'+key+
    '" maxlength="240" value="'+E(value)+'" '+extra+'></label>';
  const list=(form,key)=>[...form.elements[key].selectedOptions].map(x=>x.value);
  const options=(values,current)=>Object.entries(values).map(([v,label])=>
    '<option value="'+E(v)+'" '+(current===v?'selected':'')+'>'+E(label)+'</option>').join('');
  const read=(form,key)=>form.elements[key]?.value.trim()||'';
  const readFields=(form,prefix,keys)=>Object.fromEntries(keys.map(k=>[k,read(form,prefix+k)]).filter(([,v])=>v));
  const terms=v=>v.normalize('NFKC').toLowerCase().replace(/\s+/gu,'');
  const matches=(query,rows=catalog.entities)=>{
    const text=terms(query);
    return rows.filter(x=>[x.name,x.entityId||x.attributeId,...x.aliases].some(v=>terms(v).includes(text)));
  };
  async function fetchCatalog() {
    try {
      const current=await K().catalog();
      if(current.revision>=catalog.revision)catalog=current;
      unavailable='';
    } catch { unavailable='目录暂不可用。可继续编辑本图。'; }
  }
  // An intentional directory pick is required even if spelling is unique.
  // A local rename only changes label, never entityId.
  function suggest(editor,finish){
    let picked=null;
    const menu=document.createElement('div');
    menu.className='entity-suggestions';menu.hidden=true;
    editor.after(menu);
    function draw(){
      if(!editor.isConnected)return;
      const found=editor.value.trim()?matches(editor.value).slice(0,6):[];
      menu.replaceChildren();
      menu.hidden=!found.length;
      for(const row of found) {
        const button=document.createElement('button');
        button.type='button';
        button.title=[row.definition,row.entityId].filter(Boolean).join(' · ');
        button.textContent=row.name+' · '+(row.definition||row.entityId);
        button.onpointerdown=e=>{
          e.preventDefault();
          picked=row;editor.value=row.name;
          finish();
        };
        menu.append(button);
      }
      const top=editor.offsetTop+editor.offsetHeight+4;
      menu.style.left=Math.max(2,Math.min(editor.offsetLeft,editor.parentElement.clientWidth-menu.offsetWidth-4))+'px';
      menu.style.top=(top+menu.offsetHeight>editor.parentElement.clientHeight && editor.offsetTop>menu.offsetHeight
        ?editor.offsetTop-menu.offsetHeight-4:top)+'px';
    }
    editor.addEventListener('input',draw);
    void fetchCatalog().then(draw);
    return {remove:()=>menu.remove(),get:()=>picked};
  }
  // Compute an ephemeral navigation overlay. Reachability is by stable IDs,
  // never by matching display labels. Unknown/duplicate parents stay visible.
  function hierarchy(state,library=catalog,closed=folded) {
    const byId=new Map(state.nodes.map(n=>[n.id,n]));
    const childIds=new Map();
    for(const entity of library.entities)for(const p of entity.parents)if(p.kind==='isA'){
      if(!childIds.has(p.parentId))childIds.set(p.parentId,[]);
      childIds.get(p.parentId).push(entity.entityId);
    }
    const children=new Map(),hidden=new Map();
    for(const n of state.nodes){
      if(!n.entityId||!childIds.has(n.entityId))continue;
      const ids=new Set(childIds.get(n.entityId));
      for(const id of ids)for(const child of childIds.get(id)||[])ids.add(child);
      const descendants=state.nodes.filter(x=>x.id!==n.id&&ids.has(x.entityId));
      if(descendants.length)children.set(n.id,descendants);
    }
    const parents=[...children.keys()].filter(id=>closed.has(id)).sort((a,b)=>children.get(b).length-children.get(a).length);
    for(const id of parents)if(!hidden.has(id))for(const child of children.get(id))if(!hidden.has(child.id))hidden.set(child.id,id);
    const links=[];
    for(const edge of state.edges)if(hidden.has(edge.from)||hidden.has(edge.to)){
      const a=hidden.get(edge.from)||edge.from,b=hidden.get(edge.to)||edge.to;
      if(a!==b&&byId.has(a)&&byId.has(b))links.push({a:byId.get(a),b:byId.get(b),edge});
    }
    return {children,hidden,links};
  }
  function toggle(id) {
    if(!id)folded.clear();
    else if(folded.has(id))folded.delete(id);
    else folded.add(id);
  }
  function summary(state,item) {
    if(item.from) {
      const q=item.knowledgeClaim;
      return q ? '<p class="entity-summary">'+E([q.from.attribute,changes[q.from.change], '→', q.to.attribute,
        changes[q.to.change],q.baseline,...Object.values(q.conditions||{})].filter(Boolean).join(' '))+'</p>' : '';
    }
    const descendants=hierarchy(state).children.get(item.id);
    const found=catalog.entities.find(entry=>entry.entityId===item.entityId);
    const detail=[found?.name||item.entityName||item.entityId||'仅本图',found?typeNames[found.type]:typeLabel(item),...Object.values(item.qualifiers||{})];
    return '<div class="entity-summary">'+E(detail.join(' · '))+
      '<div>'+S.button('match-entity','匹配实体与限定','','quiet-edit')+
      (descendants?S.button('entity-fold',(folded.has(item.id)?'展开':'折叠')+'子类 · '+descendants.length,'','quiet-edit'):'')+
      S.button('entity-loop','内部属性关系','','quiet-edit')+'</div></div>';
  }
  function instanceForm(n){
    return '<details class="instance-fields" '+(!n?.entityId?'open':'')+'><summary>实体与限定 · '+E(n?.entityName||'仅本图')+'</summary>'+
      '<label class="field"><span>查找实体或别名</span><input data-lookup placeholder="输入名称、同义词或 ID"></label>'+
      '<div data-results></div><div class="entity-actions"><button type="button" data-new-term>＋ 新建实体</button>'+
      '<button type="button" data-child>＋ 新建子类</button><button type="button" data-definition>编辑全局定义</button>'+
      '<button type="button" data-detach>取消匹配</button><button type="button" data-attribute>属性词表</button></div>'+
      '<div data-identity role="status"></div><div data-maintain></div>'+
      (n?.entityId?'<details data-remap><summary>合并或拆分 · 引用预览</summary>'+
        '<p>从上方选另一实体即可合并映射，新建实体可拆分。勾选需一并更正的本图实例。保存后可撤销，原文、其他图和全局术语保留。</p>'+
        '<div data-affected></div><div data-local-count></div>'+
        '<button type="button" data-preview-sources>查找本机原文引用</button><div data-references></div>'+
        '<button type="button" data-proposal>导出所选映射建议与术语备份</button></details>':'')+
      '<details><summary>限定本图实例</summary><div class="field-pair">'+fields('scope_',qualifierKeys,n?.qualifiers)+'</div></details>'+
      '<details><summary>目录备份与恢复</summary><div class="entity-actions"><button data-download type="button">导出目录</button>'+
      '<button data-history type="button">恢复历史版本</button></div><div data-versions></div></details></details>';
  }
  function bindInstance(form,n,{graph,guard,download}) {
    const el=key=>form.querySelector('[data-'+key+']');
    const lookup=el('lookup'), results=el('results'), info=el('identity'), maintain=el('maintain');
    let selected=n?.entityId||'', library=catalog;
    const current=()=>library.entities.find(e=>e.entityId===selected);
    const run=fn=>async()=>{
      try{await fn();}catch(e){info.textContent=e.message;}
    };
    function describe(){
      const entry=current();
      const names=(entry?.parents||[]).map(p=>(p.kind==='isA'?'分类':'组成')+' · '+
        (library.entities.find(x=>x.entityId===p.parentId)?.name||p.parentId));
      const related=n?graph.edges.filter(e=>[e.from,e.to].includes(n.id)):[];
      info.textContent=unavailable||(entry?[entry.name,typeNames[entry.type],entry.entityId,entry.definition,...names].filter(Boolean).join(' · ')
        :selected?'旧实体在当前目录不可用 · '+selected:'未匹配，仅保留在本图。');
      if(selected!==(n?.entityId||'')&&n)
        info.textContent+=' 将调整这个实例。需复核 '+related.length+' 条关系。';
      el('child').disabled=el('definition').disabled=!entry;
      el('detach').disabled=!selected;
    }
    if(n?.entityId){
      const ids=()=>new Set([...form.querySelectorAll('[data-instance]:checked')].map(b=>b.value));
      const refresh=()=>{
        const chosen=ids();
        const edges=new Set(graph.edges.filter(e=>chosen.has(e.from)||chosen.has(e.to)).map(e=>e.id));
        const count=graph.bindings.filter(b=>edges.has(b.edgeId)).length+
          (graph.nodeMaterials||[]).filter(m=>chosen.has(m.nodeId)).length;
        el('local-count').textContent='所选 '+chosen.size+' 个实例，共 '+edges.size+' 条连线、'+count+' 处挂接。更正后需重新核查。';
      };
      const affected=graph.nodes.filter(item=>item.entityId===n.entityId);
      el('affected').innerHTML=affected.map(item=>{
        const text=[item.label,...Object.values(item.qualifiers||{}),'位置 '+Math.round(item.x)+', '+Math.round(item.y)];
        const related=graph.edges.filter(e=>[e.from,e.to].includes(item.id)).map(e=>S.edgeLabel(e));
        return '<label style="display:block"><input type="checkbox" style="width:auto" data-instance value="'+E(item.id)+'" '+
          (item.id===n.id?'checked disabled':'')+'> '+E(text.join(' · '))+
          (related.length?'<small> ｜ '+E(related.join('、'))+'</small>':'')+'</label>';
      }).join('');
      el('affected').onchange=refresh;
      refresh();
      let references=[];
      el('preview-sources').onclick=run(async()=>{
        const box=el('references');
        box.textContent='正在读取本机已保存解图…';
        const {rows,errors}=await K().search({entityId:n.entityId,includeChildren:false});
        if(!form.isConnected)return;
        references=rows.map(({paperId,workspaceId,generation,revision,resourceId,blockId,claim,fingerprint})=>
          ({paperId,workspaceId,generation,revision,resourceId,blockId,claimId:claim?.claimId,fingerprint}));
        box.innerHTML='<p>'+E(errors.length?errors.join(' · '):'共 '+rows.length+' 条原文引用，仅导出建议，修改请回到对应证据块。')+'</p>'+
          rows.map((r,i)=>'<label style="display:block"><input type="checkbox" style="width:auto" data-source-row value="'+i+'"> '+
            E([r.title,r.figure,r.blockId,r.claim?.from?.attribute,r.claim?.to?.attribute].filter(Boolean).join(' · '))+'</label>').join('');
      });
      el('proposal').onclick=run(()=>{
        if(!current()||selected===n.entityId)throw Error('请先选定另一个实体或新建实体。');
        const proposal={kind:'mapping-proposal',version:1,revision:library.revision,
          source:library.entities.find(x=>x.entityId===n.entityId)||{entityId:n.entityId},
          target:current(),instances:affected.filter(x=>ids().has(x.id)).map(({id,label,entityId,qualifiers})=>({id,label,entityId,qualifiers})),
          references:[...form.querySelectorAll('[data-source-row]:checked')].map(b=>references[Number(b.value)])};
        download('BREVESS-映射建议-r'+library.revision+'.json',JSON.stringify(proposal,null,2),'application/json');
      });
      form.remapIds=()=>selected && selected!==n.entityId ? ids():new Set([n.id]);
    }
    function pick(entry){
      selected=entry?.entityId||'';
      if(entry&&!n&&!read(form,'label'))form.elements.label.value=entry.name;
      lookup.value='';results.replaceChildren();maintain.replaceChildren();describe();
      if(n?.entityId&&selected&&selected!==n.entityId)el('remap').open=true;
    }
    function search() {
      results.replaceChildren();
      if(!lookup.value.trim())return;
      for(const entry of matches(lookup.value,library.entities).slice(0,40)){
        const button=document.createElement('button');button.type='button';
        button.textContent=entry.name+' · '+entry.entityId;
        button.title=[entry.definition,...entry.aliases].filter(Boolean).join(' · ');
        button.onclick=()=>pick(entry);results.append(button);
      }
      if(!results.childElementCount)results.textContent='暂无匹配。可新建或保留本文原名。';
    }
    function edit(entry,kind='entity',parent=''){
      const attribute=kind==='attribute';
      const parents=(type,title)=>'<label class="field"><span>'+title+' · 按住 ⌘ / Ctrl 多选</span><select name="'+type+'" multiple size="4">'+
        library.entities.filter(x=>x.entityId!==entry?.entityId).map(x=>
          '<option value="'+E(x.entityId)+'" '+(entry?.parents.some(p=>p.kind===type&&p.parentId===x.entityId)||
          (type==='isA'&&parent===x.entityId)?'selected':'')+'>'+E(x.name)+' · '+E(x.entityId)+'</option>').join('')+'</select></label>';
      const label=attribute?'属性':'实体';
      maintain.innerHTML='<strong>'+(entry?'编辑':'新建')+label+'</strong>'+
        (attribute?'<label class="field"><span>选择已有属性</span><select name="termAttribute"><option value="">新建</option>'+
        options(Object.fromEntries(library.attributes.map(x=>[x.attributeId,x.name])),entry?.attributeId)+'</select></label>':'')+
        input('termName','首选名称',entry?.name??(attribute?'':lookup.value||(!parent?read(form,'label'):'')))+
        input('termAliases','别名，用逗号分隔',(entry?.aliases||[]).join('，'))+input('termDefinition','定义与出处',entry?.definition)+
        (attribute?'':'<label class="field"><span>节点类型</span><select name="termType">'+options(typeNames,entry?.type)+'</select></label>'+
        '<div class="field-pair">'+parents('isA','属于哪类')+parents('partOf','组成什么')+'</div>')+
        '<p class="meta">保存立即更新本机词表。已有图中名称和限定保持不变。</p>'+
        '<div class="entity-actions"><button type="button" data-cancel-term>收起</button><button type="button" data-save-term>保存到本机目录</button></div>';
      if(attribute)form.elements.termAttribute.onchange=e=>edit(library.attributes.find(a=>a.attributeId===e.target.value),'attribute');
      el('cancel-term').onclick=()=>maintain.replaceChildren();
      el('save-term').onclick=run(async()=>{
        const name=read(form,'termName');
        if(!name)throw Error('请填写首选名称。');
        const next=structuredClone(library);
        const collection=attribute?next.attributes:next.entities, id=attribute?'attributeId':'entityId';
        const value=entry?collection.find(x=>x[id]===entry[id]):{[id]:'local:'+crypto.randomUUID()};
        const aliases=new Set(read(form,'termAliases').split(/[,，、]/u).map(x=>x.trim()).filter(Boolean));
        if(entry&&entry.name!==name)aliases.add(entry.name);
        aliases.delete(name);
        Object.assign(value,{name,aliases:[...aliases],definition:read(form,'termDefinition')});
        if(!attribute)Object.assign(value,{type:read(form,'termType'),parents:['isA','partOf'].flatMap(kind=>list(form,kind).map(parentId=>({parentId,kind})))});
        if(!entry)collection.push(value);
        const affected=graph.nodes.filter(x=>x.entityId===value.entityId).length;
        if(entry&&!confirm('修改全局'+label+'「'+entry.name+'」？'+(attribute?'':'本图有 '+affected+' 个实例。')+'将保留旧版本。'))return;
        guard();
        library=catalog=await K().updateCatalog(next,library.revision);
        if(!form.isConnected)return;
        if(!attribute)pick(value);
        else {maintain.replaceChildren();info.textContent='已保存属性「'+name+'」。';}
      });
    }
    el('download').onclick=()=>download('BREVESS-目录-r'+library.revision+'.json',JSON.stringify(library,null,2),'application/json');
    el('history').onclick=run(async()=>{
      const rows=await K().history();
      el('versions').replaceChildren();
      for(const old of rows){
        const b=document.createElement('button');b.type='button';
        b.textContent='恢复 r'+old.revision+' · '+old.entities.length+' 个实体，'+old.attributes.length+' 个属性';
        b.onclick=run(async()=>{
          if(!confirm('将全局目录恢复至 r'+old.revision+'？新版实体可能在旧目录中缺失。本图和文献不变。'))return;
          guard();
          catalog=library=await K().updateCatalog(old,library.revision);
          el('versions').replaceChildren();describe();search();
        });el('versions').append(b);
      }
      if(!rows.length)el('versions').textContent='尚无历史版本。';
    });
    lookup.oninput=search;
    form.elements.label.addEventListener('input',()=>{
      if(!n&&!selected){lookup.value=read(form,'label');search();}
    });
    el('new-term').onclick=()=>edit();
    el('child').onclick=()=>edit(null,'entity',selected);
    el('definition').onclick=()=>edit(current());
    el('attribute').onclick=()=>edit(null,'attribute');
    el('detach').onclick=()=>pick(null);
    form.readInstance=()=>{
      if(maintain.childElementCount)throw Error('请先保存或收起全局目录编辑。');
      const entry=current();
      if(selected&&!entry&&selected!==n?.entityId)throw Error('请重新选择实体。');
      const qualifiers={...n?.qualifiers,...readFields(form,'scope_',qualifierKeys)};
      for(const key of qualifierKeys)if(!read(form,'scope_'+key))delete qualifiers[key];
      return {...(entry?identity(entry):selected?{entityId:selected,entityName:n.entityName,entityType:n.entityType}:{}),
        ...(Object.keys(qualifiers).length?{qualifiers}:{})};
    };
    describe();
    void fetchCatalog().then(()=>{library=catalog;describe();search();});
  }
  function edgeForm(edge) {
    const q=edge?.knowledgeClaim;
    const endpoint=(key,title)=>'<div>'+input('attr_'+key,title+'属性',q?.[key]?.attribute,'list="known-attributes"')+
      '<select aria-label="'+title+'变化" name="effect_'+key+'">'+options(changes,q?.[key]?.change)+'</select></div>';
    return '<section class="instance-fields"><button type="button" id="question-toggle" aria-controls="question-fields" aria-expanded="'+!!q+'">属性、比较与条件</button><div id="question-fields" '+(q?'':'hidden')+'><div class="field-pair">'+
      endpoint('from','起始')+endpoint('to','目标')+'</div><datalist id="known-attributes">'+
      catalog.attributes.map(a=>'<option value="'+E(a.name)+'">'+E(a.aliases.join(' · '))+'</option>').join('')+'</datalist>'+
      '<label class="field"><span>联系</span><select name="relationKind">'+options({unknown:'未知',association:'相关',intervention:'干预',causal:'因果',hypothesis:'待证'},q?.relation)+'</select></label>'+
      input('basis','比较基线',q?.baseline)+'<div class="field-pair">'+fields('condition_',Object.keys(labels).slice(3),q?.conditions)+'</div></div></section>';
  }
  function readQuestion(form,graph,old){
    const from=read(form,'from'), to=read(form,'to');
    const endpoint=key=>{
      const n=graph.nodes.find(x=>x.id===read(form,key));
      return {entityId:n.entityId||'',name:n.entityName||n.label,qualifiers:n.qualifiers||{},
        attribute:read(form,'attr_'+key),change:read(form,'effect_'+key)};
    };
    const a=endpoint('from'),b=endpoint('to'),relation=read(form,'relationKind');
    if(!a.attribute&&!b.attribute&&!old)return null;
    if(!a.attribute||!b.attribute)throw Error('请填写两端属性。');
    if(from===to&&a.attribute===b.attribute)throw Error('同一实例的两个属性需要不同。');
    const raw={...old,from:a,to:b,relation,baseline:read(form,'basis'),conditions:{...old?.conditions}};
    for(const key of Object.keys(labels).slice(3)){
      const value=read(form,'condition_'+key);
      if(value)raw.conditions[key]=value;
      else delete raw.conditions[key];
    }
    const claim=root.BrevessKnowledgeProjection?.normalizeClaim(raw,true);
    if(!claim)throw Error('当前无法记录结构化关系，请刷新后重试。');
    if(!read(form,'edgeName')||from===to&&!/→|↔|->/u.test(read(form,'edgeName')))
      form.elements.edgeName.value=a.attribute+changes[a.change]+(relation==='association'?' ↔ ':' → ')+b.attribute+changes[b.change];
    return claim;
  }
  const api={hierarchy,toggle,summary,fetchCatalog,instanceForm,bindInstance,identity,suggest,edgeForm,readQuestion,
    hasFolds:()=>folded.size>0};
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(S)S.entities=api;
})(globalThis);
