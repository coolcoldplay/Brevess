// Render the structured Figure editor. Persistence and tab ownership stay with popup.js.
'use strict';
const FIGURE_RESULT_EDITOR_OVERVIEW_FIELDS = Object.freeze([
    ['figureQuestion', '本图问题'],
    ['coreConclusion', '核心结论'],
    ['claimBoundary', '证据边界'],
    ['authorAssembly', '组图思想']
]);
const FIGURE_RESULT_EDITOR_PANEL_FIELDS = Object.freeze([
    ['phenotypeName', '表型名称'],
    ['methods', '方法（每行一项）', 'list'],
    ['purpose', '目的'],
    ['design', '设计'],
    ['comparison', '比较'],
    ['directObservation', '直接观察'],
    ['localInference', '局部推论'],
    ['contribution', '对论证链的贡献']
]);
const FIGURE_RESULT_EDITOR_DEEP_FIELDS = Object.freeze([
    ['qualitativeQuantitativeLink', '定性与定量互证'],
    ['negativeResultValue', '阴性结果的价值'],
    ['paperArgumentRole', '全文论证角色'],
    ['deepAuthorStrategy', '深层组图策略'],
    ['alternativeExplanations', '替代解释（每行一项）', 'list'],
    ['missingLinksIfPanelRemoved', '删除 Panel 后缺失的论证（每行一项）', 'list']
]);

function cloneFigureResultForEditor(value) {
    if (!value || typeof value !== 'object') return null;
    try {
        return typeof structuredClone === 'function'
            ? structuredClone(value) : JSON.parse(JSON.stringify(value));
    } catch (_) {
        return JSON.parse(JSON.stringify(value));
    }
}

function setFigureResultEditorPath(target, path, value) {
    let cursor = target;
    path.slice(0, -1).forEach((part, index) => {
        if (cursor?.[part] === undefined || cursor?.[part] === null) {
            cursor[part] = typeof path[index + 1] === 'number' ? [] : {};
        }
        cursor = cursor[part];
    });
    if (cursor) cursor[path.at(-1)] = value;
}

function appendFigureResultEditorField(parent, label, value, path, {
    valueType = 'text',
    help = ''
} = {}) {
    const field = createWorkspaceElement('label', 'figure-result-editor-field');
    field.appendChild(createWorkspaceElement('span', '', label));
    const input = document.createElement('textarea');
    input.rows = valueType === 'list' ? 3 : 4;
    input.maxLength = valueType === 'list' ? 12000 : 6000;
    input.value = valueType === 'list'
        ? (Array.isArray(value) ? value.join('\n') : '')
        : String(value || '');
    input.dataset.figureEditPath = JSON.stringify(path);
    input.dataset.figureEditValueType = valueType;
    input.setAttribute('aria-label', label);
    field.appendChild(input);
    if (help) field.appendChild(createWorkspaceElement('small', '', help));
    parent.appendChild(field);
    return input;
}

function createFigureResultEditorSection(title, description = '') {
    const section = createWorkspaceElement('section', 'figure-result-editor-section');
    section.appendChild(createWorkspaceElement('h3', '', title));
    if (description) section.appendChild(createWorkspaceElement('p', '', description));
    return section;
}

function createFigureResultEditorSubsection(title, { open = false } = {}) {
    const details = createWorkspaceElement('details', 'figure-result-editor-subsection');
    details.open = open;
    details.appendChild(createWorkspaceElement('summary', '', title));
    const fields = createWorkspaceElement('div', 'figure-result-editor-subsection-fields');
    details.appendChild(fields);
    return { details, fields };
}

