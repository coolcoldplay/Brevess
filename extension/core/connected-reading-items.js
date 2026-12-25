// Loaded only in the reading document's isolated world. The trusted popup
// must hold an active connected-chat lease before it can reach this module.
(function install() {
'use strict';

// These records are built from the active paper's owners. Only one requested record
// or a small directory page crosses the content-script boundary. No model selects a tab or path.
function connectedReadingRecords(module, job) {
    const records = [];
    const canRemove = removable(job, module);
    const add = (id, label, data, editable = [], change, removal) =>
        records.push({id, label, data, editable, change, removal});
    if (module === 'figures') {
        const collection = buildFigureWorkspaceSnapshot();
        for (const f of collection.figures || []) {
            const fid = f.figureId, title = f.figureLabel || fid;
            const draftRow = collection.draft?.figures?.[fid]?.overview || {};
            const savedAnalysis = {};
            for (const depth of ['standard','deep']) {
                const result = f[depth], partial = f[depth==='standard' ? 'pendingStandard' : 'pendingDeep'];
                const analysis = result || partial;
                if (!analysis) continue;
                savedAnalysis[depth] = {
                    complete: Boolean(result && isCompleteFigureAnalysisResult(result,f,depth)),
                    overviewItem: JSON.stringify([fid,depth]),
                    coreConclusion: analysis.coreConclusion || '',
                    panels: (analysis.panels || []).map(panel => panel.panel)
                };
            }
            add(JSON.stringify([fid]), title, {sourceTitle: f.figureTitle || '', displayName:draftRow.displayName?.value || '',
                note:draftRow.note?.value || '', caption: f.caption, labels: f.panelHints || [], captionPages: f.captionPageNumbers,
                savedAnalysis, standardError: f.standardError, deepError: f.deepError,
                separatePanelFollowups: f.panelFollowupHistories, separatePanelAnalyses: f.panelAnalyses},
                ['displayName','note'], async (field,value,previous) => {
                    await admitArticleWorkspacePersistence();
                    const controller = await ensureFigureWorkspaceDraftController();
                    assertCurrentArticleWorkspaceLifecycle(job.owner);
                    const draft = controller.getDraft(), row = draft.figures[fid];
                    if (!job.active || !row || (row.overview?.[field]?.value || '')!==previous) throw Error('图名或笔记已变化，请重新读取。');
                    const saved = await mutateFigureWorkspaceDraft({type:'set_figure_field',figureId:fid,field,value,expectedRevision:draft.revision});
                    if (saved?.success===false) throw Error(saved.error || '图名或笔记保存失败。');
                    await flushFigureWorkspaceDraft();
                }, canRemove && figureRemoval(f, collection, job));
            for (const depth of ['standard','deep']) {
                const result = f[depth], partial = f[depth === 'deep' ? 'pendingDeep' : 'pendingStandard'];
                const analysis = result || partial;
                if (!analysis) continue;
                const {panels, ...overview} = analysis;
                const name = title + (depth === 'deep' ? ' · 深度' : ' · 标准');
                const update = (panel, field, value, prior) => {
                    const state = ensureFigureWalkthroughState(fid);
                    const current = getFigureAnalysisAtDepth(state, depth);
                    const target = panel ? current?.panels?.find(row => row.panel === panel) : current;
                    if (!target || String(target[field] || '') !== prior) throw Error('图解已更新，请重新读取。');
                    target[field] = value;
                    return updateFigureAnalysisResultEdits(fid, depth, current);
                };
                add(JSON.stringify([fid,depth]), name, {...overview, partial: !result},
                    result ? USER_EDITABLE_FIGURE_FIELDS : [], (k,v,prior) => update('',k,v,prior));
                for (const panel of panels || []) {
                    add(JSON.stringify([fid,depth,panel.panel]), name + ' · Panel ' + panel.panel, panel,
                        result ? USER_EDITABLE_PANEL_FIELDS : [], (k,v,prior) => update(panel.panel,k,v,prior));
                }
            }
        }
    } else if (module === 'highlights') {
        const manual = currentManualDocument?.record?.annotations || [];
        const covered = new Set();
        for (const item of manual) {
            if (covered.has(item.annotationId)) continue;
            const members = canRemove && item.selectionGroupId ? SciLLM.selectionGroupMembers(manual, item) : [item];
            for (const member of members) covered.add(member.annotationId);
            const grouped = members.length > 1;
            add('annotation:'+item.annotationId, item.quote?.slice(0,70), {quote:grouped ? members.map(a=>a.quote).join('\n') : item.quote,
                ...(grouped ? {memberCount:members.length,notes:members.map(a=>a.note || '')} : {}), category:item.categorySnapshot?.name,
                section:item.sectionTitle, note:item.note || '',categoryId:item.categoryId || '',
                categories:currentManualCategories.map(({categoryId,name})=>({categoryId,name}))}, grouped ? [] : ['note','categoryId'], async (field,value) => {
                const category=field==='categoryId' ? manualCategoryById(value) : null;
                if (field==='categoryId' && !category) throw Error('请选择目录中已有的高亮类别。');
                const change=category ? {categoryId:category.categoryId,categorySnapshot:{name:category.name,color:category.color}} : {note:value};
                const updated = await saveManualAnnotation({...item,...change}, {expectedUpdatedAt:item.updatedAt});
                if (!updated) throw Error('高亮已变化，请重新读取。');
            }, canRemove && annotationRemoval(members, job));
        }
        for (const item of collectPageHighlightOccurrences(getCanonicalArticleSnapshot().structure)) {
            if (covered.has(item.annotationId)) continue;
            add(JSON.stringify([item.highlightId,item.categoryId]), item.categoryName || '高亮', item);
        }
    } else if (module === 'abbreviations') {
        for (const item of getPublicArticleAbbreviationSnapshot().entries) {
            add(JSON.stringify([item.abbreviation || '',item.fullName]), item.abbreviation || item.fullName, {abbreviation:item.abbreviation, fullName:item.fullName,
                meaningZh:item.meaningZh || '', definitionZh:item.definitionZh || '', source:item.source, paragraphId:item.paragraphId},
                ['meaningZh','definitionZh'], (key,value,prior) => updateCurrentArticleAbbreviationTranslations(
                    [{abbreviation:item.abbreviation,fullName:item.fullName,[key]:value}],
                    {expectedDocumentHash:getCanonicalArticleSnapshot().documentHash, requirePrevious:{abbreviation:item.abbreviation,fullName:item.fullName,key,value:prior}, localToArticle:true}));
        }
    } else if (module === 'translations') {
        for (const row of captureCurrentBodyTranslations()?.translations || []) {
            add(row.sourceKey, row.sourceText.slice(0,76), {sourceText:row.sourceText, translatedText:row.translatedText,
                sourceLanguage:row.sourceLanguage, targetLanguage:row.targetLanguage, partial:row.partial===true},
                ['translatedText'], (_,value,prior) => globalThis.__brevessBilingualTranslation.editSavedTranslation(
                    row.sourceKey, row.sourceText, prior, value));
        }
    } else if (module === 'chat') {
        for (const turn of articleChatState.turns) {
            if (turn === job.turn) continue;
            const presentation = publicArticleChatTurn(turn);
            add(turn.turnId, turn.question, {question:presentation.question, status:presentation.status, answer:presentation.answerBlocks,
                summary:presentation.summary, error:presentation.error, correction:turn.readerCorrection || ''},
                turn.status === 'completed' ? ['correction'] : [], async (_,value) => {
                    if (articleChatMutationLocks.has(turn.turnId)) throw Error('这条问答正在更新。');
                    articleChatMutationLocks.add(turn.turnId);
                    try {
                        const updated={...turn,readerCorrection:value,updatedAt:Date.now()};
                        await persistArticleChatCheckpoint(updated, {force:true, requireTurnSave:true,indexState:articleChatIndexStateWithStagedTurn(updated)});
                        assertCurrentArticleWorkspaceLifecycle(job.owner);
                        Object.assign(turn,updated);
                        notifyArticleChatStateChanged('turn_updated',turn);scheduleCurrentArticleArchiveSave();
                    } finally {articleChatMutationLocks.delete(turn.turnId);}
                });
        }
    } else throw Error('未知的阅读模块。');
    return records;
}


async function dispatch(request,job) {
    if (request.remove && (request.action !== 'getConnectedReadingItem' || request.edit !== true ||
        request.remove !== true || !removable(job,request.module))) throw Error('本轮未授权删除该条目。');
    const records=connectedReadingRecords(request.module,job);
    if (request.action==='listConnectedReadingItems') {
        const offset=Number.isSafeInteger(request.offset) && request.offset>=0 ? request.offset : 0;
        return {success:true,total:records.length,items:records.slice(offset,offset+20).map(row=>({id:row.id,label:String(row.label||'').slice(0,120),editable:row.editable,...(row.removal ? {deletable:true} : {})}))};
    }
    const matches=records.filter(row=>row.id===request.item);
    if (matches.length!==1) throw Error('未找到唯一的阅读条目，请重新列出目录。');
    const row=matches[0];
    if (request.remove === true) return removeItem(request, job, row);
    if (!request.edit) return {success:true,label:row.label,data:row.data,editable:row.editable,
        ...(row.removal ? bindRevision(request,job,row) : {})};
    if (job.moduleMode!=='edit' || removable(job,request.module) || !row.editable.includes(request.field) || typeof request.value!=='string' ||
        !request.value.trim() || request.value.length>6000 || String(row.data[request.field]||'')!==request.previous)
        throw Error('字段不可写或原值已变化，请重新读取。');
    const saved = await row.change(request.field,request.value,request.previous);
    return {success:true,item:request.module==='translations' && saved?.sourceKey || row.id};
}

function removable(job, module) {
    return job.active && job.moduleMode === 'edit' && ['figures', 'highlights'].includes(module) &&
        job.writableModules?.includes(module) &&
        SciLLM.articleChatModuleAccess?.(job.turn.question)?.removable?.includes(module);
}

function assertLease(job, module) {
    if (!removable(job, module) || job.owner !== articleWorkspaceLifecycleGeneration ||
        job.paperKey !== connectedReadingPaperKey() || job.turn.turnId !== articleChatState.activeTurnId ||
        (globalThis.BrevessPageAccess && globalThis.BrevessPageAccess.mode !== 'normal')) {
        throw Error('论文或问答已切换，请重新读取。');
    }
}

// The nonce is local to this turn, module and exact item. Only the nonce crosses
// the channel. Compare the full local version again after any queued mutation.
function bindRevision(request, job, row) {
    job.deleteVersions ||= new Map();
    const key = JSON.stringify([request.module, row.id]);
    const version = row.removal.stamp();
    let receipt = job.deleteVersions.get(key);
    if (!receipt || receipt.version !== version) {
        receipt = {version, token:crypto.randomUUID?.() ?? globalThis.BrevessDocumentUuid()};
        job.deleteVersions.set(key, receipt);
    }
    return {deletable:true, deleteRevision:receipt.token};
}

async function removeItem(request, job, row) {
    assertLease(job, request.module);
    const key = JSON.stringify([request.module, row.id]);
    const receipt = job.deleteVersions?.get(key);
    if (!receipt || !row.removal || receipt.token !== request.deleteRevision ||
        receipt.version !== row.removal.stamp()) throw Error('删除目标已变化，请重新读取并确认。');
    job.deleteVersions.delete(key);
    await row.removal.commit(receipt.version);
    assertLease(job, request.module);
    return {success:true,item:row.id,deleted:true};
}

function annotationRemoval(members, job) {
    const documentId = currentManualDocument?.documentId;
    if (!documentId || !members.length || members.some(a => !a.annotationId || !a.updatedAt ||
        a.categoryId === null || ['llm','regex'].includes(a.sourceType))) return null;
    const versions = members.map(row => ({id:row.annotationId,version:row.updatedAt}));
    const stamp = () => JSON.stringify([documentId, versions, members.map(a =>
        [a.quote,a.note,a.categoryId,a.categorySnapshot,a.blockFingerprint,a.startOffset,a.endOffset,a.selectionGroupId])]);
    return {stamp, async commit() {
        assertLease(job, 'highlights');
        if (documentId !== currentManualDocument?.documentId || manualPreparePromise ||
            sendManualMessage.restorePendingOperations || llmOperationState.active ||
            document.querySelector('#sci-highlight-context-popover textarea, #sci-manual-toolbar textarea') ||
            versions.some(v => manualAnnotationDrafts.has(manualAnnotationDraftKey(documentId, v.id)))) {
            throw Error('标注正在读取、编辑或保存，请稍后再试。');
        }
        // One multi-paragraph selection is one document-store mutation. The
        // store rejects the entire write if even a sibling's version changed.
        const first = versions[0];
        const deleted = await sendManualMessage({type:'ANNOTATION_DELETE', documentId, annotationId:first.id,
            expectedUpdatedAt:first.version, selectionMembers:versions});
        const {record} = await sendManualMessage({type:'DOCUMENT_GET', documentId});
        if (!record || record.documentId !== documentId || !Array.isArray(record.annotations) ||
            !deleted?.record || record.revision < deleted.record.revision ||
            versions.some(v => record.annotations.some(row => row.annotationId === v.id))) {
            throw Error('未能确认标注删除结果，请刷新后核对。');
        }
        if (documentId !== currentManualDocument?.documentId || job.owner !== articleWorkspaceLifecycleGeneration ||
            job.paperKey !== connectedReadingPaperKey()) throw Error('论文或问答已切换，请重新读取。');
        updateCurrentManualRecord(record);
        restoreManualAnnotations(currentManualDocument.record.annotations);
        scheduleCurrentArticleArchiveSave();
    }};
}

function figureRemoval(figure, collection, job) {
    const id = figure.figureId;
    const draft = collection.draft;
    const results = [figure.modelStandard || figure.standard, figure.modelDeep || figure.deep,
        figure.pendingStandard, figure.pendingDeep];
    if (!id || !Number.isSafeInteger(draft?.revision) || (!results.some(Boolean) &&
        !Object.keys(figure.panelAnalyses || {}).length && !SciLLM.figureDraftHasModelResults?.(draft.figures?.[id]))) return null;
    const target = {figureId:id,clearedAt:figure.analysisClearedAt || 0,
        operations:results.map(row => row?.operationId || '')};
    const workspace = currentArticleWorkspace;
    if (!workspace?.workspaceId) return null;
    const workspaceTarget = {workspaceId:workspace.workspaceId,workspaceGeneration:workspace.workspaceGeneration,
        contentHash:workspace.contentHash || workspace.revision,canonicalUrl:workspace.canonicalUrl};
    const stamp = () => JSON.stringify([workspaceTarget, target, draft.revision, figure.sourceMaterialId, figure.identityRevision,
        figure.caption, results, figure.panelAnalyses, figure.manualEdits, draft.figures?.[id]]);
    return {stamp, async commit(expected) {
        const guard = () => assertLease(job, 'figures');
        const run = async () => {
            guard();
            if (hasUnsavedFigureAnnotations() || figureWorkspaceDraftDirty ||
                figureWorkspaceDraftController?.isDirty() || mutateFigureWorkspaceDraft.restorePendingOperations ||
                figureAnalysisPromise || figureDepthAnalysisPromise || crossFigureLogicRuntime ||
                document.querySelector('.sci-figure-walkthrough textarea')) {
                throw Error('请先结束当前解图任务或完成编辑。');
            }
            const latest = buildFigureWorkspaceSnapshot();
            const found = latest.figures.filter(f => f.figureId === id);
            if (found.length !== 1 || figureRemoval(found[0], latest, job)?.stamp() !== expected) {
                throw Error('删除目标已变化，请重新读取并确认。');
            }
            // Only the whole-figure analysis is disposable. The shared clear
            // operation owns the draft, replicas and cross-figure invalidation.
            await clearFigureAnalysisResults({workspaceTarget,workspaceLifecycle:job.owner,
                expectedRevision:draft.revision,targets:[target]}, guard);
            guard();
            const saved = await getWorkspaceAssetCheckpoint('figures/inventory.json', {workspace});
            const rows = saved?.content?.figures?.filter(f => f.figureId === id) || [];
            if (rows.length !== 1 || !(rows[0].analysisClearedAt > target.clearedAt) ||
                clearableFigureAnalysisFields.some(key => rows[0][key] != null) ||
                SciLLM.figureDraftHasModelResults?.(figureWorkspaceDraftController?.getDraft()?.figures?.[id])) {
                throw Error('未能确认解图删除结果，请刷新后核对。');
            }
        };
        const written = figureInventoryMutationTail.then(run, run);
        figureInventoryMutationTail = written.catch(() => undefined);
        await written;
    }};
}

globalThis.SciLLM.connectedReadingItems = Object.freeze({dispatch});
})();
