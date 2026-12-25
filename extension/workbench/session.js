(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./model.js'):root.Workbench);if(typeof module==='object'&&module.exports)module.exports=api;Object.assign(root.Workbench ||= {},api);})(globalThis,M=>{
  'use strict';
  function createSession(store,{onChange=()=>{},onStatus=()=>{},sync=async()=>{},writeGuard=()=>{}}={}){
    const state={row:null,rows:[],selection:{revision:0,selection:{}},view:{revision:0,view:{}},viewProjectId:undefined,scopes:new Map(),undo:[],redo:[],busy:false,proposal:null,pendingAssets:[],error:null};let queue=Promise.resolve();
    const serial=fn=>{const next=queue.then(fn);queue=next.catch(()=>{});return next;};
    function notify(){onChange(state);}
    function clearError(){state.error=null;state.proposal=null;state.pendingAssets=[];}
    // Shared recent selection is read only at startup. Refreshing this page's
    // project must never adopt another page's active project or entity IDs.
    async function refreshMeta(){state.viewProjectId=undefined;state.selection={...state.selection,selection:M.selection(state.row?.project,state.selection.selection)};state.view=state.row?await store.getView(state.row.id)||{revision:0,view:{}}:{revision:0,view:{}};state.scopes=new Map((state.row?await store.listViews(state.row.id):[]).filter(r=>r.kind).map(r=>[scopeKey(r),r]));state.viewProjectId=state.row?.id||null;}
    function scopeKey(scope){return scope.kind+'/'+(scope.planId||'')+'/'+scope.id;}
    function restoredSelection(project,last){const requested={...last};if(requested.mode==='figure'&&!Object.hasOwn(requested,'figureId'))requested.figureId=project?.plans.find(p=>p.id===requested.planId)?.view?.figureId||null;return M.selection(project,requested);}
    async function accept(row){state.row=row;state.rows=await store.listProjects();clearError();onStatus('localSaved');notify();sync(row.id).catch(error=>onStatus('pendingDir',error));}
    async function failure(error,proposal){state.error=error;state.proposal=proposal;onStatus('failed',error);notify();throw error;}
    async function operation(fn){writeGuard();state.busy=true;notify();try{return await fn();}finally{state.busy=false;notify();}}
    const fault=(code,message)=>Object.assign(new Error(message||code),{code});
    function assertNoProposal(){if(state.proposal)throw fault('WORKBENCH_PENDING_PROPOSAL','请先导出或另存尚未保存的提案；重新载入会放弃当前提案');}
    function activeProject(){if(!state.row)throw fault('WORKBENCH_PROJECT_NOT_FOUND');return state.row.id;}
    function assertHistory(item){const id=activeProject();if(item.projectId!==id||item.kind==='edit'&&(item.before?.id!==id||item.after?.id!==id))throw fault('WORKBENCH_HISTORY_PROJECT_MISMATCH','撤销记录不属于当前课题，已阻止写入');}
    async function assertRecycle(recycleId){const id=activeProject(),items=await store.listRecycle(id);if(!items.some(item=>item.id===recycleId&&item.projectId===id))throw fault('WORKBENCH_RECYCLE_NOT_FOUND','当前课题没有这条回收记录');}
    const api={state,store,scopeKey,assertNoProposal,
      editProjectById:(id,label,mutate)=>serial(()=>operation(async()=>{
        assertNoProposal();
        for(let attempt=0;attempt<3;attempt++){
          const row=await store.getProject(id);
          if(!row||row.deleted)throw fault('WORKBENCH_PROJECT_NOT_FOUND','所选课题已移除');
          const next=M.clone(row.project);
          if(mutate(next)===false)return row;
          let saved;
          try{saved=await store.saveProject(next,{expectedRevision:row.revision});}
          catch(error){if(error.code==='WORKBENCH_REVISION_CONFLICT'&&attempt<2)continue;throw error;}
          if(state.row?.id===id){
            if(state.row.revision!==row.revision)state.undo=[];
            state.undo.push({kind:'edit',projectId:id,label,before:row.project,after:M.clone(saved.project)});
            state.redo=[];await accept(saved);
          }else{
            state.rows=await store.listProjects();notify();sync(id).catch(()=>{});
          }
          return saved;
        }
      })),
      init:()=>serial(async()=>{state.rows=await store.listProjects();state.selection=await store.getWorkbenchSelection();state.row=state.rows.find(r=>r.id===state.selection.selection.projectId)||null;await refreshMeta();notify();}),
      open:(id,options={})=>serial(async()=>{options.precondition?.(state);assertNoProposal();const row=id?await store.getProject(id):null;if(id&&!row)throw fault('WORKBENCH_PROJECT_NOT_FOUND');state.row=row;state.undo=[];state.redo=[];await refreshMeta();const main=row?.project.hypotheses.find(h=>h.id===row.project.mainHypothesisId);const last=main?{mode:'hypothesis',hypothesisId:main.id}:state.view.view||{mode:'overview'};await api._select(restoredSelection(state.row?.project,last),{precondition:options.precondition?.after});notify();}),
      _select:async (selection,options={})=>{const next=M.selection(state.row?.project,selection);state.selection={...state.selection,selection:next};for(let attempt=0;attempt<2;attempt++){const recent=await store.getWorkbenchSelection();try{const saved=await store.saveWorkbenchSelection(next,{precondition:options.precondition,expectedRevision:recent.revision});state.selection={revision:saved.revision,selection:next};return;}catch(error){if(error.code!=='WORKBENCH_SELECTION_CONFLICT'||attempt===1)throw error;}}},
      select:(selection,options={})=>serial(async()=>{options.precondition?.(state);const next=M.selection(state.row?.project,selection);try{await api._select(next,options);if(state.row)state.view=await store.saveView(state.row.id,{...state.view.view,...next},{precondition:options.precondition,expectedRevision:state.view.revision});notify();}catch(error){state.error=error;notify();throw error;}}),
      create:(project,options={})=>serial(()=>operation(async()=>{options.precondition?.(state);assertNoProposal();try{const row=await store.saveProject(project,{precondition:options.precondition,expectedRevision:0});state.undo=[];state.redo=[];await accept(row);await refreshMeta();await api._select(M.selection(project),{precondition:options.precondition?.after});notify();return row;}catch(error){return failure(error,project);}})),
      edit:(label,mutate,options={})=>serial(()=>operation(async()=>{options.precondition?.(state);assertNoProposal();const projectId=activeProject(),before=M.clone(state.row.project),proposal=M.clone(before);mutate(proposal);if(proposal.id!==projectId)throw fault('WORKBENCH_HISTORY_PROJECT_MISMATCH');try{const row=await store.saveProject(proposal,{precondition:options.precondition,expectedRevision:state.row.revision,assets:options.assets||[]});state.undo.push({kind:'edit',projectId,label,before,after:M.clone(row.project)});state.redo=[];await accept(row);return row;}catch(error){state.pendingAssets=M.clone(options.assets||[]);return failure(error,proposal);}})),
      remove:(kind,id,parentId,options={})=>serial(()=>operation(async()=>{options.precondition?.(state);assertNoProposal();const projectId=activeProject(),spec={kind,id,...(parentId?{parentId}:{})};if(kind==='project'&&id!==projectId)throw fault('WORKBENCH_HISTORY_PROJECT_MISMATCH');try{const row=kind==='project'?await store.deleteProject(projectId,{precondition:options.precondition,expectedRevision:state.row.revision}):await store.deleteEntity(projectId,{...spec,precondition:options.precondition,expectedRevision:state.row.revision});state.undo.push({kind:'delete',projectId,label:'删除 '+kind,spec,recycleId:row.recycleId});state.redo=[];await accept(row);await refreshMeta();notify();return row;}catch(error){return failure(error,{operation:'delete',...spec});}})),
      undo:(options={})=>serial(()=>operation(async()=>{options.precondition?.(state);const item=state.undo.at(-1);if(!item||state.proposal)return;assertHistory(item);if(item.kind==='delete')await assertRecycle(item.recycleId);try{const row=item.kind==='delete'?await store.restoreRecycle(item.recycleId,{precondition:options.precondition,expectedRevision:state.row.revision}):await store.saveProject(item.before,{precondition:options.precondition,expectedRevision:state.row.revision});state.undo.pop();state.redo.push(item);await accept(row);await refreshMeta();notify();}catch(error){return failure(error,item.before||{operation:'restore',recycleId:item.recycleId});}})),
      redo:(options={})=>serial(()=>operation(async()=>{options.precondition?.(state);const item=state.redo.at(-1);if(!item||state.proposal)return;assertHistory(item);try{const row=item.kind==='delete'?(item.spec.kind==='project'?await store.deleteProject(state.row.id,{precondition:options.precondition,expectedRevision:state.row.revision}):await store.deleteEntity(state.row.id,{...item.spec,precondition:options.precondition,expectedRevision:state.row.revision})):await store.saveProject(item.after,{precondition:options.precondition,expectedRevision:state.row.revision});if(item.kind==='delete')item.recycleId=row.recycleId;state.redo.pop();state.undo.push(item);await accept(row);await refreshMeta();notify();}catch(error){return failure(error,item.after||{operation:'delete',...item.spec});}})),
      restore:(id,options={})=>serial(()=>operation(async()=>{options.precondition?.(state);assertNoProposal();await assertRecycle(id);try{const row=await store.restoreRecycle(id,{precondition:options.precondition,expectedRevision:state.row.revision});state.undo=[];state.redo=[];await accept(row);await refreshMeta();notify();}catch(error){return failure(error,{operation:'restore',recycleId:id});}})),
      restoreProject:(id,options={})=>serial(()=>operation(async()=>{
        options.precondition?.(state);assertNoProposal();
        const item=(await store.listRecycle()).find(item=>item.id===id&&item.kind==='project');
        if(!item)throw fault('WORKBENCH_RECYCLE_NOT_FOUND');
        const deleted=await store.getProject(item.projectId,{includeDeleted:true});
        if(!deleted?.deleted)throw fault('WORKBENCH_RESTORE_CONFLICT');
        const row=await store.restoreRecycle(id,{precondition:options.precondition,expectedRevision:deleted.revision});
        state.undo=[];state.redo=[];await accept(row);await refreshMeta();await api._select(M.selection(row.project),{precondition:options.precondition?.after});notify();return row;
      })),
      entityView:scope=>{const saved=state.scopes.get(scopeKey(scope))?.view;if(saved)return saved;const p=state.row?.project,plan=p?.plans.find(p=>p.id===scope.planId),legacy=scope.kind==='hypothesis'?p?.hypotheses.find(h=>h.id===scope.id)?.view:plan?.figures.find(f=>f.id===scope.id)?.view||(plan?.view?.figureId===scope.id?plan.view:null);return legacy?{zoom:legacy.zoom||1,x:legacy.x||0,y:legacy.y||0,selection:legacy.selection||[],mode:legacy.mode||'board'}:{zoom:1,x:80,y:80,selection:[]};},
      saveEntityView:(scope,view,options={})=>serial(async()=>{options.precondition?.(state);const key=scopeKey(scope),old=state.scopes.get(key)||{revision:0};try{const row=await store.saveEntityView(state.row.id,scope,view,{precondition:options.precondition,expectedRevision:old.revision});state.scopes.set(key,row);return row;}catch(error){state.error=error;onStatus('viewFailed',error);throw error;}}),
      saveView:(patch,options={})=>serial(async()=>{options.precondition?.(state);try{state.view=await store.saveView(state.row.id,{...state.view.view,...patch},{precondition:options.precondition,expectedRevision:state.view.revision});}catch(error){state.error=error;onStatus('viewFailed',error);throw error;}}),
      savePanes:(patch,options={})=>{const projectId=state.row?.id,changes=M.clone(patch);return serial(async()=>{options.precondition?.(state);
        if(!changes||typeof changes!=='object'||Array.isArray(changes))throw fault('WORKBENCH_INVALID_PANES');
        if(!projectId||projectId!==state.row?.id)throw fault('WORKBENCH_PANE_PROJECT_CHANGED');
        let view=state.view;for(let attempt=0;attempt<2;attempt++){
          try{const panes=view.view?.panes;state.view=await store.saveView(projectId,{...view.view,panes:{...(panes&&typeof panes==='object'&&!Array.isArray(panes)?panes:{}),...changes}},{precondition:options.precondition,expectedRevision:view.revision});return state.view;}
          catch(error){if(error.code==='WORKBENCH_VIEW_CONFLICT'&&attempt===0){view=await store.getView(projectId)||{revision:0,view:{}};continue;}state.error=error;onStatus('viewFailed',error);throw error;}
        }
      });},
      reload:(options={})=>serial(async()=>{options.precondition?.(state);const id=state.row?.id;state.row=id?await store.getProject(id):null;state.rows=await store.listProjects();clearError();state.undo=[];state.redo=[];await refreshMeta();notify();}),
      forkProposal:(options={})=>serial(()=>operation(async()=>{if(!state.proposal?.hypotheses)throw Error('此操作冲突需要重新载入');const copy=M.clone(state.proposal),sourceProjectId=copy.id;copy.id=M.uid('project');copy.name+=' · 冲突副本';const assets=[];for(const a of copy.assets){const bytes=state.pendingAssets.find(x=>x.id===a.id)||await store.getAsset(sourceProjectId,a.id);if(bytes)assets.push(bytes);else if(a.sha256)throw Error('素材暂不可用，请保留提案后重试');}const row=await store.saveProject(copy,{precondition:options.precondition,expectedRevision:0,assets});state.undo=[];state.redo=[];await accept(row);await refreshMeta();await api._select(M.selection(row.project),{precondition:options.precondition?.after});notify();return row;})),
      withContext:(fn,options={})=>serial(()=>operation(async()=>{options.precondition?.(state);return fn(state);})),
      drain:()=>queue
    };return api;
  }
  return {createSession};
});