function renderFigureResultEditor(result) {
    const body = document.getElementById('figureResultEditorBody');
    if (!body) return;
    body.replaceChildren();

    const overview = createFigureResultEditorSection(
        '整图结论',
        '这里的修改会同步影响完成态的一句话结论和后续主图串解输入。'
    );
    FIGURE_RESULT_EDITOR_OVERVIEW_FIELDS.forEach(([key, label]) => {
        appendFigureResultEditorField(overview, label, result?.[key], [key]);
    });
    body.appendChild(overview);

    const panels = Array.isArray(result?.panels) ? result.panels : [];
    if (panels.length) {
        const panelSection = createFigureResultEditorSection(
            `Panel 解读 · ${panels.length}`,
            'Panel 编号、证据类型等结构字段保持不变；可修订所有面向读者的解释文字。'
        );
        panels.forEach((panel, index) => {
            const panelId = String(panel?.panel || index + 1).toUpperCase();
            const subsection = createFigureResultEditorSubsection(
                `Panel ${panelId}`,
                { open: index === 0 }
            );
            FIGURE_RESULT_EDITOR_PANEL_FIELDS.forEach(([key, label, type]) => {
                appendFigureResultEditorField(
                    subsection.fields,
                    label,
                    panel?.[key],
                    ['panels', index, key],
                    { valueType: type === 'list' ? 'list' : 'text' }
                );
            });
            panelSection.appendChild(subsection.details);
        });
        body.appendChild(panelSection);
    }

    const chain = Array.isArray(result?.argumentChain) ? result.argumentChain : [];
    if (chain.length) {
        const chainSection = createFigureResultEditorSection('多米诺论证链');
        chain.forEach((step, index) => {
            const refs = (step?.panels || []).join('、') || '整图';
            const subsection = createFigureResultEditorSubsection(
                `步骤 ${index + 1} · ${refs}`
            );
            appendFigureResultEditorField(
                subsection.fields, '确立了什么', step?.established,
                ['argumentChain', index, 'established']
            );
            appendFigureResultEditorField(
                subsection.fields, '为什么进入下一步', step?.handoff,
                ['argumentChain', index, 'handoff']
            );
            chainSection.appendChild(subsection.details);
        });
        body.appendChild(chainSection);
    }

    const groups = Array.isArray(result?.panelGroups) ? result.panelGroups : [];
    if (groups.length) {
        const groupSection = createFigureResultEditorSection('证据组织');
        groups.forEach((group, index) => {
            const refs = (group?.panels || []).join('、') || `证据组 ${index + 1}`;
            const subsection = createFigureResultEditorSubsection(`Panel ${refs}`);
            appendFigureResultEditorField(
                subsection.fields, '共同目标', group?.groupGoal,
                ['panelGroups', index, 'groupGoal']
            );
            appendFigureResultEditorField(
                subsection.fields, '组小结', group?.groupConclusion,
                ['panelGroups', index, 'groupConclusion']
            );
            groupSection.appendChild(subsection.details);
        });
        body.appendChild(groupSection);
    }

    const bridges = Array.isArray(result?.logicBridges) ? result.logicBridges : [];
    if (bridges.length) {
        const bridgeSection = createFigureResultEditorSection('组间逻辑连接');
        bridges.forEach((bridge, index) => {
            const relation = [bridge?.fromGroup, bridge?.toGroup]
                .filter(Boolean).join(' ⇒ ') || `连接 ${index + 1}`;
            const subsection = createFigureResultEditorSubsection(relation);
            appendFigureResultEditorField(
                subsection.fields, '下一步必要性', bridge?.bridge,
                ['logicBridges', index, 'bridge']
            );
            bridgeSection.appendChild(subsection.details);
        });
        body.appendChild(bridgeSection);
    }

    if (result?.analysisDepth === 'deep') {
        const deepSection = createFigureResultEditorSection('深度证据审查');
        FIGURE_RESULT_EDITOR_DEEP_FIELDS.forEach(([key, label, type]) => {
            appendFigureResultEditorField(
                deepSection, label, result?.[key], [key],
                { valueType: type === 'list' ? 'list' : 'text' }
            );
        });
        body.appendChild(deepSection);
    }
}

// A block can support multiple independent questions. Edit a single version
// using the same workspace fence as manual grouping, without writing the graph.
const claimChanges = {unknown:'未确定',increase:'增加',decrease:'降低',noDifference:'无显著差异',
    apply:'施加',remove:'去除',present:'存在'};
const claimRelations = {unknown:'未确定',association:'相关',intervention:'干预比较',causal:'因果判断',hypothesis:'待证'};
const claimConditions = {species:'物种',model:'模型',time:'时间窗',dose:'剂量',compartment:'区室',
    endpoint:'测量终点',unit:'单位',denominator:'分母',population:'群体',intervention:'干预',control:'对照组'};
