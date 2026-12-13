(() => {
  'use strict';
  let catalogStore, projectStore, pending;
  const catalog=()=>catalogStore ||= BrevessLibraryCatalog.createLibraryCatalogStore();
  const projects=()=>projectStore ||= SciLLM.createResearchWorkbenchStore();
  const fold=s=>String(s).normalize('NFKC').trim().toLowerCase();
  const diff=(a,b)=>[...a].filter(id=>!b.has(id));
  function el(tag,text,cls) {
    const node=document.createElement(tag);
    if(text!==undefined)node.textContent=text;
    if(cls)node.className=cls;
    return node;
  }
  function button(label,action) {
    const node=el('button',label);node.type='button';node.onclick=action;return node;
  }

  function choose(options={}) {
    if(pending)return pending;
    const dialog=el('dialog',undefined,'library-classification');
    const form=el('form');form.method='dialog';dialog.append(form);
    const edit=options.mode==='edit';
    form.append(el('h2',edit?'编辑文献分类':options.pdf?'保存 PDF':'保存当前资料'));
    if(options.title)form.append(el('p',options.title,'classification-title'));
    let page;
    if(!edit&&!options.pdf){
      const label=el('label',undefined,'classification-page');page=el('input');page.type='checkbox';page.name='page';page.checked=true;
      label.append(page,'包含网页与离线阅读副本');form.append(label);
    }
    const fields=el('section'),status=el('p','正在读取课题和标签…','classification-status');status.setAttribute('role','status');
    const actions=el('footer'),cancel=button('取消',()=>dialog.close()),confirm=el('button',edit?'保存分类':'保存');
    confirm.type='submit';confirm.className='primary';confirm.disabled=edit;
    actions.append(cancel,confirm);form.append(fields,status,actions);
    let readChanges=()=>null;
    pending=new Promise(resolve=>{
      let settled=false;
      const finish=result=>{
        if(settled)return;
        settled=true;
        if(dialog.open)dialog.close();
        dialog.remove();
        pending=null;
        resolve(result);
      };
      form.onsubmit=e=>{
        e.preventDefault();
        const result={page:page?.checked??true,classification:readChanges()};
        options.onConfirm?.();
        finish(result);
      };
      cancel.onclick=()=>finish(null);
      dialog.addEventListener('cancel',e=>{e.preventDefault();finish(null);},{once:true});
      dialog.addEventListener('close',()=>finish(null),{once:true});
    });
    document.body.append(dialog);dialog.showModal();
    (async()=>{
      const [state,projectRows,aliases,legacyOptions]=await Promise.all([catalog().read(),projects().listProjects(),options.aliases(),
        typeof options.legacyOptions==='function'?options.legacyOptions().catch(()=>[]):options.legacyOptions||[]]);
      if(!dialog.open)return;
      const matches=state.entries.filter(e=>e.aliases.some(a=>aliases.includes(a)));
      if(matches.length>1||matches[0]?.removedAt)throw Error('此条目的身份存在冲突或已移除');
      const knownProjects=new Set([...(matches[0]?.projectIds||[]),...(options.queueProjects||[]).filter(id=>!matches[0]?.excludedQueueProjects?.includes(id))]),pickedProjects=new Set(knownProjects);
      const knownTags=new Set(matches[0]?.tagIds||[]),pickedTags=new Set(knownTags),created=new Map();
      const projectList=projectRows.map(r=>({id:r.id,name:r.project.name})).sort((a,b)=>a.name.localeCompare(b.name));
      const tagList=state.groups.filter(g=>!g.removedAt).flatMap(group=>group.tags.filter(t=>!t.removedAt).map(t=>({...t,group})));
      const legacy=new Set(legacyOptions.filter(s=>!tagList.some(t=>fold(t.name)===fold(s))));
      function section(title,placeholder,render){
        const section=el('section'),head=el('h3',title),input=el('input'),list=el('div',undefined,'classification-options');
        input.type='search';input.placeholder=placeholder;input.setAttribute('aria-label',placeholder);list.setAttribute('aria-label',title);
        section.append(head,input,list);fields.append(section);
        const refresh=()=>{list.replaceChildren();render(list,input,refresh);};
        input.oninput=refresh;input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();list.querySelector('[data-create-tag]')?.click();}});
        refresh();
      }
      function chip(list,label,selected,action,groupName){
        const b=button(label,action);b.setAttribute('aria-pressed',String(selected));
        if(groupName){const g=el('small',groupName);b.append(g);}list.append(b);return b;
      }
      section('所属课题','搜索课题，可多选',(list,input,refresh)=>{
        for(const project of projectList.filter(p=>fold(p.name).includes(fold(input.value)))){
          chip(list,project.name,pickedProjects.has(project.id),()=>{pickedProjects.has(project.id)?pickedProjects.delete(project.id):pickedProjects.add(project.id);refresh();});
        }
        if(!list.children.length)list.append(el('small',projectList.length?'没有匹配的课题':'暂无课题，可稍后在课题工作台创建。'));
      });
      section('标签','搜索或新建标签',(list,input,refresh)=>{
        const query=fold(input.value);
        for(const tag of tagList.filter(t=>fold(t.name).includes(query)||fold(t.group.name).includes(query))){
          chip(list,tag.name,pickedTags.has(tag.id),()=>{
            if(pickedTags.has(tag.id))pickedTags.delete(tag.id);
            else{if(tag.group.mode==='single')for(const old of tag.group.tags)pickedTags.delete(old.id);pickedTags.add(tag.id);}
            refresh();
          },tag.group.name);
        }
        for(const label of new Set([...legacy,...created.values()])){
          const key=fold(label);
          if(!key.includes(query)||tagList.some(t=>fold(t.name)===key))continue;
          chip(list,label,created.has(key),()=>{created.has(key)?created.delete(key):created.set(key,label);refresh();});
        }
        const label=input.value.trim();
        if(query&&!created.has(query)&&!tagList.some(t=>fold(t.name)===query)&&![...legacy].some(s=>fold(s)===query)){
          const add=button('＋ 新建「'+label+'」',()=>{created.set(query,label);input.value='';refresh();input.focus();});
          add.dataset.createTag='';add.disabled=label.length>240;list.append(add);
        }
      });
      if(options.legacyTags?.length)fields.append(el('small','来源标签 · '+options.legacyTags.join('、')));
      status.textContent=edit?'':'两项都可留空，稍后可在文献总库「未分类」补充。';
      readChanges=()=>{
        const delta={addProjects:diff(pickedProjects,knownProjects),removeProjects:diff(knownProjects,pickedProjects),
          addTags:diff(pickedTags,knownTags),removeTags:diff(knownTags,pickedTags),newTags:[...created.values()]};
        return Object.values(delta).some(arr=>arr.length)?{aliases,delta}:null;
      };
      confirm.disabled=false;
    })().catch(e=>{if(dialog.open)status.textContent=edit?'读取分类失败：'+e.message:'暂时无法读取分类，可先保存资料。';});
    return pending;
  }

  async function apply(choice,aliases=choice?.aliases) {
    if(!choice)return;
    const store=catalog(),key=crypto.randomUUID();
    const availableProjects=new Set((await projects().listProjects()).map(p=>p.id));
    if(choice.delta.addProjects.some(id=>!availableProjects.has(id)))throw Error('所选课题已移除，请重新选择。');
    for(let attempt=0;attempt<3;attempt++){
      const state=await store.read();
      try{return await store.execute({expectedRevision:state.revision,idempotencyKey:key,command:{type:'entry.classify',aliases,...choice.delta}});}
      catch(error){if(error.code!=='LIBRARY_CATALOG_REVISION_CONFLICT'||attempt===2)throw error;}
    }
  }
  globalThis.BrevessClassification={choose,apply};
})();
