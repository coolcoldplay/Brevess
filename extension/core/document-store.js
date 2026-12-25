(function attach(root, factory) {
  const api = factory(root.SciLLM || {});
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory(shared) {
  const DOCUMENT_DATABASE_NAME = shared.USER_DATA_DATABASE_NAME || 'sci-logic-highlighter-user-data';
  const DOCUMENT_DATABASE_VERSION = shared.USER_DATA_DATABASE_VERSION || 4;
  const DOCUMENT_STORE_NAME = 'documents';
  const META_STORE_NAME = 'meta';
  const DIRECTORY_HANDLE_STORE_NAME = 'directoryHandles';
  const SYNC_QUEUE_STORE_NAME = 'syncQueue';
  const STUDY_TYPES = new Set([
    'basic_mechanistic', 'preclinical_translational', 'observational',
    'clinical_trial', 'diagnostic_prognostic', 'omics_high_throughput',
    'narrative_review', 'systematic_review_meta', 'methods_resource'
  ]);

  function fail(code) {
    const error = new Error(code);
    error.code = code;
    throw error;
  }

  function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  }

  function cloneJsonLike(value) {
    if (Array.isArray(value)) return value.map(cloneJsonLike);
    if (!isPlainObject(value)) return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, cloneJsonLike(item)])
    );
  }

  function jsonLikeEqual(first, second) {
    if (first === second) return true;
    if (Array.isArray(first) || Array.isArray(second)) {
      return Array.isArray(first) && Array.isArray(second) &&
        first.length === second.length &&
        first.every((item, index) => jsonLikeEqual(item, second[index]));
    }
    if (!isPlainObject(first) || !isPlainObject(second)) return false;
    const firstKeys = Object.keys(first).sort();
    const secondKeys = Object.keys(second).sort();
    return firstKeys.length === secondKeys.length &&
      firstKeys.every((key, index) =>
        key === secondKeys[index] && jsonLikeEqual(first[key], second[key])
      );
  }

  const localArchiveTails = new WeakMap();
  // Web Locks span extension workers/pages and store instances. File I/O is
  // outside IDB transactions; document writers enter only after archive close.
  function withDocumentArchiveLock(indexedDbRef, documentId, operation) {
    const id = normalizeDocumentId(documentId);
    const locks = globalThis.navigator?.locks;
    if (locks?.request) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30000);
      return locks.request(`brevess:document-archive:v1:${DOCUMENT_DATABASE_NAME}:${id}`,
        { mode: 'exclusive', signal: controller.signal }, async () => {
          clearTimeout(timer);
          return operation();
        }).catch(error => {
          if (controller.signal.aborted && error?.name === 'AbortError') fail('DOCUMENT_ARCHIVE_BUSY');
          throw error;
        }).finally(() => clearTimeout(timer));
    }
    // Realm-local fallback is for non-browser test adapters only. Real browser
    // IDB without Web Locks must not silently lose cross-context protection.
    if (globalThis.indexedDB && indexedDbRef === globalThis.indexedDB) {
      return Promise.reject(Object.assign(new Error('DOCUMENT_ARCHIVE_COORDINATION_UNAVAILABLE'),
        { code: 'DOCUMENT_ARCHIVE_COORDINATION_UNAVAILABLE' }));
    }
    let tails = localArchiveTails.get(indexedDbRef);
    if (!tails) { tails = new Map(); localArchiveTails.set(indexedDbRef, tails); }
    const pending = (tails.get(id) || Promise.resolve()).then(operation, operation);
    const tail = pending.catch(() => undefined);
    tails.set(id, tail);
    tail.then(() => { if (tails.get(id) === tail) tails.delete(id); });
    return pending;
  }

  function normalizeText(value) {
    return String(value ?? '').normalize('NFKC').replace(/\s+/gu, ' ').trim();
  }

  function normalizeUrl(value) {
    const raw = String(value ?? '').normalize('NFKC').trim();
    if (!raw) return '';
    try {
      const parsed = new URL(raw);
      if (!/^https?:$/.test(parsed.protocol)) return '';
      parsed.username = '';
      parsed.password = '';
      parsed.hash = '';
      parsed.search = '';
      const path = parsed.pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/';
      return `${parsed.origin}${path === '/' ? '' : path}`;
    } catch (_) {
      return raw.split(/[?#]/u, 1)[0].replace(/\/+$/, '');
    }
  }

  function normalizeDocumentId(value) {
    const documentId = String(value ?? '').trim();
    if (!documentId || documentId.length > 200 ||
        !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(documentId)) {
      fail('INVALID_DOCUMENT_ID');
    }
    return documentId;
  }

  function validStudyType(value) {
    return typeof shared.isStudyType === 'function'
      ? shared.isStudyType(value) : STUDY_TYPES.has(value);
  }

  function nextTimestamp(previous) {
    const previousTime = Date.parse(previous || '');
    const timestamp = Math.max(
      Date.now(),
      Number.isFinite(previousTime) ? previousTime + 1 : 0
    );
    return new Date(timestamp).toISOString();
  }

  function normalizeRecord(input) {
    if (!isPlainObject(input)) fail('INVALID_DOCUMENT_RECORD');
    const documentId = normalizeDocumentId(input.documentId);
    if (input.sourceIdentity !== undefined && input.sourceIdentity !== null && input.sourceIdentity !== '' &&
        (typeof shared.manualDocumentSourceIdentity !== 'function' ||
         shared.manualDocumentSourceIdentity(input) !== input.sourceIdentity)) fail('INVALID_DOCUMENT_SOURCE_IDENTITY');
    const studyType = input.studyType || null;
    if (studyType !== null && !validStudyType(studyType)) fail('INVALID_STUDY_TYPE');
    if (input.annotations !== undefined && !Array.isArray(input.annotations)) {
      fail('INVALID_ANNOTATIONS');
    }
    const annotations = (input.annotations || []).map(item =>
      shared.normalizeManualAnnotation(item)
    );
    if (annotations.length > (shared.MAX_ANNOTATIONS_PER_DOCUMENT || 2000)) {
      fail('ANNOTATION_LIMIT_REACHED');
    }
    const ids = new Set();
    annotations.forEach(annotation => {
      if (ids.has(annotation.annotationId)) fail('DUPLICATE_ANNOTATION_ID');
      ids.add(annotation.annotationId);
    });
    const revision = input.revision === undefined ? 0 : Number(input.revision);
    if (!Number.isSafeInteger(revision) || revision < 0) fail('INVALID_REVISION');
    const updatedAt = input.updatedAt ? String(input.updatedAt) : '';
    if (updatedAt && !Number.isFinite(Date.parse(updatedAt))) fail('INVALID_UPDATED_AT');
    return {
      ...cloneJsonLike(input),
      schemaVersion: 1,
      documentId,
      title: normalizeText(input.title),
      canonicalUrl: normalizeUrl(input.canonicalUrl || input.url),
      studyType,
      annotations,
      revision,
      updatedAt
    };
  }

  function baseRecord(documentId, metadata = {}) {
    const safeMetadata = isPlainObject(metadata) ? cloneJsonLike(metadata) : {};
    delete safeMetadata.documentId;
    delete safeMetadata.annotations;
    delete safeMetadata.revision;
    delete safeMetadata.updatedAt;
    delete safeMetadata.studyType;
    return normalizeRecord({
      ...safeMetadata,
      documentId,
      title: safeMetadata.title || '',
      canonicalUrl: safeMetadata.canonicalUrl || safeMetadata.url || '',
      studyType: null,
      annotations: [],
      revision: 0,
      updatedAt: ''
    });
  }

  function mergeMetadata(record, metadata) {
    if (!isPlainObject(metadata)) return record;
    const safe = cloneJsonLike(metadata);
    delete safe.documentId;
    delete safe.annotations;
    delete safe.revision;
    delete safe.updatedAt;
    delete safe.studyType;
    return { ...record, ...safe };
  }

  function finishMutation(record, previousRevision, previousUpdatedAt) {
    const normalized = normalizeRecord(record);
    normalized.revision = previousRevision + 1;
    normalized.updatedAt = nextTimestamp(previousUpdatedAt);
    return normalized;
  }

  function finishPut(record, previous) {
    const normalized = normalizeRecord(record);
    // Older exports do not know about links. They must not erase a revocation
    // and cause the next DOI lookup to silently recreate an active relation.
    if (Array.isArray(previous?.crossFormatLinks)) {
      const links = new Map((Array.isArray(normalized.crossFormatLinks) ? normalized.crossFormatLinks : [])
        .map(link => [JSON.stringify([link.id, link.scope]), link]));
      for (const link of previous.crossFormatLinks) {
        const key = JSON.stringify([link.id, link.scope]), incoming = links.get(key);
        if (!incoming || !Number.isSafeInteger(incoming.revision) || incoming.revision <= link.revision) links.set(key, cloneJsonLike(link));
      }
      normalized.crossFormatLinks = [...links.values()];
    }
    if (previous?.sourceRoleEvidence === 'user-confirmed-v1') {
      normalized.sourceRole = previous.sourceRole;
      normalized.sourceRoleEvidence = previous.sourceRoleEvidence;
    }
    normalized.revision = Math.max(previous?.revision || 0, normalized.revision) + 1;
    normalized.updatedAt = nextTimestamp(previous?.updatedAt || normalized.updatedAt);
    return normalized;
  }

  // Migration is insert-only. A retry may skip a matching record, including
  // its original, locally generated revision and timestamp. Every nested
  // field (including deletion/revocation state and annotation times) matters.
  async function planMigrationDocuments(inputs, read, insert) {
    const ids = new Set();
    let candidates;
    try {
      candidates = inputs.map(input => {
        // Missing metadata is valid for older records. Reject explicit junk
        // before Number(null) or a falsy timestamp can silently invent it.
        if (typeof input?.documentId !== 'string' ||
            (input.revision !== undefined && typeof input.revision !== 'number' &&
              !(typeof input.revision === 'string' && /^\d+$/.test(input.revision))) ||
            (input.updatedAt !== undefined && typeof input.updatedAt !== 'string') ||
            (input.schemaVersion !== undefined && input.schemaVersion !== 1)) fail('INVALID_MIGRATION_DOCUMENTS');
        // Editing accepts values coercible to strings. A file must already
        // contain text, or normalization could persist "[object Object]".
        if (Array.isArray(input.annotations)) {
          const fields = ['annotationId', 'quote', 'prefix', 'suffix', 'sectionTitle', 'blockFingerprint', 'note'];
          for (const annotation of input.annotations) {
            if (!isPlainObject(annotation) ||
                fields.some(key => annotation[key] !== undefined && typeof annotation[key] !== 'string') ||
                (annotation.categorySnapshot != null &&
                  ['name', 'color'].some(key => typeof annotation.categorySnapshot[key] !== 'string'))) {
              fail('INVALID_MIGRATION_DOCUMENTS');
            }
          }
        }
        const record = finishPut(input, null);
        if (ids.has(record.documentId) || !Number.isSafeInteger(record.revision)) fail('INVALID_MIGRATION_DOCUMENTS');
        ids.add(record.documentId);
        if (record.crossFormatLinks !== undefined) {
          if (!Array.isArray(record.crossFormatLinks) || record.crossFormatLinks.length > 1000) fail('INVALID_MIGRATION_DOCUMENTS');
          const linkKeys = new Set();
          for (const link of record.crossFormatLinks) {
            // Use the validated canonical identity only. Keep the original
            // state and revision, including any manual revocation.
            const { id, scope } = shared.revokeCrossFormatAssociation(link, link.revision);
            const key = JSON.stringify([id, scope]);
            if (linkKeys.has(key) || id !== link.id || !jsonLikeEqual(scope, link.scope)) {
              fail('INVALID_MIGRATION_DOCUMENTS');
            }
            linkKeys.add(key);
          }
        }
        return record;
      });
    } catch (_) { fail('INVALID_MIGRATION_DOCUMENTS'); }
    const current = ids.size ? await read([...ids]) : [];
    const additions = candidates.filter((record, i) => {
      const previous = current[i];
      if (previous === undefined) return true;
      if (!previous || !jsonLikeEqual(previous, {
        ...record, revision: previous.revision, updatedAt: previous.updatedAt
      })) fail('MIGRATION_DOCUMENT_CONFLICT');
      return false;
    });
    return {
      ids: additions.map(record => record.documentId),
      async commit() {
        if (additions.length) await insert(additions);
        return additions;
      }
    };
  }

  function prepareRecord(input, current) {
    const incoming = normalizeRecord(input);
    if (!current) return finishPut(incoming, null);
    const legacyAlreadyMigrated = current.legacyStudyTypeMigrated === true;
    const documentHashes = [...new Set([
      ...(Array.isArray(current.documentHashes) ? current.documentHashes : []),
      ...(current.documentHash ? [current.documentHash] : []),
      ...(Array.isArray(incoming.documentHashes) ? incoming.documentHashes : []),
      ...(incoming.documentHash ? [incoming.documentHash] : [])
    ].filter(value => typeof value === 'string' && value))];
    const next = normalizeRecord({
      ...current,
      ...incoming,
      documentHash: incoming.documentHash || current.documentHash,
      documentHashes,
      legacyStudyTypeMigrated: legacyAlreadyMigrated ||
        incoming.legacyStudyTypeMigrated === true,
      studyType: current.studyType ||
        (!legacyAlreadyMigrated ? incoming.studyType : null),
      annotations: current.annotations,
      ...(current.crossFormatLinks ? { crossFormatLinks: current.crossFormatLinks } : {}),
      ...(current.sourceRoleEvidence === 'user-confirmed-v1' ? {
        sourceRole: current.sourceRole, sourceRoleEvidence: current.sourceRoleEvidence } : {}),
      revision: current.revision,
      updatedAt: current.updatedAt
    });
    return jsonLikeEqual(next, current)
      ? cloneJsonLike(current)
      : finishMutation(next, current.revision, current.updatedAt);
  }

  function assertAnnotationVersion(record, annotationId, expectedUpdatedAt) {
    if (expectedUpdatedAt === undefined) return;
    const annotation = record?.annotations.find(item => item.annotationId === annotationId);
    if (!annotation || (annotation.updatedAt || '') !== expectedUpdatedAt) fail('STALE_ANNOTATION');
  }

  function upsertIntoRecord(current, input, metadata, expectedUpdatedAt) {
    assertAnnotationVersion(current, input.annotationId, expectedUpdatedAt);
    const annotation = shared.normalizeManualAnnotation(input);
    const record = mergeMetadata(current, metadata);
    const existingIndex = record.annotations.findIndex(item =>
      item.annotationId === annotation.annotationId
    );
    if (existingIndex < 0 &&
        record.annotations.length >= (shared.MAX_ANNOTATIONS_PER_DOCUMENT || 2000)) {
      fail('ANNOTATION_LIMIT_REACHED');
    }
    const now = nextTimestamp(
      existingIndex >= 0 ? record.annotations[existingIndex].updatedAt : ''
    );
    const saved = {
      ...annotation,
      createdAt: existingIndex >= 0
        ? record.annotations[existingIndex].createdAt || annotation.createdAt || now
        : annotation.createdAt || now,
      updatedAt: now
    };
    if (existingIndex >= 0) record.annotations.splice(existingIndex, 1, saved);
    else record.annotations.push(saved);
    return record;
  }

  // All pieces of a gesture share one commit. A stale sibling prevents the
  // entire change, even when the originally clicked anchor is still current.
  function writeSelection(current, input, metadata, expectedUpdatedAt, members) {
    if (!members) return upsertIntoRecord(current, input, metadata, expectedUpdatedAt);
    if (!Array.isArray(members) || !members.length || members.length > shared.MAX_ANNOTATIONS_PER_DOCUMENT ||
        !input.selectionGroupId) fail('INVALID_ANNOTATION');
    const ids = new Set(members.map(m => m.annotation.annotationId));
    if (ids.size !== members.length || !ids.has(input.annotationId)) fail('INVALID_ANNOTATION');
    const previous = shared.selectionGroupMembers(current.annotations, input);
    if (previous.some(m => !ids.has(m.annotationId))) fail('STALE_ANNOTATION');
    for (const {annotation, expectedUpdatedAt: version} of members) {
      const old = current.annotations.find(row => row.annotationId === annotation.annotationId);
      if (annotation.selectionGroupId !== input.selectionGroupId ||
          annotation.pdfAnchor?.documentHash !== input.pdfAnchor?.documentHash ||
          old && (old.selectionGroupId !== input.selectionGroupId || version !== old.updatedAt)) fail('STALE_ANNOTATION');
      current = upsertIntoRecord(current, {...annotation, categoryId:input.categoryId,
        categorySnapshot:input.categorySnapshot, note:input.note}, metadata, version);
    }
    return current;
  }

  function removeSelection(record, annotationId, version, expectedMembers) {
    assertAnnotationVersion(record, annotationId, version);
    const selected = record.annotations.find(row => row.annotationId === annotationId);
    const members = shared.selectionGroupMembers(record.annotations, selected);
    if (expectedMembers) {
      if (!Array.isArray(expectedMembers) || expectedMembers.length !== members.length ||
          members.some(m => !expectedMembers.some(expected => expected.id === m.annotationId && expected.version === m.updatedAt)))
        fail('STALE_ANNOTATION');
    }
    const ids = new Set(members.map(row => row.annotationId));
    return {...record, annotations:record.annotations.filter(row => !ids.has(row.annotationId))};
  }

  function newerAnnotatedSource(current, record, sourceUrl) {
    const source = shared.normalizeAnnotationSourceUrl(sourceUrl);
    if (!source || !record?.annotations?.length) return current;
    if (record.annotationSourceUrl) {
      if (shared.normalizeAnnotationSourceUrl(record.annotationSourceUrl) !== source) return current;
    } else {
      // Legacy records did not retain query/hash-route identity. Do not guess.
      const url = new URL(source);
      if (url.search || url.hash || normalizeUrl(record.canonicalUrl) !== normalizeUrl(source)) return current;
    }
    return !current || String(record.updatedAt).localeCompare(String(current.updatedAt)) > 0 ? record : current;
  }

  function documentIndex(records) {
    return records.map(record => ({
      documentId: record.documentId,
      title: record.title || '',
      canonicalUrl: record.canonicalUrl || '',
      studyType: record.studyType || null,
      annotationCount: Array.isArray(record.annotations) ? record.annotations.length : 0,
      revision: Number(record.revision) || 0,
      updatedAt: record.updatedAt || ''
    })).sort((first, second) =>
      String(second.updatedAt).localeCompare(String(first.updatedAt)) ||
      first.documentId.localeCompare(second.documentId)
    );
  }

  function exportRecords(records) {
    const documents = records.map(cloneJsonLike).sort((first, second) =>
      first.documentId.localeCompare(second.documentId)
    );
    return {
      schemaVersion: 1,
      index: documentIndex(documents),
      documents
    };
  }

  function crossFormatRecordSource(record) {
    if (!record || !shared.automaticCrossFormatRole(record)) fail('INVALID_SOURCE_RECORD');
    return shared.normalizeCrossFormatSource({ documentId: record.documentId,
      documentHash: record.documentHash, doi: record.doi, format: record.sourceFormat, role: shared.automaticCrossFormatRole(record) });
  }

  function hasPdfAnnotationsForPage(record, doi) {
    return Boolean(doi && record?.sourceFormat === 'pdf' && record.annotations?.length &&
      shared.automaticCrossFormatRole(record) === 'main' && record.doi === doi);
  }

  function paperDocuments(records, documentId) {
    let target;
    try { target = crossFormatRecordSource(records.find(row => row.documentId === documentId)); }
    catch (_) { return []; }
    return records.filter(record => {
      try {
        const source = crossFormatRecordSource(record);
        return source.documentHash !== target.documentHash && source.doi === target.doi;
      } catch (_) { return false; }
    }).map(cloneJsonLike);
  }

  async function planCrossFormatOperation(input, getRecord) {
    const documentId = normalizeDocumentId(input.documentId);
    const targetRecord = await getRecord(documentId);
    if (input.operation === 'role') {
      if (!targetRecord || !shared.normalizeCrossFormatPaperDoi(targetRecord.doi) ||
          !['html', 'pdf'].includes(targetRecord.sourceFormat) ||
          !/^(?:sha256:)?[a-f0-9]{64}$/iu.test(targetRecord.documentHash || '') ||
          input.documentHash !== targetRecord.documentHash || !['main', 'supplement'].includes(input.role)) fail('INVALID_SOURCE_RECORD');
      if (input.expectedDocumentRevision !== targetRecord.revision) fail('STALE_DOCUMENT');
      const record = finishMutation({ ...targetRecord, sourceRole: input.role, sourceRoleEvidence: 'user-confirmed-v1' },
        targetRecord.revision, targetRecord.updatedAt);
      return { record, changedRecord: record };
    }
    const target = crossFormatRecordSource(targetRecord);
    const local = input.scope?.kind === 'local';
    if ((!local && input.sourceDocumentId) || (['edit', 'delete'].includes(input.operation) && !local)) fail('LOCAL_SOURCE_REQUIRED');
    const sourceRecord = local ? await getRecord(normalizeDocumentId(input.sourceDocumentId)) : null;
    const source = local ? crossFormatRecordSource(sourceRecord) : shared.normalizeCrossFormatSource(input.source);
    const ordered = [source, target].sort((a, b) => a.documentHash.localeCompare(b.documentHash));
    const candidate = shared.createCrossFormatAssociation({ id: `link-${ordered[0].documentHash}-${ordered[1].documentHash}`,
      source: ordered[0], target: ordered[1], scope: input.scope });
    const owner = local && sourceRecord.documentId.localeCompare(targetRecord.documentId) < 0 ? sourceRecord : targetRecord;
    const links = owner.crossFormatLinks === undefined ? [] : owner.crossFormatLinks;
    if (!Array.isArray(links) || links.length > 1000) fail('INVALID_ASSOCIATIONS');
    const index = links.findIndex(link => link.id === candidate.id && jsonLikeEqual(link.scope, candidate.scope));
    const previous = index < 0 ? null : links[index];
    if (previous) {
      // Validate all persisted fields, including tombstones, before using them.
      shared.revokeCrossFormatAssociation(previous, previous.revision);
      if (!jsonLikeEqual(previous.source, candidate.source) || !jsonLikeEqual(previous.target, candidate.target)) fail('SOURCE_IDENTITY_CHANGED');
    }
    let association = previous || candidate;
    const operation = input.operation || 'link';
    if (!['link', 'state', 'edit', 'delete'].includes(operation)) fail('INVALID_ASSOCIATION_OPERATION');
    if (operation !== 'link' && (!previous || input.expectedAssociationRevision !== previous.revision)) fail('STALE_ASSOCIATION');
    if (operation === 'edit' || operation === 'delete') {
      if (association.state !== 'active') fail('ASSOCIATION_REVOKED');
      if (!Number.isSafeInteger(input.expectedDocumentRevision) || sourceRecord.revision !== input.expectedDocumentRevision) fail('STALE_DOCUMENT');
      const annotation = sourceRecord.annotations.find(row => row.annotationId === input.annotationId);
      if (!annotation) fail('INVALID_ANNOTATION');
      const next = cloneJsonLike(sourceRecord);
      const group = new Set(shared.selectionGroupMembers(next.annotations, annotation).map(row => row.annotationId));
      const clearedNote = operation === 'edit' && annotation.categoryId === null && !input.categoryId &&
        typeof input.note === 'string' && !input.note.trim();
      if (operation === 'delete' || clearedNote) {
        next.annotations = next.annotations.filter(row => !group.has(row.annotationId));
      } else {
        if (typeof input.note !== 'string') fail('INVALID_ANNOTATION');
        if (annotation.note === input.note && (!input.categoryId || input.categoryId === annotation.categoryId)) return { association, record: sourceRecord };
        next.annotations = next.annotations.map(row => group.has(row.annotationId)
          ? shared.normalizeManualAnnotation({ ...row, note: input.note, updatedAt: nextTimestamp(row.updatedAt),
            ...(input.categoryId ? {categoryId:input.categoryId, categorySnapshot:input.categorySnapshot} : {}) }) : row);
      }
      const record = finishMutation(next, sourceRecord.revision, sourceRecord.updatedAt);
      return { association, record, changedRecord: record };
    }
    if (operation === 'state') {
      if (!['active', 'revoked'].includes(input.state)) fail('INVALID_ASSOCIATION_STATE');
      if (association.state !== input.state) {
        if (association.revision >= Number.MAX_SAFE_INTEGER) fail('INVALID_ASSOCIATION');
        association = { ...association, state: input.state, revision: association.revision + 1 };
      }
    }
    if (previous && jsonLikeEqual(previous, association)) return { association };
    if (!previous && links.length >= 1000) fail('ASSOCIATION_LIMIT_REACHED');
    const next = cloneJsonLike(owner);
    next.crossFormatLinks = links.map(cloneJsonLike);
    if (index < 0) next.crossFormatLinks.push(association); else next.crossFormatLinks[index] = association;
    return { association, changedRecord: finishMutation(next, owner.revision, owner.updatedAt) };
  }

  function createMemoryDocumentStore() {
    const records = new Map();
    let mutationTail = Promise.resolve();

    function serialize(operation) {
      const pending = mutationTail.then(operation, operation);
      mutationTail = pending.catch(() => undefined);
      return pending;
    }

    async function settled() {
      await mutationTail;
    }

    async function getDocument(documentId) {
      await settled();
      const record = records.get(normalizeDocumentId(documentId));
      return record ? cloneJsonLike(record) : null;
    }

    async function putDocument(input) {
      return serialize(async () => {
        const normalized = normalizeRecord(input);
        const previous = records.get(normalized.documentId);
        const saved = finishPut(normalized, previous);
        records.set(saved.documentId, saved);
        return cloneJsonLike(saved);
      });
    }

    function planDocumentImport(inputs) {
      return planMigrationDocuments(inputs, async ids => {
        await settled();
        return ids.map(id => records.get(id));
      }, additions => serialize(() => {
        if (additions.some(row => records.has(row.documentId))) fail('MIGRATION_DOCUMENT_CONFLICT');
        for (const row of additions) records.set(row.documentId, cloneJsonLike(row));
      }));
    }

    async function prepareDocumentWithCreationInfo(input) {
      return serialize(async () => {
        const normalized = normalizeRecord(input);
        const createdFromAbsence = !records.has(normalized.documentId);
        const current = createdFromAbsence ? null
          : normalizeRecord(records.get(normalized.documentId));
        const saved = prepareRecord(normalized, current);
        records.set(saved.documentId, saved);
        return { record: cloneJsonLike(saved), createdFromAbsence };
      });
    }

    async function prepareDocument(input) {
      return (await prepareDocumentWithCreationInfo(input)).record;
    }

    async function setStudyType(documentId, studyType, metadata) {
      return serialize(async () => {
        const id = normalizeDocumentId(documentId);
        if (!validStudyType(studyType)) fail('INVALID_STUDY_TYPE');
        const current = records.get(id) || baseRecord(id, metadata);
        const next = mergeMetadata(cloneJsonLike(current), metadata);
        next.studyType = studyType;
        const saved = finishMutation(next, current.revision, current.updatedAt);
        records.set(id, saved);
        return cloneJsonLike(saved);
      });
    }

    async function upsertAnnotation(documentId, annotation, metadata, expectedUpdatedAt, members) {
      return serialize(async () => {
        const id = normalizeDocumentId(documentId);
        const current = records.get(id) || baseRecord(id, metadata);
        const next = writeSelection(cloneJsonLike(current), annotation, metadata, expectedUpdatedAt, members);
        const saved = finishMutation(next, current.revision, current.updatedAt);
        records.set(id, saved);
        return cloneJsonLike(saved);
      });
    }

    async function deleteAnnotation(documentId, annotationId, expectedUpdatedAt, members) {
      return serialize(async () => {
        const id = normalizeDocumentId(documentId);
        const current = records.get(id) || baseRecord(id);
        const next = removeSelection(current, annotationId, expectedUpdatedAt, members);
        const saved = finishMutation(next, current.revision, current.updatedAt);
        records.set(id, saved);
        return cloneJsonLike(saved);
      });
    }

    async function clearAnnotations(documentId) {
      return serialize(async () => {
        const id = normalizeDocumentId(documentId);
        const current = records.get(id) || baseRecord(id);
        const next = cloneJsonLike(current);
        next.annotations = [];
        const saved = finishMutation(next, current.revision, current.updatedAt);
        records.set(id, saved);
        return cloneJsonLike(saved);
      });
    }

    async function allRecords() {
      await settled();
      return [...records.values()].map(cloneJsonLike);
    }

    async function findPageAnnotations(sourceUrl, doi) {
      await settled();
      let found = null, hasPaperAnnotations = false;
      for (const record of records.values()) {
        found = newerAnnotatedSource(found, record, sourceUrl);
        hasPaperAnnotations ||= hasPdfAnnotationsForPage(record, doi);
      }
      return { record: found ? cloneJsonLike(found) : null, hasPaperAnnotations };
    }
    async function findAnnotatedSource(sourceUrl) {
      return (await findPageAnnotations(sourceUrl)).record;
    }

    async function listDocumentIndex() {
      return documentIndex(await allRecords());
    }

    async function listPaperDocuments(documentId) {
      return paperDocuments(await allRecords(), documentId);
    }

    async function crossFormatOperation(input, assertCurrent) {
      return serialize(async () => {
        if (assertCurrent) await assertCurrent();
        const result = await planCrossFormatOperation(input, async id => cloneJsonLike(records.get(id)));
        if (result.changedRecord) records.set(result.changedRecord.documentId, result.changedRecord);
        return cloneJsonLike(result);
      });
    }

    async function exportAll() {
      return exportRecords(await allRecords());
    }

    async function countCategoryReferences(categoryId) {
      const id = String(categoryId || '');
      return (await allRecords()).reduce((count, record) =>
        count + record.annotations.filter(item => item.categoryId === id).length, 0
      );
    }

    return {
      getDocument,
      putDocument,
      planDocumentImport,
      prepareDocument,
      prepareDocumentWithCreationInfo,
      setStudyType,
      upsertAnnotation,
      deleteAnnotation,
      clearAnnotations,
      listDocumentIndex, findAnnotatedSource, findPageAnnotations,
      exportAll,
      countCategoryReferences, listPaperDocuments, crossFormatOperation
    };
  }

  function requestToPromise(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function transactionDone(transaction) {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  function createIndexedDbDocumentStore(indexedDbRef) {
    async function listPaperDocuments(documentId) {
      return paperDocuments(await allRecords(), documentId);
    }

    async function crossFormatOperation(input, assertCurrent) {
      const ids = [...new Set([input.documentId, ...(input.scope?.kind === 'local' && input.operation !== 'role' ? [input.sourceDocumentId] : [])]
        .map(normalizeDocumentId))].sort();
      const operation = async () => {
        if (assertCurrent) await assertCurrent();
        return runTransaction('readwrite', async store => {
        const result = await planCrossFormatOperation(input, id => requestToPromise(store.get(id)));
        if (result.changedRecord) await requestToPromise(store.put(result.changedRecord));
        return cloneJsonLike(result);
        });
      };
      const locked = index => index === ids.length ? operation()
        : withDocumentArchiveLock(indexedDbRef, ids[index], () => locked(index + 1));
      return locked(0);
    }
    function openDatabase() {
      if (typeof shared.openUserDataDatabase !== 'function') {
        return Promise.reject(new Error('USER_DATA_DATABASE_UNAVAILABLE'));
      }
      return shared.openUserDataDatabase(indexedDbRef);
    }

    async function runTransaction(mode, operation) {
      const database = await openDatabase();
      const transaction = database.transaction(DOCUMENT_STORE_NAME, mode);
      const done = transactionDone(transaction);
      try {
        const result = await operation(transaction.objectStore(DOCUMENT_STORE_NAME));
        await done;
        return result;
      } catch (error) {
        await done.catch(() => undefined);
        throw error;
      }
    }

    async function getDocument(documentId) {
      const id = normalizeDocumentId(documentId);
      const result = await runTransaction('readonly', store => requestToPromise(store.get(id)));
      return result ? cloneJsonLike(result) : null;
    }

    async function mutateDocument(documentId, operation) {
      const id = normalizeDocumentId(documentId);
      return withDocumentArchiveLock(indexedDbRef, id, () => runTransaction('readwrite', async store => {
        const current = await requestToPromise(store.get(id));
        const saved = await operation(current ? normalizeRecord(current) : null, id);
        await requestToPromise(store.put(saved));
        return cloneJsonLike(saved);
      }));
    }

    async function putDocument(input) {
      const normalized = normalizeRecord(input);
      return mutateDocument(normalized.documentId, current => finishPut(normalized, current));
    }

    function planDocumentImport(inputs) {
      return planMigrationDocuments(inputs, ids => runTransaction('readonly', store =>
        Promise.all(ids.map(id => requestToPromise(store.get(id))))), additions => {
        // Match crossFormatOperation's lock order. add (never put) also guards
        // against another page creating a record after our read-only check.
        const ids = additions.map(record => record.documentId).sort();
        const write = () => shared.runUserDataTransaction(indexedDbRef, [DOCUMENT_STORE_NAME],
          'readwrite', tx => {
            const store = tx.objectStore(DOCUMENT_STORE_NAME);
            return Promise.all(additions.map(record => requestToPromise(store.add(record))));
          });
        const locked = i => i === ids.length ? write()
          : withDocumentArchiveLock(indexedDbRef, ids[i], () => locked(i + 1));
        return locked(0);
      });
    }

    // Page-age receipts stay local in the existing metadata store. Opening
    // an older document or restoring a backup must never start its expiry.
    async function prepareDocumentWithCreationInfo(input, { visit = false, previewOnly = false } = {}) {
      const normalized = normalizeRecord(input);
      const track = visit && normalized.sourceFormat === 'html' && /^https?:/.test(normalized.canonicalUrl);
      // A still-open reader may rebuild its outline after deletion. Compute
      // its display state without recreating a record or a creation receipt.
      if (track && previewOnly) {
        const existing = await getDocument(normalized.documentId);
        return {record:prepareRecord(normalized,existing),createdFromAbsence:false};
      }
      const write = operation => track
        ? shared.runUserDataTransaction(indexedDbRef, [DOCUMENT_STORE_NAME, META_STORE_NAME], 'readwrite',
          tx => operation(tx.objectStore(DOCUMENT_STORE_NAME), tx.objectStore(META_STORE_NAME)))
        : runTransaction('readwrite', operation);
      return withDocumentArchiveLock(indexedDbRef, normalized.documentId, () => write(async (store, meta) => {
        const before = await requestToPromise(store.get(normalized.documentId));
        // Only raw absence proves creation. Existing empty or invalid records
        // cannot acquire this fact through truthiness or annotation contents.
        const createdFromAbsence = before === undefined;
        const current = createdFromAbsence ? null : normalizeRecord(before);
        const saved = prepareRecord(normalized, current);
        await requestToPromise(store.put(saved));
        if (meta) {
          const key = 'webVisit:' + saved.documentId;
          const previous = await requestToPromise(meta.get(key));
          if (createdFromAbsence || previous && previous.revision === current.revision && previous.updatedAt === current.updatedAt) {
            await requestToPromise(meta.put({key, at: Date.now(), revision: saved.revision, updatedAt: saved.updatedAt}));
          }
        }
        // runTransaction withholds this result until the transaction completes.
        return { record: cloneJsonLike(saved), createdFromAbsence };
      }));
    }

    async function prepareDocument(input) {
      return (await prepareDocumentWithCreationInfo(input)).record;
    }

    async function setStudyType(documentId, studyType, metadata) {
      if (!validStudyType(studyType)) fail('INVALID_STUDY_TYPE');
      return mutateDocument(documentId, (current, id) => {
        const base = current || baseRecord(id, metadata);
        const next = mergeMetadata(cloneJsonLike(base), metadata);
        next.studyType = studyType;
        return finishMutation(next, base.revision, base.updatedAt);
      });
    }

    async function upsertAnnotation(documentId, annotation, metadata, expectedUpdatedAt, members) {
      return mutateDocument(documentId, (current, id) => {
        const base = current || baseRecord(id, metadata);
        return finishMutation(
          writeSelection(cloneJsonLike(base), annotation, metadata, expectedUpdatedAt, members),
          base.revision,
          base.updatedAt
        );
      });
    }

    async function deleteAnnotation(documentId, annotationId, expectedUpdatedAt, members) {
      return mutateDocument(documentId, (current, id) => {
        const base = current || baseRecord(id);
        const next = removeSelection(base, annotationId, expectedUpdatedAt, members);
        return finishMutation(next, base.revision, base.updatedAt);
      });
    }

    async function clearAnnotations(documentId) {
      return mutateDocument(documentId, (current, id) => {
        const base = current || baseRecord(id);
        const next = cloneJsonLike(base);
        next.annotations = [];
        return finishMutation(next, base.revision, base.updatedAt);
      });
    }

    async function webVisitIndex({measure=true} = {}) {
      return shared.runUserDataTransaction(indexedDbRef, [DOCUMENT_STORE_NAME, META_STORE_NAME], 'readonly', async tx => {
        const markers = await requestToPromise(tx.objectStore(META_STORE_NAME)
          .getAll(IDBKeyRange.bound('webVisit:', 'webVisit:\uffff')));
        const visits = new Map(markers.map(item => [item.key.slice(9),item]));
        const results = [];
        const summarize = row => {
            const receipt = visits.get(row.documentId);
            const temporary = receipt && receipt.revision === row.revision && receipt.updatedAt === row.updatedAt;
            return {documentId:row.documentId, documentHash:row.documentHash, paperWorkspaceId:row.paperWorkspaceId,
              doi:row.doi, canonicalUrl:row.canonicalUrl, title:row.title, revision:row.revision,
              updatedAt:row.updatedAt, annotationCount:row.annotations?.length || 0,
              studyType:row.studyType, linked:Boolean(row.crossFormatLinks?.length || row.sourceRoleEvidence === 'user-confirmed-v1'),
              bytes:measure ? new TextEncoder().encode(JSON.stringify(row)).length : 0, visited:receipt?.at || 0,
              lastUsedAt:Math.max(receipt?.at || 0,Date.parse(row.updatedAt) || 0), temporary:Boolean(temporary)};
        };
        // Do not materialize the entire annotation database or stringify PDFs.
        return new Promise((resolve,reject) => {
          const request = tx.objectStore(DOCUMENT_STORE_NAME).openCursor();
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) return resolve(results);
            const row = cursor.value;
            if (row.sourceFormat === 'html' && !row.sourceIdentity && /^https?:/.test(row.canonicalUrl)) {
              results.push(summarize(row));
            }
            cursor.continue();
          };
        });
      });
    }

    async function allRecords() {
      const records = await runTransaction('readonly', store =>
        requestToPromise(store.getAll())
      );
      return records.map(record => normalizeRecord(record));
    }

    async function findAnnotatedSource(sourceUrl) {
      return (await findPageAnnotations(sourceUrl)).record;
    }
    async function findPageAnnotations(sourceUrl, doi) {
      // A cursor keeps memory bounded; never materialize every saved annotation
      // just to restore one page. This lookup does not create browsing records.
      return runTransaction('readonly', store => new Promise((resolve, reject) => {
        let found = null, hasPaperAnnotations = false;
        const request = store.openCursor();
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) { resolve({record:found ? cloneJsonLike(found) : null, hasPaperAnnotations}); return; }
          hasPaperAnnotations ||= hasPdfAnnotationsForPage(cursor.value, doi);
          found = newerAnnotatedSource(found, cursor.value, sourceUrl);
          cursor.continue();
        };
      }));
    }

    // Read identity and revision only. Load the annotations for a matching
    // workspace on demand, without refreshing the page's retention timestamp.
    function listLibraryAnnotations() {
      return shared.runUserDataTransaction(indexedDbRef,[DOCUMENT_STORE_NAME],'readonly',tx =>
        new Promise((resolve,reject) => {
          const results = [];
          const request = tx.objectStore(DOCUMENT_STORE_NAME).openCursor();
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) return resolve(results);
            const row = cursor.value;
            if (!row.sourceIdentity) {
              const {documentId,documentHash,paperWorkspaceId,sourceFormat,title,canonicalUrl,revision,updatedAt} = row;
              results.push({documentId,documentHash,paperWorkspaceId,sourceFormat,title,canonicalUrl,revision,
                updatedAt,annotationCount:row.annotations?.length || 0});
            }
            cursor.continue();
          };
        }));
    }

    async function listDocumentIndex() {
      return documentIndex(await allRecords());
    }

    async function exportAll() {
      return exportRecords(await allRecords());
    }

    async function countCategoryReferences(categoryId) {
      const id = String(categoryId || '');
      return (await allRecords()).reduce((count, record) =>
        count + record.annotations.filter(item => item.categoryId === id).length, 0
      );
    }

    return {
      getDocument,
      putDocument,
      planDocumentImport,
      prepareDocument,
      prepareDocumentWithCreationInfo,
      setStudyType,
      upsertAnnotation,
      deleteAnnotation,
      clearAnnotations,
      listDocumentIndex, listLibraryAnnotations, findAnnotatedSource, findPageAnnotations, webVisitIndex,
      exportAll,
      countCategoryReferences, listPaperDocuments, crossFormatOperation
    };
  }

  return {
    DOCUMENT_DATABASE_NAME,
    DOCUMENT_DATABASE_VERSION,
    DOCUMENT_STORE_NAME,
    META_STORE_NAME,
    // Restore batches reuse the same validation/version rules inside their
    // shared IndexedDB transaction; these helpers perform no I/O.
    normalizeDocumentRecord: normalizeRecord,
    finalizeDocumentRecordForWrite: finishPut,
    withDocumentArchiveLock,
    createMemoryDocumentStore,
    createIndexedDbDocumentStore
  };
});