const claimTypes = {'':'待核对',entity:'生物学实体',intervention:'干预方法'};
function claimCatalogMatch(library,side,catalog) {
    if (!catalog || !side || side.unresolved) return null;
    // A null result can mean a collision or an ambiguous abbreviation. Never
    // retry it by matching the displayed name with fewer constraints.
    if (library.resolveEndpoint) return library.resolveEndpoint(side,catalog);
    if (side.entityId) return catalog.entities.find(e=>e.entityId===side.entityId);
    return library.resolveEntity(side.name,catalog,side.type);
}
function claimSuggestions(items,query,preferred,type) {
    const normalize = term=>term.trim().normalize('NFKC').toLowerCase();
    const needle = normalize(query);
    const result = preferred ? [preferred] : [];
    for (const item of items || []) {
        if ((preferred && item.entityId===preferred.entityId) || (type && item.type!==type)) continue;
        if (!needle || normalize(item.name).includes(needle) || item.aliases.some(alias=>normalize(alias).includes(needle))) {
            result.push(item);
            if (result.length>=24) break;
        }
    }
    return result;
}
function claimLine(claim) {
    const endpoint = side => [side.name, side.alias && '（'+side.alias+'）', ...Object.values(side.qualifiers||{}),
        side.attribute, claimChanges[side.change]].filter(Boolean).join(' ');
    return endpoint(claim.from) + (claim.relation==='association'?' ↔ ':claim.relation==='hypothesis'?' ? ': ' → ') + endpoint(claim.to);
}
function claimEndpointDetails(side) {
    return [claimTypes[side.type],side.alias!==side.base && side.alias,side.base && '同义核心名 · '+side.base,
        side.parent && '直接上位类候选 · '+side.parent,...Object.values(side.qualifiers||{})].filter(Boolean).join(' · ');
}
function claimElement(tag, value = '', css = '') {
    const node = document.createElement(tag);
    node.className = css;
    node.textContent = value;
    return node;
}
function claimAction(text, action, css = '') {
    const b = claimElement('button', text, css);
    b.type = 'button';
    b.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        action();
    });
    return b;
}

