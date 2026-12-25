(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  Object.assign(root.SciLLM ||= {}, api);
})(globalThis, function () {
  'use strict';
function createSupplementalFigureImportTools(dependencies = {}) {
    const shared = dependencies.shared || {};
    const chromeApi = dependencies.chromeApi || globalThis.chrome;
    const cryptoApi = dependencies.cryptoApi || globalThis.crypto;
    const createImageBitmapImpl = dependencies.createImageBitmapImpl ||
        globalThis.createImageBitmap;
    const ImageImpl = dependencies.ImageImpl || globalThis.Image;
    const urlApi = dependencies.urlApi || globalThis.URL;
    const createCanvas = dependencies.createCanvas ||
        (() => globalThis.document?.createElement('canvas'));
    const btoaImpl = dependencies.btoaImpl || globalThis.btoa;
    const now = dependencies.now || (() => new Date().toISOString());
    const sendTabMessageWithRecovery = dependencies.sendTabMessageWithRecovery ||
        shared.sendTabMessageWithRecovery;
    const imageMaxSourceBytes = 20 * 1024 * 1024;
    const imageMaxBytes = Number(shared.SUPPLEMENTAL_TRANSIENT_IMAGE_MAX_BYTES) ||
        1572864;
    const imageMaxEdge = Number(shared.SUPPLEMENTAL_TRANSIENT_IMAGE_MAX_EDGE) || 1600;
    const imageMimeTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
    const extensionMimeTypes = Object.freeze({
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        webp: 'image/webp'
    });

    function importError(code, message, fieldId = '') {
        const error = new Error(message || code);
        error.code = code;
        error.fieldId = fieldId;
        return error;
    }

    function syncSourceMode(root, requestedMode) {
        const modes = ['pdf', 'manual'];
        const mode = modes.includes(String(requestedMode)) ? String(requestedMode) : 'pdf';
        const radios = [...(root?.querySelectorAll?.(
            'input[name="supplementalFigureSourceMode"]'
        ) || [])];
        const panes = [...(root?.querySelectorAll?.(
            '[data-supplemental-source-pane]'
        ) || [])];
        radios.forEach(radio => {
            radio.checked = radio.value === mode;
        });
        panes.forEach(pane => {
            pane.hidden = pane.dataset?.supplementalSourcePane !== mode;
        });
        return mode;
    }

    function validateTarget(input = {}) {
        const workspaceId = String(input.workspaceId || '').trim().toLowerCase();
        const workspaceGeneration = Number(input.workspaceGeneration);
        const targetArticleTabId = Number(input.targetArticleTabId);
        const rawCanonicalUrl = String(input.canonicalUrl || '').trim();
        // This identifies the parent workspace, not a supplemental fetch URL.
        // Match the content/background authority, including origin-only URLs.
        const canonicalUrl = typeof shared.normalizeWorkspaceCanonicalUrl === 'function'
            ? shared.normalizeWorkspaceCanonicalUrl(rawCanonicalUrl)
            : typeof shared.normalizeSupplementalUrl === 'function'
                ? shared.normalizeSupplementalUrl(rawCanonicalUrl) : rawCanonicalUrl;
        const rawDocumentHash = String(input.documentHash || '').trim().toLowerCase();
        const documentHashHex = rawDocumentHash.replace(/^sha256:/, '');
        const documentHash = /^[a-f0-9]{64}$/.test(documentHashHex)
            ? `sha256:${documentHashHex}` : '';
        if (!/^workspace:[a-f0-9]{64}$/.test(workspaceId) ||
            !Number.isSafeInteger(workspaceGeneration) || workspaceGeneration < 1 ||
            !Number.isSafeInteger(targetArticleTabId) || targetArticleTabId < 0 ||
            !canonicalUrl ||
            (rawDocumentHash && !documentHash)) {
            throw importError(
                'SUPPLEMENTAL_TARGET_INVALID',
                '当前论文工作区尚未准备完成，请刷新后重试'
            );
        }
        const target = {
            workspaceId,
            workspaceGeneration,
            targetArticleTabId,
            canonicalUrl
        };
        if (documentHash) target.documentHash = documentHash;
        return Object.freeze(target);
    }

    function buildTarget(snapshot, targetArticleTabId, documentHash = '') {
        const workspace = snapshot?.localWorkspace || {};
        return validateTarget({
            workspaceId: workspace.workspaceId,
            workspaceGeneration: workspace.workspaceGeneration,
            targetArticleTabId,
            // The article tab validates against its persisted workspace
            // identity. Prepared-document hashes and the visible page URL may
            // legitimately differ from that identity, so they are fallbacks
            // only when the workspace has not published the field yet.
            canonicalUrl: workspace.canonicalUrl || snapshot?.url,
            documentHash: workspace.contentHash || workspace.revision ||
                workspace.documentHash || snapshot?.documentHash || documentHash
        });
    }

    function validateImageFile(file) {
        const name = String(file?.name || '').trim();
        const mediaType = String(file?.type || '').trim().toLowerCase();
        const size = Number(file?.size);
        const extension = name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() || '';
        if (!file || !imageMimeTypes.has(mediaType) ||
            extensionMimeTypes[extension] !== mediaType ||
            !Number.isSafeInteger(size) || size <= 0 || size > imageMaxSourceBytes ||
            typeof file.arrayBuffer !== 'function') {
            throw importError(
                'SUPPLEMENTAL_IMAGE_INVALID',
                '请选择不超过 20 MiB 的 PNG、JPEG 或 WebP 图片，且扩展名与文件类型一致',
                'supplementalFigureImageFile'
            );
        }
        return file;
    }

    function normalizeCaption(value) {
        const caption = String(value || '').trim();
        if (!caption) {
            throw importError(
                'SUPPLEMENTAL_CAPTION_EMPTY', '请粘贴完整图注',
                'supplementalFigureImageCaption'
            );
        }
        if (caption.length > 8000) {
            throw importError(
                'SUPPLEMENTAL_CAPTION_TOO_LONG', '图注不能超过 8000 个字符',
                'supplementalFigureImageCaption'
            );
        }
        return caption;
    }

    function normalizeOptionalCaption(value) {
        const caption = String(value || '').trim();
        if (caption.length > 8000) {
            throw importError(
                'SUPPLEMENTAL_CAPTION_TOO_LONG', '图注不能超过 8000 个字符',
                'supplementalFigureImageCaption'
            );
        }
        return caption;
    }

    async function sha256Fingerprint(value) {
        if (!cryptoApi?.subtle?.digest) {
            throw importError('SUPPLEMENTAL_CRYPTO_UNAVAILABLE', '当前环境无法计算文件指纹');
        }
        const bytes = typeof value === 'string'
            ? new TextEncoder().encode(value)
            : value instanceof ArrayBuffer
                ? new Uint8Array(value)
                : new Uint8Array(value?.buffer || value || []);
        const digest = new Uint8Array(await cryptoApi.subtle.digest('SHA-256', bytes));
        return `sha256:${[...digest]
            .map(byte => byte.toString(16).padStart(2, '0')).join('')}`;
    }

    async function decodeImageFile(file) {
        let bitmapError = null;
        if (typeof createImageBitmapImpl === 'function') {
            try {
                const bitmap = await createImageBitmapImpl(file);
                return {
                    source: bitmap,
                    width: Number(bitmap?.width),
                    height: Number(bitmap?.height),
                    dispose: () => bitmap?.close?.()
                };
            } catch (error) {
                bitmapError = error;
            }
        }
        if (typeof ImageImpl === 'function' && urlApi?.createObjectURL) {
            const objectUrl = urlApi.createObjectURL(file);
            try {
                const image = new ImageImpl();
                await new Promise((resolve, reject) => {
                    image.onload = resolve;
                    image.onerror = () => reject(bitmapError ||
                        importError('SUPPLEMENTAL_IMAGE_DECODE', '图片无法解码'));
                    image.src = objectUrl;
                });
                return {
                    source: image,
                    width: Number(image.naturalWidth || image.width),
                    height: Number(image.naturalHeight || image.height),
                    dispose: () => urlApi.revokeObjectURL?.(objectUrl)
                };
            } catch (error) {
                urlApi.revokeObjectURL?.(objectUrl);
                throw error;
            }
        }
        if (bitmapError) throw bitmapError;
        throw importError('SUPPLEMENTAL_IMAGE_DECODE', '图片无法解码');
    }

    function canvasToBlob(canvas, mediaType, quality) {
        return new Promise((resolve, reject) => {
            try {
                canvas.toBlob(blob => {
                    if (blob) resolve(blob);
                    else reject(importError('SUPPLEMENTAL_IMAGE_ENCODE', '图片压缩失败'));
                }, mediaType, quality);
            } catch (error) {
                reject(error);
            }
        });
    }

    async function blobToDataUrl(blob, mediaType) {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = '';
        for (let index = 0; index < bytes.length; index += 32768) {
            binary += String.fromCharCode(...bytes.subarray(index, index + 32768));
        }
        return `data:${mediaType};base64,${btoaImpl(binary)}`;
    }

    async function prepareTransientImage(file) {
        validateImageFile(file);
        const sourceBytes = await file.arrayBuffer();
        const sourceFingerprint = await sha256Fingerprint(sourceBytes);
        let decoded;
        try {
            decoded = await decodeImageFile(file);
        } catch (_) {
            throw importError(
                'SUPPLEMENTAL_IMAGE_DECODE', '无法解码这张图片，请重新导出后再试',
                'supplementalFigureImageFile'
            );
        }
        const sourceWidth = Number(decoded?.width);
        const sourceHeight = Number(decoded?.height);
        if (!Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight) ||
            sourceWidth <= 0 || sourceHeight <= 0) {
            decoded?.dispose?.();
            throw importError(
                'SUPPLEMENTAL_IMAGE_DECODE', '图片宽高无效，请重新选择',
                'supplementalFigureImageFile'
            );
        }
        const canvas = createCanvas();
        const context = canvas?.getContext?.('2d', { alpha: true });
        if (!canvas || !context || typeof canvas.toBlob !== 'function') {
            decoded?.dispose?.();
            throw importError('SUPPLEMENTAL_IMAGE_ENCODE', '当前环境无法处理图片');
        }
        let longestEdge = Math.min(imageMaxEdge, Math.max(sourceWidth, sourceHeight));
        let encoded = null;
        let outputWidth = 0;
        let outputHeight = 0;
        const qualities = file.type === 'image/png'
            ? [undefined]
            : [0.92, 0.84, 0.76, 0.68, 0.58];
        try {
            while (longestEdge >= 1 && !encoded) {
                const scale = Math.min(1, longestEdge / Math.max(sourceWidth, sourceHeight));
                outputWidth = Math.max(1, Math.round(sourceWidth * scale));
                outputHeight = Math.max(1, Math.round(sourceHeight * scale));
                canvas.width = outputWidth;
                canvas.height = outputHeight;
                context.drawImage(decoded.source, 0, 0, outputWidth, outputHeight);
                for (const quality of qualities) {
                    const candidate = await canvasToBlob(canvas, file.type, quality);
                    if (candidate.size > 0 && candidate.size <= imageMaxBytes) {
                        encoded = candidate;
                        break;
                    }
                }
                if (!encoded) {
                    if (longestEdge === 1) break;
                    longestEdge = Math.max(1, Math.floor(longestEdge * 0.82));
                }
            }
        } finally {
            decoded.dispose?.();
        }
        if (!encoded) {
            throw importError(
                'SUPPLEMENTAL_TRANSIENT_IMAGE_TOO_LARGE',
                '图片压缩后仍超过 1.5 MiB，请裁剪后重试',
                'supplementalFigureImageFile'
            );
        }
        const mediaType = imageMimeTypes.has(String(encoded.type).toLowerCase())
            ? String(encoded.type).toLowerCase() : file.type;
        const transient = {
            mediaType,
            dataUrl: await blobToDataUrl(encoded, mediaType),
            width: outputWidth,
            height: outputHeight,
            sourceFingerprint
        };
        return typeof shared.normalizeSupplementalTransientImage === 'function'
            ? shared.normalizeSupplementalTransientImage(transient, sourceFingerprint)
            : transient;
    }

    function sourceMaterialId(mode, sourceFingerprint) {
        return `manual-${mode}-${String(sourceFingerprint || '')
            .replace(/^sha256:/, '').slice(0, 16)}`;
    }

    function normalizeManualMetadata(input = {}) {
        const figureKind = String(input.figureKind || '').toLowerCase() === 'main'
            ? 'main' : 'supplemental';
        const figureLabel = typeof shared.canonicalManualFigureLabel === 'function'
            ? shared.canonicalManualFigureLabel(input.figureLabel, figureKind, '')
            : String(input.figureLabel || '').trim();
        if (figureKind === 'main' && !figureLabel) {
            throw importError(
                'MANUAL_FIGURE_LABEL',
                '主图需要填写 Figure 编号，例如 Figure 3',
                'supplementalFigureLabel'
            );
        }
        const rawPage = String(input.sourcePage ?? '').trim();
        const sourcePage = rawPage ? Number(rawPage) : 0;
        if (!Number.isSafeInteger(sourcePage) || sourcePage < 0 || sourcePage > 100000) {
            throw importError(
                'MANUAL_FIGURE_PAGE',
                'PDF 页码必须是正整数',
                'supplementalFigureSourcePage'
            );
        }
        return { figureKind, figureLabel, sourcePage };
    }

    function createImageImport(file, transientImage, caption = '', metadata = {}) {
        validateImageFile(file);
        const manualMetadata = normalizeManualMetadata(metadata);
        const sourceFingerprint = String(transientImage?.sourceFingerprint || '');
        const draftInput = {
            sourceMode: 'image',
            sourceMaterialId: sourceMaterialId('image', sourceFingerprint),
            sourceFileName: file.name,
            sourceMimeType: file.type,
            sourceFileSize: file.size,
            sourceImportedAt: now(),
            sourceFingerprint,
            caption: normalizeOptionalCaption(caption),
            ...manualMetadata
        };
        const draft = shared.createSupplementalFigureImportDraft(draftInput);
        return { draft, transientImage };
    }

    async function createCaptionImport(value, metadata = {}) {
        const caption = normalizeCaption(value);
        const manualMetadata = normalizeManualMetadata(metadata);
        const sourceFingerprint = await sha256Fingerprint(caption);
        const draft = shared.createSupplementalFigureImportDraft({
            sourceMode: 'caption',
            sourceMaterialId: sourceMaterialId('caption', sourceFingerprint),
            sourceImportedAt: now(),
            sourceFingerprint,
            caption,
            ...manualMetadata
        });
        return { draft };
    }

    function validateManualInput(file, caption, { hasExistingImage = false } = {}) {
        const normalizedCaption = normalizeOptionalCaption(caption);
        if (file) validateImageFile(file);
        if (!file && !normalizedCaption && !hasExistingImage) {
            throw importError(
                'SUPPLEMENTAL_MANUAL_INPUT_REQUIRED',
                '请上传或粘贴一张图片，或者填写图注',
                'supplementalFigureImageFile'
            );
        }
        return { file: file || null, caption: normalizedCaption };
    }

    function clipboardImageFile(clipboardData, FileImpl = globalThis.File) {
        const items = [...(clipboardData?.items || [])];
        const item = items.find(candidate =>
            candidate?.kind === 'file' && /^image\/(?:png|jpeg|webp)$/i.test(
                String(candidate?.type || '')
            )
        );
        const blob = item?.getAsFile?.();
        if (!blob) return null;
        const mediaType = String(blob.type || item.type || '').toLowerCase();
        const extension = mediaType === 'image/jpeg' ? 'jpg'
            : mediaType === 'image/webp' ? 'webp' : 'png';
        const currentName = String(blob.name || '');
        if (/\.(?:png|jpe?g|webp)$/i.test(currentName)) return blob;
        if (typeof FileImpl === 'function') {
            return new FileImpl([blob], `clipboard-${Date.now()}.${extension}`, {
                type: mediaType,
                lastModified: Date.now()
            });
        }
        try {
            Object.defineProperty(blob, 'name', {
                configurable: true,
                value: `clipboard-${Date.now()}.${extension}`
            });
        } catch (_) {}
        return blob;
    }

    function isClosedTabError(error) {
        const code = String(error?.code || '').trim().toUpperCase();
        if ([
            'TAB_NOT_FOUND',
            'NO_TAB',
            'INVALID_TAB_ID',
            'TAB_CLOSED',
            'TARGET_TAB_CLOSED'
        ].includes(code)) return true;
        return /No tab with id|Invalid tab ID|tab (?:was )?closed|tab not found/i
            .test(String(error?.message || error || ''));
    }

    function responseError(response, fallbackCode, fallbackMessage) {
        const structured = response?.error && typeof response.error === 'object'
            ? response.error : null;
        return importError(
            response?.code || structured?.code || fallbackCode,
            structured?.message || response?.error || fallbackMessage
        );
    }

    async function deliverImport(targetInput, request = {}) {
        const target = validateTarget(targetInput);
        const draft = request?.draft;
        if (!draft || typeof draft !== 'object' || Array.isArray(draft)) {
            throw importError('SUPPLEMENTAL_DRAFT_INVALID', '补充 Figure 草稿无效');
        }
        const message = {
            action: 'importSupplementalFigureDraft',
            target,
            draft
        };
        if (request.transientImage) {
            const transientImage = shared.normalizeSupplementalTransientImage(
                request.transientImage,
                request.transientImage.sourceFingerprint
            );
            message.transientImage = {
                mediaType: transientImage.mediaType,
                dataUrl: transientImage.dataUrl,
                width: transientImage.width,
                height: transientImage.height,
                sourceFingerprint: transientImage.sourceFingerprint
            };
        }
        try {
            const response = await sendTabMessageWithRecovery(
                chromeApi, target.targetArticleTabId, message
            );
            if (response?.success === false) {
                throw responseError(
                    response,
                    'SUPPLEMENTAL_IMPORT_FAILED',
                    '无法导入补充 Figure 草稿'
                );
            }
            return response;
        } catch (error) {
            if (!isClosedTabError(error)) throw error;
            const fallback = await chromeApi.runtime.sendMessage({
                type: 'ARTICLE_WORKSPACE_SAVE_SUPPLEMENTAL_DRAFT',
                target,
                draft,
                ...(message.transientImage
                    ? { transientImage: message.transientImage }
                    : {})
            });
            if (fallback?.success === false) {
                throw responseError(
                    fallback,
                    'SUPPLEMENTAL_DRAFT_SAVE_FAILED',
                    '无法保存补充 Figure 草稿'
                );
            }
            return { ...(fallback?.data || fallback || {}), savedAsDraft: true };
        }
    }

    async function deliverUpdate(targetInput, request = {}) {
        const target = validateTarget(targetInput);
        const figureId = String(request.figureId || '').trim();
        if (!figureId) {
            throw importError('SUPPLEMENTAL_FIGURE_NOT_FOUND', '没有找到要编辑的补充图');
        }
        const message = {
            action: 'updateSupplementalFigureDraft',
            target,
            figureId,
            caption: normalizeOptionalCaption(request.caption),
            figureLabel: String(request.figureLabel || '').trim(),
            sourcePage: String(request.sourcePage ?? '').trim()
        };
        if (request.transientImage) {
            const transientImage = shared.normalizeSupplementalTransientImage(
                request.transientImage,
                request.transientImage.sourceFingerprint
            );
            Object.assign(message, {
                transientImage: {
                    mediaType: transientImage.mediaType,
                    dataUrl: transientImage.dataUrl,
                    width: transientImage.width,
                    height: transientImage.height,
                    sourceFingerprint: transientImage.sourceFingerprint
                },
                sourceFingerprint: transientImage.sourceFingerprint,
                sourceFileName: String(request.sourceFileName || '').slice(0, 500),
                sourceMimeType: String(request.sourceMimeType || '').slice(0, 100),
                sourceFileSize: Math.max(0, Number(request.sourceFileSize) || 0)
            });
        }
        const response = await sendTabMessageWithRecovery(
            chromeApi, target.targetArticleTabId, message
        );
        if (response?.success === false) {
            throw responseError(response, 'SUPPLEMENTAL_UPDATE_FAILED', '补充图修改失败');
        }
        return response;
    }

    async function deliverDelete(targetInput, figureId) {
        const target = validateTarget(targetInput);
        const normalizedFigureId = String(figureId || '').trim();
        if (!normalizedFigureId) {
            throw importError('SUPPLEMENTAL_FIGURE_NOT_FOUND', '没有找到要删除的补充图');
        }
        const response = await sendTabMessageWithRecovery(
            chromeApi,
            target.targetArticleTabId,
            { action: 'deleteSupplementalFigure', target, figureId: normalizedFigureId }
        );
        if (response?.success === false) {
            throw responseError(response, 'SUPPLEMENTAL_DELETE_FAILED', '补充图删除失败');
        }
        return response;
    }

    return {
        syncSourceMode,
        validateTarget,
        buildTarget,
        validateImageFile,
        normalizeCaption,
        normalizeOptionalCaption,
        normalizeManualMetadata,
        validateManualInput,
        clipboardImageFile,
        prepareTransientImage,
        createImageImport,
        createCaptionImport,
        deliverImport,
        deliverUpdate,
        deliverDelete
    };
}


  return { createSupplementalFigureImportTools };
});
