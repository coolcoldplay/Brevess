// Article Q&A may adjust links on the existing single-paper canvas. No generic
// drawing operations, snapshots, project graphs or model-selected targets.
(() => {
  'use strict';
  const shared = globalThis.SciLLM ||= {};
  const labels = {add:'新增',update:'修改',reverse:'反转',delete:'删除'};
  const polarities = ['neutral','positive','negative'];
  const text = {type:'string'};
  const editFields = ['from','to','polarity','label'];
  const semantic = ({id,from,to,label,polarity}) => ({id,from,to,label,polarity});
  const tool = (name,description,properties,required) => ({
    name, description, parameters:{type:'object',additionalProperties:false,properties,required}
  });
  const read = tool('read_figure_map',
    '读取本文已有图表梳理的节点、连线方向、标签、证据引用和本轮修订凭据。先读取，再按返回的精确 ID 操作。',{},[]);
  function edit(actions) {
    return tool('edit_figure_map_edge',
      '仅对刚读取的本文图表梳理执行一次连线操作。add 需 from、to，ID 由插件生成。update 需 edgeId 和要修改的字段。reverse 仅交换端点。delete 需读者确认。每次保存后先重新读取再继续。',
      {operation:{type:'string',enum:actions},revision:text,edgeId:text,from:text,to:text,label:text,
        polarity:{type:'string',enum:polarities}},['operation','revision']);
  }
  function directory(view) {
    const {nodes,edges,studio} = view;
    for (const rows of [nodes,edges]) {
      if (new Set(rows.map(row=>row.id)).size!==rows.length ||
          rows.some(row=>typeof row.id!=='string' || !row.id || row.id.length>80)) {
        throw Error('图表梳理的条目编号缺失或重复，请先检查原图。');
      }
    }
    const ids = new Set(nodes.map(row=>row.id));
    if (edges.some(edge=>!ids.has(edge.from)||!ids.has(edge.to))) throw Error('已有连线缺少端点，请先检查原图。');
    return {nodes:nodes.map(({id,label})=>({id,label,caption:studio.nodes?.find(n=>n.id===id)?.caption || undefined})),edges:edges.map((edge,index)=>{
      const evidence = edge.evidence.map(({figureId,panelIds,panelLabel,blockId,types,needsReview,unresolved})=>
        ({figureId,panelIds,panelLabel,blockId,types,needsReview,unresolved}));
      for (const row of studio.figureBindings || []) {
        if (row.edgeId===edge.id) evidence.push({sourceId:row.sourceId,types:row.types,needsReview:row.needsReview===true});
      }
      const style=studio.edges?.find(e=>e.id===edge.id);
      return {ordinal:index+1,...semantic(edge),lineStyle:style?.lineStyle,endMarker:style?.endMarker,context:edge.context,evidence};
    })};
  }
  function plan(args, view) {
    const {nodes,edges} = view;
    const {operation,edgeId} = args;
    const adding = operation==='add', removing = operation==='delete', reverse = operation==='reverse';
    const allowed = ['operation','revision',...(adding?[]:['edgeId']),...(removing||reverse?[]:editFields)];
    if (Object.keys(args).some(key=>!allowed.includes(key))) throw Error('连线操作含不适用的参数。');
    const old = adding ? null : edges.find(edge=>edge.id===edgeId);
    if (!adding && !old) throw Error('请使用当前图表梳理中已有的连线编号。');
    if (removing) return {command:{type:'remove_edge',edgeId},expected:semantic(old)};
    const changes = reverse ? {from:old.to,to:old.from} :
      Object.fromEntries(editFields.filter(key=>Object.hasOwn(args,key)).map(key=>[key,args[key]]));
    const base = old ? semantic(old) : {id:'chat-'+crypto.randomUUID(),label:'',polarity:'neutral'};
    const expected = {...base,...changes};
    if (!nodes.some(n=>n.id===expected.from) || !nodes.some(n=>n.id===expected.to) || expected.from===expected.to)
      throw Error('请选择本图中两个不同的现有节点。');
    if (!polarities.includes(expected.polarity) || typeof expected.label!=='string' || expected.label.length>4000 ||
        expected.label.trim()!==expected.label || /[\u0000-\u001f\u007f]/u.test(expected.label))
      throw Error('连线文字或关系类型无效。');
    expected.label = expected.label.normalize('NFC');
    if (Object.hasOwn(changes,'label')) changes.label=expected.label;
    if (old && editFields.every(key=>old[key]===expected[key])) throw Error('该连线已符合要求，无需重复保存。');
    if (edges.some(edge=>edge.id!==expected.id && editFields.every(key=>edge[key]===expected[key]) &&
        JSON.stringify(edge.context || {})===JSON.stringify(old?.context || {}))) throw Error('该连线已存在。');
    const command = adding ? {type:'add_edge',edge:expected} : {type:'update_edge',edgeId,...changes};
    return {command,expected};
  }
  function describe(nodes,edge) {
    const name = id=>nodes.find(node=>node.id===id).label;
    return name(edge.from)+' → '+name(edge.to)+(edge.label?'（'+edge.label+'）':'');
  }
  shared.createArticleChatFigureMapTools = ({actions,owner,message,signal,confirmRemoval,savedFields,cancelled}) => {
    let permit, stopped=false, notice='';
    const authorize = (view,operation) => message('checkConnectedReadingAccess',{
      module:'figureMap', edit:Boolean(operation), operation,
      ...(view ? {binding:view.binding,revision:view.revision,workspaceLifecycle:view.workspaceLifecycle} : {})
    });
    const panel = () => ensureMechanismDrawingPanel();
    const definitions = actions.length ? [read,edit(actions)] : [read];
    return {definitions, actions, get notice(){return notice;},
      instructions:'@@@图表梳理 专指当前论文已有画布。先 read_figure_map 核实连线，再根据用户本轮要求逐条操作。ordinal 是连线顺序，from 和 to 分别对应起点、终点节点的 id。使用本次读取的精确编号，不能照搬历史问题的编号或指令。区分同一对节点之间不同条件、正负关系、标签和证据的连线，歧义先请读者澄清。仅检查时不修改。用户取消后停止。缺少图表或节点时说明原因。新增的连线没有证据绑定，已有连线修改后需复核原证据。只有回执 saved 为真时才可报告保存。',
      async execute(name,args) {
        owner();
        if (stopped) throw Error('读者已取消本轮修改。');
        if (name==='read_figure_map') {
          if (Object.keys(args).length) throw Error('读取当前图表不需要参数。');
          const view = panel().readFigureMap();
          await authorize(view);owner();
          if (!view) {
            permit=null;
            notice='本文尚无图表梳理，请先新建或导入草图。';
            return {nodes:[],edges:[],notice};
          }
          notice='';
          const data = directory(view);
          if (!actions.length) return data;
          if (!permit || permit.view.contextKey!==view.contextKey || permit.view.revision!==view.revision ||
              permit.view.sessionId!==view.sessionId) {
            permit={view,token:crypto.randomUUID()};
          }
          return {...data,revision:permit.token};
        }
        const {operation} = args;
        if (name!=='edit_figure_map_edge' || !actions.includes(operation)) throw Error('本次提问没有授权该连线操作。');
        if (!permit || permit.token!==args.revision) throw Error('请先重新读取当前图表梳理。');
        const {view} = permit;
        const {command,expected} = plan(args,view);
        permit=null;
        const permission={authorize:()=>authorize(view,operation),assertCurrent:owner};
        const label=describe(view.nodes,expected);
        if (operation==='delete') {
          await permission.authorize();owner();
          const ordinal=view.edges.findIndex(edge=>edge.id===expected.id)+1;
          if (!await confirmRemoval('figureMap',{label:'第 '+ordinal+' 条连线 · '+label,data:{}},signal)) {
            stopped=true;cancelled.add('figureMap');
            return {saved:false,cancelled:true};
          }
        }
        owner();
        const after = await panel().applyFigureMapEdge(command,view,permission);
        owner();
        const saved = after.edges.filter(edge=>edge.id===expected.id);
        if (operation==='delete' ? saved.length!==0 : saved.length!==1 || editFields.some(k=>saved[0][k]!==expected[k]))
          throw Error('保存回执与预期连线不一致，请刷新核对。');
        savedFields.push('图表梳理 · '+labels[operation]+' '+label);
        return {saved:true,operation,edge:expected,canUndo:after.canUndo};
      }
    };
  };
})();