async function editEvidenceKnowledge(figure, block, index, record, field = 'from.name') {
    const library = globalThis.BrevessKnowledge;
    const projection = globalThis.BrevessKnowledgeProjection;
    const context = captureFigureWorkspaceEditContext();
    const figureId = figure.figureId, blockId = block.id;
    const source = mechanismWorkspaceDraft()?.figures?.[figureId]?.evidenceBlocks?.find(b=>b.id===blockId);
    if (!source || figure.sourceMismatch || !isCurrentFigureWorkspaceEditContext(context) ||
        JSON.stringify(source.knowledge||[]) !== JSON.stringify(block.knowledge||[])) {
        showStatus('图证内容已有变化，请重新打开证据块后核对。','error');
        return;
    }
    let catalog;
    try { catalog = await library.catalog(); } catch { catalog = null; }
    if (!isCurrentFigureWorkspaceEditContext(context)) return;
    const dialog = claimElement('dialog','','knowledge-dialog');
    const form = claimElement('form','','knowledge-form');
    const status = claimElement('p', catalog ? '' : '目录暂不可用，可保存本文命题，稍后核对实体匹配。','knowledge-status');
    status.setAttribute('role','status');
    const label = [figure.figureLabel || figureId,block.panelIds.join('、') || '整图'].join(' · ');
    dialog.setAttribute('aria-label','核查命题 · '+label);
    form.append(claimElement('h3',label+' · '+(record?'核查命题':'添加命题')));
    form.append(claimElement('small',(record && !record.editedAt ? 'AI 候选待核，请对照原文确认对象、比较和方向。' : '只核查本条命题。')+
        '未报告的条件请留空，笔记不进入模型请求。核心名和上位类可留空，不改目录。上位类仅供本文该对象对照，不计票。'));
    const controls = new Map(), bindings = {};
    let pending = false;
    const row = (title, parent = form) => {
        const box = claimElement('fieldset');
        box.append(claimElement('legend',title));
        parent.append(box);
        return box;
    };
    function input(parent,key,title,value,opts = {}) {
        const wrap = claimElement('label',title,opts.wide?'wide':'');
        const el = claimElement(opts.options?'select':opts.lines?'textarea':'input');
        el.name = key;
        if (opts.options) for (const [val,name] of Object.entries(opts.options)) el.add(new Option(name,val));
        if (opts.lines) el.rows = opts.lines;
        if (!opts.options) el.maxLength = opts.max || 240;
        el.value = value || '';
        el.required = !!opts.required;
        wrap.append(el); parent.append(wrap); controls.set(key,el);
        return el;
    }
    const value = key => controls.get(key).value.trim();
    const claim = record?.claim;
    for (const [key,labelText] of [['from','起始对象'],['to','目标对象']]) {
        const side = claim?.[key], group = row(labelText);
        const name = input(group,key+'.name','本文名称',side?.name,{required:true});
        const kind = input(group,key+'.type','对象类型',side?.type,{options:claimTypes});
        const alias = input(group,key+'.alias','文中别名',side?.alias,{max:120});
        const bind = input(group,key+'.entityId','本机实体','',{options:{}});
        const base = input(group,key+'.base','同义核心名',side?.base);
        const parent = input(group,key+'.parent','直接上位类候选',side?.parent);
        base.placeholder='保留定义性亚型';
        parent.placeholder='仅供对照，不计票';
        bind.title = '按本文名称查找，最多显示 24 项。请核对同名对象、缩写和类型。';
        bindings[key] = bind;
        function matches(existing) {
            const exact = claimCatalogMatch(library,{entityId:existing,name:name.value.trim(),
                alias:alias.value.trim(),type:kind.value},catalog);
            bind.replaceChildren(new Option('暂存本文 · 匹配待核',''));
            if (!exact && existing) bind.add(new Option('原绑定待核 · '+existing,existing));
            for (const entity of claimSuggestions(catalog?.entities,name.value,exact,kind.value)) {
                const caption = [entity.provisional && 'AI 候选待核',entity.name,claimTypes[entity.type],entity.entityId];
                const option = new Option(caption.filter(Boolean).join(' · '),entity.entityId);
                option.title = entity.definition || '';
                bind.add(option);
            }
            bind.value = exact?.entityId || existing || '';
        }
        // Paper-specific hints follow one endpoint, never the catalog item.
        // Returning to the original name and type restores any unsaved edits.
        const identity = () => JSON.stringify([name.value.trim(),kind.value]);
        const drafts = new Map();
        let active = identity();
        function switchEndpoint() {
            const next = identity();
            if (next===active) return;
            drafts.set(active,{alias:alias.value,base:base.value,parent:parent.value,id:bind.value});
            active=next;
            const previous = drafts.get(active);
            alias.value=previous?.alias || '';
            base.value=previous?.base || '';
            parent.value=previous?.parent || '';
            matches(previous?.id || '');
            if (previous && !previous.id) bind.value='';
        }
        name.addEventListener('input',switchEndpoint);
        alias.addEventListener('input',()=>matches(bind.value));
        kind.addEventListener('change',switchEndpoint);
        function acceptBindingType(type) {
            if (!type || kind.value===type) return;
            // A binding may fill an unspecified type for the same paper term.
            kind.value=type;
            active=identity();
        }
        bind.addEventListener('change',()=>{
            const entity = bind.value && claimCatalogMatch(library,{entityId:bind.value},catalog);
            acceptBindingType(entity?.type);
        });
        matches(side?.entityId);
        if (side?.unresolved) bind.value='';
        if (catalog) {
            const creation = claimElement('details','','wide');
            creation.append(claimElement('summary','新建全局实体'));
            const aliases = input(creation,key+'.aliases','已核对的别名（逗号分隔）','');
            const definition = input(creation,key+'.definition','定义与出处','');
            const add = claimAction('写入本机目录并选用',async()=>{
                if (add.disabled || !isCurrentFigureWorkspaceEditContext(context)) return;
                const preferred = name.value.trim();
                if (!preferred) { name.focus(); return; }
                const type = kind.value || 'entity', owner = identity();
                if (library.resolveEntity(preferred,catalog,type)) {
                    status.textContent='同名对象或别名已存在，请选用或补充名称限定。';
                    return;
                }
                add.disabled = true;
                try {
                    const entityId = 'local:'+crypto.randomUUID();
                    const item = {entityId,name:preferred,type,definition:definition.value.trim(),
                        aliases:aliases.value.split(/[,，]/u).map(s=>s.trim()).filter(Boolean),parents:[]};
                    catalog = await library.updateCatalog({...catalog,entities:[...catalog.entities,item]},catalog.revision);
                    if (identity()!==owner) {
                        status.textContent='实体已写入本机目录，当前对象已变，未自动绑定。';
                        return;
                    }
                    acceptBindingType(type);
                    matches(entityId);
                    creation.open=false;
                    status.textContent='已写入本机目录。取消本次命题不会撤销新实体。';
                } catch { status.textContent='目录保存失败或版本已变化，请重新打开并核对。'; }
                finally { add.disabled=false; }
            },'knowledge-create');
            creation.append(add); group.append(creation);
        }
        const attribute = input(group,key+'.attribute','属性',side?.attribute,{required:true});
        const suggestions = claimElement('datalist');
        suggestions.id='attributes-'+crypto.randomUUID();
        function suggestAttributes() {
            suggestions.replaceChildren(...claimSuggestions(catalog?.attributes,attribute.value)
                .map(a=>new Option(a.aliases.join('、'),a.name)));
        }
        attribute.addEventListener('focus',suggestAttributes);
        attribute.addEventListener('input',suggestAttributes);
        attribute.setAttribute('list',suggestions.id);
        group.append(suggestions);
        input(group,key+'.change','变化',side?.change||'unknown',{options:claimChanges});
        input(group,key+'.qualifiers.state','生物状态',side?.qualifiers?.state);
        input(group,key+'.qualifiers.location','空间限定',side?.qualifiers?.location);
    }
    const scope = row('比较与条件');
    input(scope,'relation','关系',claim?.relation||'unknown',{options:claimRelations});
    input(scope,'baseline','比较基线',claim?.baseline);
    for (const [key,title] of Object.entries(claimConditions)) input(scope,'conditions.'+key,title,claim?.conditions?.[key]);
    input(scope,'role','实验角色',claim?.role,{max:80});
    input(scope,'strength','论证力度',claim?.strength,{max:80});
    input(scope,'boundary','证据边界',claim?.boundary,{lines:2,wide:true,max:480});
    input(scope,'observation','本条直接观察与统计限制',record?.observation,{lines:3,wide:true,max:1000});
    input(scope,'notes','笔记或质疑',record?.notes,{lines:2,wide:true,max:400});
    const endpoint = key => ({
        entityId:bindings[key].value,unresolved:!bindings[key].value,name:value(key+'.name'),attribute:value(key+'.attribute'),change:value(key+'.change'),
        type:value(key+'.type') || (bindings[key].value && claimCatalogMatch(library,{entityId:bindings[key].value},catalog)?.type),
        alias:value(key+'.alias'),base:value(key+'.base'),parent:value(key+'.parent'),
        qualifiers:{...claim?.[key]?.qualifiers,state:value(key+'.qualifiers.state'),location:value(key+'.qualifiers.location')}
    });
    async function persist(deleted) {
        if (pending) return;
        const candidate = projection.normalizeClaim({from:endpoint('from'),to:endpoint('to'),relation:value('relation'),
            baseline:value('baseline'),conditions:Object.fromEntries(Object.keys(claimConditions).map(k=>[k,value('conditions.'+k)])),
            role:value('role'),strength:value('strength'),boundary:value('boundary')},true);
        if (!deleted && !candidate) { status.textContent='请核对两端实体和属性。'; return; }
        if (!deleted && source.knowledge?.some((r,i)=>i!==index && !r.deleted && r.claim.claimId===candidate.claimId)) {
            status.textContent='此命题已在本块记录，请修改原记录。'; return;
        }
        if (!isCurrentFigureWorkspaceEditContext(context)) { status.textContent='来源已变，请保留输入并重新核对。'; return; }
        pending=true;
        const buttons = Array.from(form.querySelectorAll('button'));
        buttons.forEach(b=>b.disabled=true);
        status.textContent='正在保存…';
        try {
            const response = await persistFigureWorkspaceMetaMutation({type:'review_evidence_claim',figureId,blockId,
                value:{index,claim:candidate,deleted,sourceFingerprint:projection.figureProof(figure),observation:value('observation'),notes:value('notes')}},context);
            const saved = response?.draft?.figures?.[figureId]?.evidenceBlocks?.find(b=>b.id===blockId)?.knowledge?.[index];
            if (!response?.success || !saved?.editedAt || saved.deleted!==deleted || (!deleted && saved.claim.claimId!==candidate.claimId))
                throw Error('未确认保存，请核对草稿版本及修订数量。');
            const sameDraft = JSON.stringify(mechanismWorkspaceDraft())===JSON.stringify(response.draft) &&
                SciLLM.mechanismDrawingContextKey(context)===SciLLM.mechanismDrawingContextKey(captureFigureWorkspaceEditContext());
            if (!sameDraft && !integrateMechanismChainDraft(response.draft,context)) throw Error('文献已切换，请重新打开确认保存结果。');
            figureExpansionState.set(figureId,true);
            figureEvidenceExpansionState.set(figureId+'::evidence::'+blockId,true);
            figureWorkspaceRenderCoordinator.request(currentWorkspaceSnapshot);
            dialog.close();
            showStatus(deleted?'已撤回，历史可恢复。':'已保存此命题，课题判断保持原样。','success');
        } catch (e) {
            status.textContent=/[\u3400-\u9fff]/u.test(e.message)?e.message:'保存未确认，输入已保留。请核对来源与草稿修订。';
        } finally { pending=false; buttons.forEach(b=>b.disabled=false); }
    }
    const footer = claimElement('footer');
    const save = claimElement('button',record?.deleted?'恢复并核查':'保存并核查','knowledge-save primary');
    save.type='submit';
    if (record && !record.deleted) footer.append(claimAction('撤回本条',()=>persist(true)));
    footer.append(claimAction('取消',()=>dialog.close()),save);
    form.append(status,footer);
    form.addEventListener('submit',e=>{ e.preventDefault(); void persist(false); });
    form.addEventListener('keydown',e=>e.stopPropagation());
    dialog.addEventListener('cancel',e=>{ if (pending) e.preventDefault(); });
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    dialog.append(form);document.body.append(dialog);dialog.showModal();
    controls.get(field)?.focus();
}

