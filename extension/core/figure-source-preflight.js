(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  Object.assign(root.SciLLM ||= {}, api);
})(globalThis, function () {
  'use strict';
  // A web reader may run outside a secure context. The panel owns its initial
  // snapshot. Both worlds must verify the final inventory and durable receipt.
  function createFigureSourcePreflight({SciLLM, createWriteId, useInitialSnapshot = false}) {
    function createFigureSourceJournalBridge({ target: sourceTarget, sendMessage, assertCurrent }) {
        const target = structuredClone(sourceTarget);
        const stable = value => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
            ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
        const unknown = cause => Object.assign(new Error('来源保存结果待核验；请双击“核验/恢复来源”，确认前不会重复保存。'), {
            code: 'WRITE_OUTCOME_UNKNOWN', reasonCode: 'SOURCE_WRITE_RECEIPT_UNCONFIRMED', retryable: false, cause });
        const query = async (entry, type = 'ARTICLE_WORKSPACE_FIGURE_SOURCE_WRITE_STATUS', acknowledge = false) => {
            assertCurrent();
            const response = await figureBulkAwaitRead(sendMessage({ type, workspaceId: target.workspaceId,
                workspaceGeneration: target.workspaceGeneration, target, relativePath: entry.message.relativePath,
                contentHash: entry.message.contentHash, ...(entry.writeId ? { figureSourceWriteId: entry.writeId } : {}),
                ...(acknowledge ? { acknowledge: true } : {}) }), null, { timeoutMs: 30000 });
            assertCurrent();
            return response;
        };
        const matches = (entry, response) => {
            const data = response?.data, receipt = data?.figureSourceWriteReceipt;
            return response?.success === true && receipt?.relativePath === entry.message.relativePath &&
                receipt.workspaceGeneration === target.workspaceGeneration &&
                (!entry.writeId || data.figureSourceWriteId === entry.writeId) &&
                receipt.writeId === data.figureSourceWriteId && /^figure-source-write-[A-Za-z0-9-]{8,100}$/.test(receipt.writeId);
        };
        const confirmed = (entry, response) => matches(entry, response) && response.data.confirmed === true &&
            response.data.saved === true && response.data.directoryPersisted === true &&
            ['committed', 'acknowledged'].includes(response.data.figureSourceWriteReceipt.status) &&
            response.data.asset?.relativePath === entry.message.relativePath &&
            Number.isSafeInteger(response.data.asset.revision) && response.data.asset.revision >= 1 &&
            response.data.asset.contentHash === entry.message.contentHash &&
            response.data.asset.revision === response.data.figureSourceWriteReceipt.committedRevision &&
            response.data.asset.contentHash === response.data.figureSourceWriteReceipt.committedContentHash;
        const confirmAndAck = async (entry, response) => {
            if (!confirmed(entry, response)) return null;
            entry.writeId = response.data.figureSourceWriteId;
            const read = await figureBulkAwaitRead(sendMessage({ type: 'ARTICLE_WORKSPACE_GET_ASSET', target,
                workspaceId: target.workspaceId, workspaceGeneration: target.workspaceGeneration,
                relativePath: entry.message.relativePath }), null, { timeoutMs: 15000 });
            assertCurrent();
            const asset = read?.data?.asset;
            if (read?.success !== true || read.data.workspaceGeneration !== target.workspaceGeneration || !asset || asset.revision !== response.data.asset.revision ||
                asset.contentHash !== entry.message.contentHash || stable(asset.content) !== entry.content) return null;
            const acknowledged = await query(entry, 'ARTICLE_WORKSPACE_FIGURE_SOURCE_WRITE_STATUS', true);
            if (!confirmed(entry, acknowledged) || acknowledged.data.asset.revision !== asset.revision ||
                acknowledged.data.figureSourceWriteReceipt.status !== 'acknowledged') return null;
            return acknowledged;
        };
        return {
            async save(message, entry) {
                entry.journalSourceWrite = true;
                entry.message = structuredClone(message);
                entry.content = stable(message.content);
                try {
                    const existing = await query(entry);
                    if (existing?.success === true) {
                        if (!matches(entry, existing)) throw unknown();
                        entry.writeId = existing.data.figureSourceWriteId;
                        entry.journalObserved = true;
                        const recovered = await confirmAndAck(entry, existing);
                        if (recovered) return recovered;
                        if (existing.data.figureSourceWriteReceipt.status !== 'fenced') throw unknown();
                        // Only an already persisted local fence permits a new write on this path.
                        entry.writeId = null;
                    } else if (existing?.error?.code !== 'FIGURE_SOURCE_WRITE_NOT_FOUND') throw unknown();
                    assertCurrent();
                    entry.writeId = 'figure-source-write-' + createWriteId();
                    entry.message.figureSourceWriteId = entry.writeId;
                    entry.dispatched = true;
                    let response;
                    try { response = await figureBulkAwaitRead(sendMessage(entry.message), null, { timeoutMs: 30000, mutation: true }); }
                    catch (_) { /* A lost callback is resolved only by independent journal evidence below. */ }
                    if (response?.success === false && response.data == null &&
                        !response.error?.writeOutcomeUnknown && !response.error?.cleanupPending &&
                        ['ASSET_REVISION_CONFLICT', 'ASSET_HASH_CONFLICT', 'FIGURE_SOURCE_BASE_CONFLICT'].includes(response.error?.code)) {
                        throw Object.assign(new Error(response.error.message || response.error.code), {
                            code: response.error.code, sourceConflict: true, retryable: false });
                    }
                    const status = await query(entry);
                    const verified = await confirmAndAck(entry, status);
                    if (!verified) throw unknown();
                    return verified;
                } catch (error) {
                    if (error?.sourceConflict === true) throw error;
                    throw unknown(error);
                }
            },
            async reconcile(entry, { explicitRecovery = false } = {}) {
                let response = await query(entry);
                if (!matches(entry, response)) return false; // Absence never proves a dispatched write was unwritten.
                entry.writeId ||= response.data.figureSourceWriteId;
                if (response.data.figureSourceWriteReceipt.status === 'fenced') return true;
                if (explicitRecovery && response.data.figureSourceWriteReceipt.status === 'intent') {
                    response = await query(entry, 'ARTICLE_WORKSPACE_FIGURE_SOURCE_WRITE_FENCE');
                    if (matches(entry, response) && response.data.status === 'fenced' && response.data.unwritten === true) return true;
                }
                return Boolean(await confirmAndAck(entry, response));
            }
        };
    }

    function figureBulkSourceError(detail = '') {
        return Object.assign(new Error('补充来源尚未准备完整，已保存结果保留。' + detail),
            { code: 'FIGURE_SOURCE_PREPARATION_REQUIRED' });
    }

    function figureBulkDeclaredPdfMaterials(materials = [], options = {}) {
        const byId = new Map();
        for (const material of materials) {
            // Known Word sources cannot be certified by the native PDF-only proof.
            // Query values do not identify the attachment format.
            if (/^(?:docx?|word)$/i.test(String(material?.sourceFormat || '')) ||
                /\.docx?$/i.test(String(material?.url || '').split(/[?#]/u)[0])) {
                if (!options.allowDocx) throw figureBulkSourceError('已声明的 Word 补充附件尚未具备逐图来源证明，请先准备该附件。');
            }
            // Opaque discovered attachments include publisher PDF wrapper pages.
            if (!['pdf', 'attachment'].includes(material?.kind) && material?.sourceMode !== 'pdf' &&
                !material?.sourceWrapper && !(options.allowDocx && (/^(?:docx?|word)$/i.test(String(material?.sourceFormat || '')) ||
                /\.docx?$/i.test(String(material?.url || '').split(/[?#]/u)[0])))) continue;
            if (!material.materialId || !material.url) throw figureBulkSourceError('补充材料缺少来源标识。');
            const prior = byId.get(material.materialId);
            if (prior && prior.url !== material.url) throw figureBulkSourceError('补充材料来源发生冲突。');
            byId.set(material.materialId, Object.freeze({ ...material }));
        }
        return [...byId.values()];
    }

    function figureBulkAwaitRead(promise, signal, { timeoutMs = 30000, mutation = false } = {}) {
        return new Promise((resolve, reject) => {
            let timer = null;
            const cleanup = () => { if (timer !== null) clearTimeout(timer); signal?.removeEventListener('abort', abort); };
            const finish = (handler, value) => { cleanup(); handler(value); };
            const abort = () => finish(reject, Object.assign(new Error('来源准备已停止'), { code: 'CANCELLED' }));
            if (timeoutMs > 0) timer = setTimeout(() => finish(reject, Object.assign(new Error('来源读取超过等待上限'), {
                code: 'FIGURE_SOURCE_TIMEOUT', reasonCode: mutation ? 'SOURCE_WRITE_RECEIPT_TIMEOUT' : 'SOURCE_READ_TIMEOUT', retryable: true })), timeoutMs);
            if (signal?.aborted) abort();
            else signal?.addEventListener('abort', abort, { once: true });
            // Retain both handlers so a late rejected reply is drained after timeout.
            Promise.resolve(promise).then(value => finish(resolve, value), error => finish(reject, error));
        });
    }

    async function figureBulkReadAuxiliarySource(material, target, dependencies) {
        const { assertCurrent, signal, sendMessage } = dependencies;
        const check = () => { if (signal?.aborted) throw Object.assign(new Error('来源准备已停止'), { code: 'CANCELLED' }); assertCurrent(); };
        const relativePath = SciLLM.supplementalFigureAssetPath(material.materialId);
        const read = async () => {
            check();
            const response = await figureBulkAwaitRead(sendMessage({ type: 'ARTICLE_WORKSPACE_GET_ASSET',
                workspaceId: target.workspaceId, workspaceGeneration: target.workspaceGeneration, relativePath, target }), signal);
            check();
            if (!response?.success) throw figureBulkSourceError('补充附件检查记录无法读取。');
            return response.data?.asset;
        };
        const stored = await read(), asset = stored?.content;
        if (!asset?.sourceInspection && !asset?.sourceWrapper) return null;
        if (!Number.isSafeInteger(stored.revision) || stored.revision < 1 || !stored.contentHash ||
            asset.materialId !== material.materialId || asset.sourceUrl !== material.url ||
            asset.parentWorkspaceId !== target.workspaceId || asset.parentWorkspaceGeneration !== target.workspaceGeneration ||
            asset.parentCanonicalUrl !== target.canonicalUrl || asset.parentDocumentHash !== target.documentHash)
            throw figureBulkSourceError('附件检查记录不属于当前论文。');
        let projected = SciLLM.projectSupplementalDocxNoFigureMaterial(material, asset, target);
        if (!projected && asset.sourceWrapper) {
            const wrapper = asset.sourceWrapper;
            if (wrapper.parentWorkspaceId !== target.workspaceId || wrapper.parentWorkspaceGeneration !== target.workspaceGeneration ||
                wrapper.parentCanonicalUrl !== target.canonicalUrl || wrapper.parentDocumentHash !== target.documentHash)
                throw figureBulkSourceError('附件下载页归属已变化。');
            try { projected = SciLLM.projectSupplementalJciWrapperMaterial(material, wrapper, target); }
            catch (_) { throw figureBulkSourceError('附件下载页检查记录未通过核验。'); }
            if (!['xlsx','csv'].includes(projected.sourceFormat) || !Array.isArray(asset.figures) || asset.figures.length) return null;
        }
        if (!projected) return null;
        // GET_ASSET reads the database. Force the existing mirror/readback path so a
        // previous directory failure cannot turn into a cache success on retry.
        check();
        const flushed = await figureBulkAwaitRead(sendMessage({ type: 'ARTICLE_WORKSPACE_SAVE_ASSET',
            workspaceId: target.workspaceId, workspaceGeneration: target.workspaceGeneration, relativePath, target,
            content: asset, expectedRevision: stored.revision, expectedContentHash: stored.contentHash,
            contentHash: stored.contentHash, requireDirectoryPersistence: true }), signal, { mutation: true });
        check();
        if (flushed?.success !== true || flushed.data?.saved !== true || flushed.data.directoryPersisted !== true ||
            flushed.data.asset?.relativePath !== relativePath) throw figureBulkSourceError('附件检查记录尚未保存到本地目录。');
        const after = await read();
        if (after?.revision !== flushed.data.asset.revision || after?.contentHash !== flushed.data.asset.contentHash ||
            JSON.stringify(after?.content) !== JSON.stringify(asset))
            throw figureBulkSourceError('附件检查记录在核验时发生变化。');
        return { materialId: material.materialId, sourceUrl: material.url, figureIds: [],
            projectedMaterial: projected, relativePath, revision: after.revision, contentHash: after.contentHash,
            sourceFormat: projected.sourceFormat, complete: true };
    }

    async function figureBulkReadNativeSource(material, target, dependencies) {
        const { assertCurrent, signal, sendMessage } = dependencies;
        const check = () => { if (signal?.aborted) throw Object.assign(new Error('来源准备已停止'), { code: 'CANCELLED' }); assertCurrent(); };
        check();
        const relativePath = SciLLM.supplementalFigureAssetPath(material.materialId);
        const getAsset = async () => {
            check();
            const response = await figureBulkAwaitRead(sendMessage({ type: 'ARTICLE_WORKSPACE_GET_ASSET',
                workspaceId: target.workspaceId, workspaceGeneration: target.workspaceGeneration, relativePath, target }), signal);
            check();
            if (!response?.success) throw figureBulkSourceError(response?.error?.message || '无法读取补充目录。');
            return response.data?.asset || null;
        };
        const stored = await getAsset();
        const asset = stored?.content;
        if (asset?.sourceFormat === 'docx' && asset.docxFigureManifest) {
            if (!Number.isSafeInteger(stored.revision) || stored.revision < 1 || !stored.contentHash)
                throw figureBulkSourceError('DOCX 保存身份未确认。');
            SciLLM.validateSupplementalDocxFigureAsset(asset,material,target);check();
            const flushed=await figureBulkAwaitRead(sendMessage({type:'ARTICLE_WORKSPACE_SAVE_ASSET',
                workspaceId:target.workspaceId,workspaceGeneration:target.workspaceGeneration,relativePath,target,
                content:asset,expectedRevision:stored.revision,expectedContentHash:stored.contentHash,
                contentHash:stored.contentHash,requireDirectoryPersistence:true}),signal,{mutation:true});check();
            if(flushed?.success!==true || flushed.data?.saved!==true || flushed.data.directoryPersisted!==true ||
                flushed.data.asset?.relativePath!==relativePath)throw figureBulkSourceError('DOCX 目录尚未完成本地保存。');
            const directoryStored=await getAsset();
            if(directoryStored?.revision!==flushed.data.asset.revision || directoryStored?.contentHash!==flushed.data.asset.contentHash ||
                JSON.stringify(directoryStored?.content)!==JSON.stringify(asset))throw figureBulkSourceError('DOCX 目录在保存核验时发生变化。');
            const proof=await SciLLM.verifySupplementalDocxFigureAsset(directoryStored.content,material,target,async image=>{
                check();const response=await figureBulkAwaitRead(sendMessage({type:'ARTICLE_WORKSPACE_GET_BINARY_ASSET',
                    workspaceId:target.workspaceId,workspaceGeneration:target.workspaceGeneration,target,
                    relativePath:image.relativePath,mimeType:image.mimeType}),signal);check();
                if(response?.success!==true)throw figureBulkSourceError('DOCX 原图读取失败。');return response.data;
            },check);
            const after=await getAsset();
            if(after?.revision!==directoryStored.revision || after?.contentHash!==directoryStored.contentHash ||
                JSON.stringify(after?.content)!==JSON.stringify(directoryStored.content))
                throw figureBulkSourceError('DOCX 目录在核验期间发生变化。');
            return {...proof,figureIds:asset.figures.map(f=>SciLLM.normalizeSupplementalFigure(f,asset).figureId)};
        }
        const manifest = asset?.parsedDocument?.pdfFigureManifest;
        if (!manifest || manifest.source !== 'pdffigures2') return null;
        if (!Number.isSafeInteger(stored.revision) || stored.revision < 1 || typeof stored.contentHash !== 'string' || !stored.contentHash) {
            throw figureBulkSourceError('补充目录保存身份未确认。');
        }
        if (asset.materialId !== material.materialId || asset.sourceUrl !== material.url ||
            asset.parentWorkspaceId !== target.workspaceId || asset.parentWorkspaceGeneration !== target.workspaceGeneration ||
            asset.parentCanonicalUrl !== target.canonicalUrl || (asset.parentDocumentHash || '') !== (target.documentHash || '')) {
            throw Object.assign(figureBulkSourceError('补充目录不属于当前论文。'), { sourceConflict: true });
        }
        // Existing source fingerprints must agree even for an incomplete manifest.
        const knownFingerprint = String(manifest.documentFingerprint || '').replace(/^sha256:/, '');
        if (knownFingerprint && (!/^[a-f0-9]{64}$/.test(knownFingerprint) || asset.parsedDocument.originalDocumentHash &&
            String(asset.parsedDocument.originalDocumentHash).replace(/^sha256:/, '') !== knownFingerprint))
            throw Object.assign(figureBulkSourceError('补充 PDF 原始文件指纹未确认。'), { sourceConflict: true });
        // The native manifest completion state is ready; the parent image count is conservative.
        // Verified cached bytes do not override pending/partial/cancelled/error parsing state.
        if (manifest.status !== 'ready' || manifest.error != null) {
            throw Object.assign(figureBulkSourceError('补充 PDF 解析尚未完成或存在解析错误。'), { retryableSource: true, sourceReason: 'incomplete-manifest', sourceState: manifest.status });
        }
        if (!Array.isArray(manifest.figures) || !manifest.figures.length || manifest.figures.length > 300) {
            throw Object.assign(figureBulkSourceError('补充图目录仍不完整。'), { retryableSource: true, sourceReason: Array.isArray(manifest.figures) && !manifest.figures.length ? 'zero-figures' : 'incomplete-manifest' });
        }
        const sourceSha256 = String(manifest.documentFingerprint || '').replace(/^sha256:/, '');
        if (!/^[a-f0-9]{64}$/.test(sourceSha256) || asset.parsedDocument.originalDocumentHash &&
            String(asset.parsedDocument.originalDocumentHash).replace(/^sha256:/, '') !== sourceSha256)
            throw Object.assign(figureBulkSourceError('补充 PDF 原始文件指纹未确认。'), { sourceConflict: true });
        const expected = new Map(), keys = new Set(), figureIds = [];
        for (const entry of SciLLM.supplementalPdfSourceImageEntries(manifest)) {
            const path = String(entry?.image?.workspacePath || ''), hash = String(entry?.image?.sha256 || '').toLowerCase();
            if (!/^pdf\/figures\/supplemental\/[^/]+\.(?:png|jpe?g|webp)$/i.test(path) || path.includes('\\') ||
                path.includes('..') || !/^[a-f0-9]{64}$/.test(hash) || expected.has(path) && expected.get(path) !== hash) {
                throw Object.assign(figureBulkSourceError('补充图片清单发生冲突。'), { sourceConflict: true });
            }
            expected.set(path, hash);
        }
        for (const entry of SciLLM.supplementalPdfLogicalEntries(manifest)) {
            const key = SciLLM.supplementalFigureKey(entry.figureLabel || entry.label || entry.name || entry.figureId);
            const source = SciLLM.matchSupplementalPdfInventoryEntry(asset, entry);
            if (!key || keys.has(key) || typeof source?.caption !== 'string' || !source.caption.trim()) {
                throw figureBulkSourceError('补充图注与图像未能逐项对应。');
            }
            keys.add(key);
            const normalized = SciLLM.normalizeSupplementalFigure(source, asset);
            if (!normalized?.figureId) throw figureBulkSourceError('补充 Figure 身份未确认。');
            figureIds.push(normalized.figureId);
        }
        const verifiedAssets = [];
        for (const [path, hash] of expected) {
            check();
            const response = await figureBulkAwaitRead(sendMessage({ type: 'ARTICLE_WORKSPACE_GET_BINARY_ASSET',
                workspaceId: target.workspaceId, workspaceGeneration: target.workspaceGeneration,
                relativePath: path, mimeType: 'image/png', target }), signal);
            check();
            const data = response?.data;
            const match = /^data:image\/(?:png|jpeg|webp);base64,([a-z0-9+/=]+)$/i.exec(String(data?.dataUrl || ''));
            if (!response?.success || !data?.found || data.relativePath !== path || String(data.sha256 || '').toLowerCase() !== hash || !match) {
                throw Object.assign(figureBulkSourceError('补充图片尚未在当前论文目录中核实。'), { retryableSource: !data?.found, sourceConflict: data?.found === true });
            }
            const bytes = Uint8Array.from(atob(match[1]), character => character.charCodeAt(0));
            const digest = typeof SciLLM.sha256FigureBytes === 'function'
                ? await SciLLM.sha256FigureBytes(bytes)
                : Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(value=>value.toString(16).padStart(2,'0')).join('');
            if (!bytes.byteLength || digest !== hash) throw Object.assign(figureBulkSourceError('补充图片字节校验未通过。'), { sourceConflict: true });
            check();
            verifiedAssets.push({ relativePath: path, sha256: hash, byteLength: bytes.byteLength, verified: true });
        }
        const after = await getAsset();
        if (after?.revision !== stored.revision || after?.contentHash !== stored.contentHash) throw Object.assign(figureBulkSourceError('补充目录在核验期间发生变化。'), { sourceConflict: true });
        const proof = { materialId: material.materialId, sourceUrl: material.url, sourceSha256, figureIds,
            sourceImagePersistence: { complete: true, workspaceId: target.workspaceId,
                workspaceGeneration: target.workspaceGeneration, canonicalUrl: target.canonicalUrl,
                documentHash: target.documentHash || '', verifiedAssets } };
        // Derive PDF completeness from this read of every image, never an old inspection flag.
        const inspection = SciLLM.supplementalMaterialInspectionFromAsset(material, { ...asset, sourceInspection: undefined }, target, proof);
        if (!inspection) throw figureBulkSourceError('补充 PDF 图目录与当前来源证明不一致。');
        return { ...proof, inspection };
    }

    function figureBulkRequireImportReceipt(result, target, expected) {
        const proof = result?.sourceImagePersistence;
        // needsAttention covers the entire parent, including materials not yet imported.
        // This receipt certifies only this material; final coverage is checked after the loop.
        if (result?.stage !== 'complete' || result.cancelled || proof?.complete !== true ||
            proof.workspaceId !== target.workspaceId || proof.workspaceGeneration !== target.workspaceGeneration ||
            proof.canonicalUrl !== target.canonicalUrl || (proof.documentHash || '') !== (target.documentHash || '') ||
            !Array.isArray(proof.verifiedAssets) || expected.sourceImagePersistence.verifiedAssets.some(required =>
                !proof.verifiedAssets.some(actual => actual?.relativePath === required.relativePath &&
                    String(actual.sha256 || '').toLowerCase() === required.sha256 && actual.verified === true &&
                    Number.isSafeInteger(actual.byteLength) && actual.byteLength === required.byteLength))) {
            throw figureBulkSourceError('补充导入尚未取得完整保存回执。');
        }
    }

    async function prepareFigureBulkSourcePreflight(context, options = {}) {
        const { target, assertCurrent, signal, sendMessage, readSnapshot, importMaterial } = context;
        const check = () => { if (signal?.aborted) throw Object.assign(new Error('来源准备已停止'), { code: 'CANCELLED' }); assertCurrent(); };
        const wait = promise => figureBulkAwaitRead(promise, signal, { timeoutMs: 120000 });
        check();
        let snapshot = (useInitialSnapshot && context.initialSnapshot) || await wait(readSnapshot()); check();
        const initialMaterials = figureBulkDeclaredPdfMaterials(snapshot?.figures?.supplemental?.materials || [], { allowDocx: true });
        const materialsKey = values => JSON.stringify(values.map(m => [m.materialId, m.url]));
        if (options.expectedDeclaredSources && materialsKey(initialMaterials) !== materialsKey(options.expectedDeclaredSources))
            throw figureBulkSourceError('已声明补充来源发生变化。');
        const deferredSource = id => options.deferSourceWork === true ||
            Array.isArray(options.recoveryMaterialIds) && !options.recoveryMaterialIds.includes(id);
        const initialInventory = snapshot?.figures?.figures || [];
        const independentUnfinished = initialInventory.some(figure =>
            !SciLLM.figureBulkSourceDependencyIds(figure, initialMaterials).length &&
            !figure.standard && !figure.modelStandard && !figure.deep && !figure.modelDeep);
        // Scheduling only: saved results do not certify reusable inputs. The
        // existing per-Figure cache/input checks still decide that in the queue.
        const deferUnrelated = options.deferUnrelatedSources === true && independentUnfinished &&
            options.forceSourceRecovery !== true;
        const deferredReadDeadline = Date.now() + 30000;
        const proofs = [], auxiliarySources = [], tiffSources = [], materialInspections = [], sourceIssues = [];
        const recordIssue = (material, error, deferred = false) => {
            check();
            if (['CANCELLED', 'WRITE_OUTCOME_UNKNOWN'].includes(error?.code) || error?.code === 'FIGURE_SOURCE_TIMEOUT' &&
                (error.reasonCode !== 'SOURCE_READ_TIMEOUT' || context.hasPendingSourceWork?.())) throw error;
            const unresolved = deferred || error?.sourceReason === 'zero-figures' ||
                /PDF_FIGURE_NONE_FOUND/.test(String(error?.code || '') + ' ' + String(error?.message || ''));
            sourceIssues.push({ materialId: material.materialId, title: material.title || material.materialId,
                url: material.url || '', status: unresolved ? 'pending' : 'failed',
                code: String(error?.code || 'SOURCE_PREPARATION_FAILED'),
                message: unresolved && !deferred ? 'PDF 尚未确认有无图，需补提取或完成格式分类。' : String(error?.message || '附件准备失败'),
                retryable: error?.sourceConflict !== true, deferred,
                retryAction: error?.sourceConflict ? 'resolve-source-conflict' : 'retry-source-preparation' });
        };
        for (const figure of initialInventory.filter(item => item.nativeTiffSource)) {
            check();
            if (deferUnrelated || deferredSource(figure.nativeTiffSource.materialId || figure.figureId)) {
                recordIssue({ materialId: figure.nativeTiffSource.materialId || figure.figureId,
                    title: figure.figureLabel, url: figure.nativeTiffSource.sourceUrl },
                    figureBulkSourceError('先解读可用网页图；TIFF 来源待核验，有明确依赖的目标将在本次操作内补来源，已有结果保留。'), true);
                continue;
            }
            try {
                if (typeof context.prepareTiffSource !== 'function') throw figureBulkSourceError('TIFF 来源尚未核验。');
                const result = await wait(context.prepareTiffSource(figure)); check();
                if (result?.success !== true || result.figureId !== figure.figureId ||
                    result.sourceUrl !== figure.nativeTiffSource.sourceUrl || result.materialId !== figure.nativeTiffSource.materialId ||
                    ['workspaceId', 'workspaceGeneration', 'canonicalUrl', 'documentHash', 'targetArticleTabId'].some(key => result.target?.[key] !== target[key]) ||
                    result.persistence?.verified !== true || !/^[a-f0-9]{64}$/.test(result.persistence?.sha256 || '') ||
                    !Number.isSafeInteger(result.persistence?.byteLength) || result.persistence.byteLength < 1 ||
                    !/^[a-f0-9]{64}$/.test(result.sourceSha256 || '') || !Number.isSafeInteger(result.sourceByteLength) || result.sourceByteLength < 5)
                    throw figureBulkSourceError(result?.message || 'TIFF 来源未取得完整保存回执。');
                const matches = (snapshot?.figures?.supplemental?.materials || []).filter(m => m.url === result.sourceUrl);
                if (matches.length !== 1) throw figureBulkSourceError('TIFF 与附件目录未能唯一对应。');
                const material = matches[0], sourceSha256 = result.sourceSha256;
                const record = SciLLM.createSupplementalMaterialInspection({ material, target, sourceSha256,
                    sourceFormat: 'tiff', byteLength: result.sourceByteLength });
                const inspection = { sourceSha256, record: SciLLM.completeSupplementalMaterialInspection(record, {
                    material, target, sourceSha256, inventoryComplete: true, classification: 'figure-material',
                    figureKeys: [SciLLM.supplementalFigureKey(figure.figureLabel || figure.figureId)] }) };
                tiffSources.push(result); materialInspections.push(inspection);
            } catch (error) {
                recordIssue({ materialId: figure.nativeTiffSource.materialId || figure.figureId,
                    title: figure.figureLabel, url: figure.nativeTiffSource.sourceUrl }, error);
            }
        }
        for (const material of initialMaterials) {
            check();
            if (independentUnfinished && (deferUnrelated || deferredSource(material.materialId)) && Date.now() >= deferredReadDeadline) {
                recordIssue(material, figureBulkSourceError('本轮附件读取预算已用完；先解读可用图，依赖此来源的图保留待补源。'), true);
                continue;
            }
            try {
                let auxiliary, proof, priorError;
                const cachedController = new AbortController();
                const cancelCached = () => cachedController.abort();
                if (signal?.aborted) cancelCached();
                else signal?.addEventListener('abort', cancelCached, { once: true });
                try {
                    const cached = (async () => {
                        const dependencies = { assertCurrent, signal: cachedController.signal, sendMessage };
                        const auxiliary = await figureBulkReadAuxiliarySource(material, target, dependencies);
                        return { auxiliary, proof: auxiliary ? null : await figureBulkReadNativeSource(material, target, dependencies) };
                    })();
                    ({ auxiliary, proof } = await figureBulkAwaitRead(cached, signal, { timeoutMs:
                        independentUnfinished && (deferUnrelated || deferredSource(material.materialId))
                            ? Math.max(1, deferredReadDeadline - Date.now()) : 120000 }));
                } catch (error) {
                    cachedController.abort();
                    check();
                    if (error?.code === 'CANCELLED' || error?.sourceConflict || error?.retryableSource !== true) throw error;
                    priorError = error;
                } finally {
                    signal?.removeEventListener('abort', cancelCached);
                }
                check();
                if (auxiliary) { auxiliarySources.push(auxiliary); continue; }
                if (!proof) {
                    if (deferUnrelated || deferredSource(material.materialId)) {
                        recordIssue(material, figureBulkSourceError('先解读可用网页图；附件来源待补齐，有明确依赖的目标将在本次操作内补来源，已有结果保留。'), true);
                        continue;
                    }
                    if (!options.allowImport || typeof importMaterial !== 'function') throw priorError || figureBulkSourceError(material.title || '缺少已声明的补充来源。');
                    const result = await wait(importMaterial(material, target, null, { signal, assertCurrent: check })); check();
                    if (result?.cancelled === true) throw Object.assign(new Error('来源准备已停止'), { code: 'CANCELLED' });
                    auxiliary = await wait(figureBulkReadAuxiliarySource(material, target, { assertCurrent, signal, sendMessage })); check();
                    if (auxiliary) {
                        if (result?.success !== true || result.directoryPersisted !== true || result.relativePath !== auxiliary.relativePath)
                            throw figureBulkSourceError('附件检查尚未取得完整保存回执。');
                        auxiliarySources.push(auxiliary); continue;
                    }
                    proof = await wait(figureBulkReadNativeSource(material, target, { assertCurrent, signal, sendMessage })); check();
                    if (!proof) {
                        const error = figureBulkSourceError(`补充来源尚未生成可核验目录。import stage=${String(result?.stage || '')}; cancelled=${result?.cancelled === true}; notStarted=${result?.notStarted === true}; path=${String(result?.relativePath || '')}`);
                        if ([result?.code, result?.error?.code].includes('PDF_FIGURE_NONE_FOUND')) error.sourceReason = 'zero-figures';
                        throw error;
                    }
                    figureBulkRequireImportReceipt(result, target, proof);
                }
                proofs.push(proof); materialInspections.push(proof.inspection);
            } catch (error) { recordIssue(material, error); }
        }
        snapshot = await wait(readSnapshot()); check();
        const materials = snapshot?.figures?.supplemental?.materials || [];
        if (materialsKey(figureBulkDeclaredPdfMaterials(materials, { allowDocx: true })) !== materialsKey(initialMaterials))
            throw figureBulkSourceError('已声明补充来源发生变化。');
        const inventory = snapshot?.figures?.figures || [];
        if (proofs.some(proof => proof.figureIds.some(id => !inventory.some(figure => figure.figureId === id))) ||
            tiffSources.some(proof => !inventory.some(figure => figure.figureId === proof.figureId && figure.nativeTiffSource?.sourceUrl === proof.sourceUrl)))
            throw figureBulkSourceError('来源准备期间 Figure 目录发生变化。');
        const projectedMaterials = materials.map(material => auxiliarySources.find(proof => proof.materialId === material.materialId)?.projectedMaterial || material);
        const coverage = SciLLM.buildSupplementalCoverage({ materials: projectedMaterials,
            references: snapshot?.figures?.supplemental?.references || [], figures: inventory, parentTarget: target, materialInspections });
        const plan = SciLLM.buildFigureBulkSourcePlan({ inventory, materials: initialMaterials, proofs, auxiliarySources,
            tiffSources, sourceIssues, coverage, priorCoverage: snapshot?.figures?.supplemental?.coverage || {} });
        if (!plan.readyFigureIds.length && options.allowEmpty !== true) {
            const error = figureBulkSourceError(SciLLM.formatFigureBulkSourceSummary(plan) || '没有已取得来源证明的可解读 Figure。');
            error.sourcePlan = plan; throw error;
        }
        return { target, declaredSources: initialMaterials, materials: proofs, auxiliarySources, tiffSources, coverage,
            ...plan, figureIds: plan.readyFigureIds, inventoryFigureIds: inventory.map(figure => figure.figureId) };
    }

    return { createFigureSourceJournalBridge, figureBulkSourceError, figureBulkDeclaredPdfMaterials,
        figureBulkAwaitRead, prepareFigureBulkSourcePreflight };
  }

  return { createFigureSourcePreflight };
});