// Source URLs come only from the current local library. A result row carries
// an immutable workspace identity, never an address to navigate to.
async function openRelatedFigure(row) {
    try {
        const match = rows=>rows.some(r=>r.id===row.id && r.fingerprint===row.fingerprint &&
            r.generation===row.generation && r.contentHash===row.contentHash);
        if (!match((await BrevessKnowledge.search()).rows)) throw Error('解图已变化，请重新检索。');
        let source;
        for (let page=1; ; page++) {
            const response=await chrome.runtime.sendMessage({type:'LOCAL_READING_LIBRARY_QUERY',
                kind:'articles',page,pageSize:100,scope:'all',query:(row.libraryTitle || row.title).slice(0,100)});
            if (!response?.success) break;
            source=response.data.items.flatMap(item=>item.sourceDocuments || [item])
                .find(doc=>doc.workspaceId===row.workspaceId && doc.workspaceGeneration===row.generation);
            if (source || page>=response.data.pageCount || !response.data.items.length) break;
        }
        const getURL=file=>chrome.runtime.getURL(file);
        const link=source && SciLLM.describeLibrarySource(source,{getURL}).links.find(l=>['local-pdf','offline-html'].includes(l.kind));
        if (!link || !(link.url.startsWith(getURL('offline-reader.html?')) || link.url.startsWith(getURL('pdf-reader.html')))) {
            throw Error('本机原图暂不可用，请在文献总库恢复原件或保存的网页。');
        }
        const tab=await chrome.tabs.create({url:link.url,active:true});
        for (let attempt=0;attempt<30;attempt++) {
            await new Promise(resolve=>setTimeout(resolve,400));
            const live=await chrome.tabs.get(tab.id);
            if (live.url && live.url!==link.url) break;
            const result=await chrome.tabs.sendMessage(tab.id,{action:'getArticleWorkspaceSnapshot'}).catch(()=>null);
            const workspace=result?.snapshot?.localWorkspace;
            if (!workspace?.workspaceId) continue;
            if (workspace.workspaceId!==row.workspaceId || workspace.workspaceGeneration!==row.generation ||
                !match((await BrevessKnowledge.search()).rows)) break;
            const focus=await chrome.tabs.sendMessage(tab.id,{action:'focusArticleWorkspaceSource',
                target:{kind:'figure',figureId:row.figureId}});
            if (focus?.success && focus.focused) return;
            break;
        }
        throw Error('原文已打开，尚未确认图版位置，请核对 '+row.figure+' '+row.panels.join('、'));
    } catch (e) {
        showStatus(/[\u3400-\u9fff]/u.test(e.message)?e.message:'本地来源不可用，请在文献总库核对。','error');
    }
}

function appendEvidenceKnowledge(body, details, figure, block, groupingSource) {
    const library=globalThis.BrevessKnowledge, projection=globalThis.BrevessKnowledgeProjection;
    if (!library || !projection || figure.sourceMismatch) return;
    const container=claimElement('section','','knowledge-block');
    const records=block.knowledge || [];
    const saved=mechanismWorkspaceDraft()?.figures?.[figure.figureId];
    const blockSource=saved?.evidenceBlocks?.find(b=>b.id===block.id);
    const key=blockSource && projection.sourceKey(saved,blockSource);
    const buttons=claimElement('div','','knowledge-actions');
    const related=claimElement('details','','knowledge-related');
    const summary=claimElement('summary','相关研究');
    const matches=claimElement('div');
    related.append(summary,matches);
    const lookup=claimElement('form','','knowledge-search');
    const search=claimElement('input');
    search.type='search'; search.placeholder='在本机按实体、属性或笔记查找'; search.maxLength=180;
    search.setAttribute('aria-label','查找相关研究');
    const submit=claimElement('button','检索');
    submit.type='submit'; lookup.append(search,submit);
    related.insertBefore(lookup,matches);
    const causes={support:'方向一致',oppose:'相反结果',limited:'限定不同',review:'需核对',incomparable:'不可比'};
    let controller;
    async function run(term='') {
        controller?.abort();
        controller=new AbortController();
        const signal=controller.signal;
        summary.textContent='相关研究 · 检索中';
        matches.replaceChildren();
        const context=captureFigureWorkspaceEditContext();
        try {
            const {rows,catalog,errors}=await library.search({text:term,signal});
            if (signal.aborted || !details.isConnected || !isCurrentFigureWorkspaceEditContext(context)) return;
            const paperId=rows.find(r=>r.workspaceId===context.workspaceId)?.paperId;
            const current=records.filter(r=>!r.deleted).map(r=>projection.resolveClaim(r.claim,catalog));
            const candidates=[];
            for (const entry of rows) {
                if (entry.workspaceId===context.workspaceId || entry.paperId===paperId) continue;
                const row = entry.claim && (!entry.claim.from.entityId || !entry.claim.to.entityId)
                    ? {...entry,claim:projection.resolveClaim(entry.claim,catalog)} : entry;
                const same=current.find(c=>c.from.entityId && c.to.entityId &&
                    c.from.entityId===row.claim?.from?.entityId && c.to.entityId===row.claim?.to?.entityId &&
                    c.from.attribute===row.claim.from.attribute && c.to.attribute===row.claim.to.attribute);
                if (!term && !same && !current.some(c=>[c.from,c.to].some(side=>
                    side.entityId && [row.claim?.from?.entityId,row.claim?.to?.entityId].includes(side.entityId)))) continue;
                candidates.push({row,same});
            }
            candidates.sort((a,b)=>Number(!!b.same)-Number(!!a.same));
            const count=new Set(candidates.map(c=>c.row.paperId)).size;
            summary.textContent='相关研究'+(count?' · '+count+' 篇':errors.length?' · 检索未完成':
                current.length||term?' · 暂无本机匹配':' · 按词检索');
            if (errors.length) matches.append(claimElement('p',errors.join(' ')));
            let offset=0;
            const more=claimAction('查看更多',renderPage);
            function renderPage() {
                more.remove();
                for (const {row,same} of candidates.slice(offset,offset+12)) {
                    const card=claimElement('article');
                    const label=[row.figure,row.panels.join('、')].join(' ');
                    const link=claimAction([label,row.title || row.doi || row.pmid].join(' · '),()=>openRelatedFigure(row));
                    link.title='打开本机原文并定位 '+label;
                    const flags=[row.identityConflict?'标识冲突':row.reviewed?'已核查':row.claim && !row.editedAt?'AI 候选待核':'未经核查',
                        same ? causes[library.compare(same,row.claim)] : '相关线索'];
                    if (row.claim && [row.claim.from,row.claim.to].some(side=>
                        claimCatalogMatch(library,side,catalog)?.provisional)) flags.push('实体待核');
                    card.append(link,claimElement('small',flags.join(' · ')));
                    const attribution=[row.authors?.slice(0,3).join('、'),row.journal,row.publicationDate].filter(Boolean).join(' · ');
                    if (attribution) card.append(claimElement('small',attribution));
                    if (row.claim) {
                        card.append(claimElement('p',claimLine(row.claim)));
                        const scope=Object.entries(row.claim.conditions||{}).map(([k,v])=>
                            (claimConditions[k]||k)+' '+v).join(' · ');
                        card.append(claimElement('small',[row.claim.baseline,scope].filter(Boolean).join(' · ')));
                        if (row.claim.boundary) card.append(claimElement('p','证据边界 · '+row.claim.boundary));
                    }
                    if (row.observation) card.append(claimElement('p',row.observation));
                    if (row.notes) card.append(claimElement('p','笔记 · '+row.notes));
                    matches.append(card);
                }
                offset+=12;
                if (offset<candidates.length) matches.append(more);
            }
            renderPage();
        } catch { if (!signal.aborted) summary.textContent='相关研究 · 请重试'; }
    }
    lookup.addEventListener('submit',e=>{ e.preventDefault(); void run(search.value.trim()); });
    details.addEventListener('toggle',()=>{
        if (details.open && records.some(r=>!r.deleted)) void run(search.value.trim());
        else controller?.abort();
    });
    for (const [i,r] of records.entries()) {
        const status=r.deleted?'已撤回':!r.editedAt?'AI 候选待核':(r.sourceKey!==key || r.sourceFingerprint && r.sourceFingerprint!==projection.figureProof(figure))?'依据已变 · 需复核':'已核查';
        const line=claimElement('div','','knowledge-entry');
        const edit=(field='from.name')=>editEvidenceKnowledge(figure,block,i,r,field);
        const c=r.claim;
        line.append(claimElement('small',status));
        if (!r.deleted) {
            const object = (side,field) => {
                const button = claimAction(side.name,()=>edit(field));
                button.title = claimEndpointDetails(side);
                return button;
            };
            line.append(object(c.from,'from.name'),claimAction(
                c.from.attribute+claimChanges[c.from.change]+(c.relation==='association'?' ↔ ':c.relation==='hypothesis'?' ? ':' → ')+
                c.to.attribute+claimChanges[c.to.change],()=>edit('relation')),object(c.to,'to.name'));
            if (c.boundary) line.append(claimElement('p','证据边界 · '+c.boundary));
        }
        if (r.observation) line.append(claimElement('p',r.observation));
        if (r.notes) line.append(claimElement('p','笔记 · '+r.notes));
        container.append(line);
        if (r.history?.length || r.deleted) {
            const history=claimElement('details');
            history.append(claimElement('summary','修订历史'+(r.deleted?' · 可恢复':'')));
            for (const old of [...(r.history||[])].reverse()) {
                const when=old.editedAt ? new Date(old.editedAt).toLocaleString() : '原始提取';
                const restore=claimAction(when+' · '+claimLine(old.claim),()=>editEvidenceKnowledge(figure,block,i,old));
                restore.title=[old.claim.from,old.claim.to].map(s=>[s.name,claimEndpointDetails(s)].filter(Boolean).join(' · ')).join('\n');
                history.append(restore);
                if (old.claim.boundary) history.append(claimElement('p','证据边界 · '+old.claim.boundary));
                if (old.observation) history.append(claimElement('p',old.observation));
                if (old.notes) history.append(claimElement('p',old.notes));
            }
            if (r.deleted) history.append(claimAction('恢复本条',()=>edit()));
            container.append(history);
        }
    }
    if (blockSource && records.length<16) {
        buttons.append(claimAction('＋ 添加命题',()=>editEvidenceKnowledge(figure,block,records.length,null),'knowledge-new'));
    }
    const basis=groupingSource?.groupingBasis;
    if (basis) {
        const audit=claimElement('details');
        audit.append(claimElement('summary','分组依据'));
        for (const field of [basis.rationale,basis.differences,...(basis.panelFacts||[]).map(
            p=>[p.panel,p.design,p.timing,p.endpoint].filter(Boolean).join(' · ')),...(basis.sourceRefs||[]).map(
            ref=>[ref.sourceId,ref.quote].filter(Boolean).join(' · '))]) if (field) audit.append(claimElement('p',field));
        container.append(audit);
    }
    container.append(buttons,related);
    body.append(container);
}
