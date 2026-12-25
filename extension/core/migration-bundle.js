(function attach(root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory(root) {
  const MIGRATION_BUNDLE_KIND = 'sci-logic-highlighter-migration';
  const MIGRATION_SCHEMA_VERSION = 1;
  const MAX_MIGRATION_BUNDLE_BYTES = 20 * 1024 * 1024;
  const ENCRYPTED_MIGRATION_KIND = 'brevess-encrypted-migration-v1';
  const MAX_MIGRATION_FILE_BYTES = 30 * 1024 * 1024;
  const BLOCKED_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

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

  function clonePortable(value, depth = 0) {
    if (depth > 50) fail('MIGRATION_BUNDLE_TOO_DEEP');
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (Array.isArray(value)) return value.map(item => clonePortable(item, depth + 1));
    if (!isPlainObject(value)) return null;
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !BLOCKED_KEYS.has(key))
      .map(([key, item]) => [key, clonePortable(item, depth + 1)]));
  }

  function byteLength(value) {
    const serialized = JSON.stringify(value);
    if (typeof TextEncoder === 'function') return new TextEncoder().encode(serialized).byteLength;
    if (typeof Buffer !== 'undefined') return Buffer.byteLength(serialized, 'utf8');
    return serialized.length * 2;
  }

  function validateMigrationBundle(input) {
    if (!isPlainObject(input) || input.kind !== MIGRATION_BUNDLE_KIND ||
        input.schemaVersion !== MIGRATION_SCHEMA_VERSION) {
      fail('INVALID_MIGRATION_SCHEMA');
    }
    if (!isPlainObject(input.settings)) fail('INVALID_MIGRATION_SETTINGS');
    if (input.restrictions != null && !isPlainObject(input.restrictions)) fail('INVALID_MIGRATION_SETTINGS');
    if (!isPlainObject(input.documents) || !Array.isArray(input.documents.documents)) {
      fail('INVALID_MIGRATION_DOCUMENTS');
    }
    if (!Array.isArray(input.feedbackSamples)) fail('INVALID_MIGRATION_FEEDBACK');
    const exportedAt = String(input.exportedAt || '');
    if (!exportedAt || !Number.isFinite(Date.parse(exportedAt))) {
      fail('INVALID_MIGRATION_TIMESTAMP');
    }
    const bundle = {
      schemaVersion: MIGRATION_SCHEMA_VERSION,
      kind: MIGRATION_BUNDLE_KIND,
      exportedAt,
      extensionVersion: String(input.extensionVersion || '').slice(0, 80),
      containsSecrets: input.containsSecrets !== false,
      ...(isPlainObject(input.restrictions) ? {restrictions:clonePortable(input.restrictions)} : {}),
      directoryHandleExcluded: true,
      settings: clonePortable(input.settings),
      documents: clonePortable(input.documents),
      feedbackSamples: clonePortable(input.feedbackSamples)
    };
    if (!bundle.containsSecrets) {
      bundle.settings = root.SciLLM.stripCredentialFields(bundle.settings);
    }
    if (byteLength(bundle) > MAX_MIGRATION_BUNDLE_BYTES) fail('MIGRATION_BUNDLE_TOO_LARGE');
    return bundle;
  }

  function createMigrationBundle(input = {}) {
    if (!isPlainObject(input.settings)) fail('INVALID_MIGRATION_SETTINGS');
    return validateMigrationBundle({
      schemaVersion: MIGRATION_SCHEMA_VERSION,
      kind: MIGRATION_BUNDLE_KIND,
      exportedAt: input.exportedAt || new Date().toISOString(),
      extensionVersion: input.extensionVersion || '',
      settings: input.settings,
      restrictions: input.restrictions,
      documents: input.documents || { schemaVersion: 1, index: [], documents: [] },
      feedbackSamples: input.feedbackSamples || []
    });
  }

  function localOnlySettings(settings) {
    return {...settings,mode:'regex',consentGranted:false,autoAnalyze:false};
  }

  // Interactive settings can fall back to defaults. A malformed file must not
  // turn that fallback into a confirmed replacement of a researcher's edits.
  function checkImportedSettings(input, policy) {
    const invalid = () => fail('INVALID_MIGRATION_SETTINGS');
    const strings = (row, keys) => {
      if (!isPlainObject(row) ||
          keys.some(key => row[key] !== undefined && typeof row[key] !== 'string')) invalid();
    };
    const list = (value, keys) => {
      if (value === undefined) return;
      if (!Array.isArray(value)) invalid();
      for (const row of value) strings(row, keys);
    };
    const known = root.SciLLM.createDefaultSettings();
    if (!Object.keys(input).some(key => key !== 'version' &&
        (Object.hasOwn(known, key) || ['providerId', 'providers', 'taskRoutes'].includes(key)))) invalid();
    // The engine mode is distinct from readerPrompt.mode. Validate it
    // before localOnlySettings forces offline operation on every import.
    if (input.mode !== undefined && !['regex', 'llm'].includes(input.mode)) invalid();
    const prompt = input.readerPrompt;
    if (prompt !== undefined) {
      strings(prompt, ['context', 'mode']);
      for (const group of [prompt.edits, prompt.combinations]) {
        if (group === undefined) continue;
        if (!isPlainObject(group)) invalid();
        for (const edit of Object.values(group)) {
          strings(edit, ['prompt', 'templateId', 'highlightTemplateId']);
        }
      }
    }
    // Missing legacy fields and deliberately empty menus are allowed. A
    // supplied malformed row must not be converted to a built-in default.
    for (const menu of [input.articleChatQuickPrompts, input.displayQuickPrompts]) {
      list(menu, ['id', 'name', 'prompt']);
    }
    list(input.literatureNoteTemplates, ['id', 'name', 'studyFamily']);
    for (const template of input.literatureNoteTemplates || []) {
      list(template.fields, ['id', 'label', 'prompt', 'placeholder']);
    }
    const ids = new Set();
    for (const { categoryId, name } of input.customCategories || []) {
      if (typeof categoryId !== 'string' || !/^[a-z][a-z0-9_]*$/.test(categoryId) ||
          ids.has(categoryId) || typeof name !== 'string' || !name.trim()) invalid();
      ids.add(categoryId);
    }
    for (const profile of Object.values(input.profiles || {})) {
      if (!isPlainObject(profile) || (profile.config !== undefined && !isPlainObject(profile.config)) ||
          (profile.config?.model !== undefined && typeof profile.config.model !== 'string')) invalid();
    }
    for (const entries of [input.taskRoutes, input.taskPolicies]) {
      if (entries && Object.values(entries).some(value => !isPlainObject(value))) invalid();
    }
    for (const list of [policy?.domains, policy?.onlineSpeechSites]) {
      if (list !== undefined && (!Array.isArray(list) ||
          list.some(domain => typeof domain !== 'string' || !domain.trim()))) invalid();
    }
  }

  // Stage the real settings writer against a snapshot. This also prepares its
  // scrubbed V5 backup, without touching storage or exposing secrets to the UI.
  async function prepareMigrationImport(bundle, previous, documentStore, corpusStore) {
    const api = root.SciLLM;
    if (bundle.documents.schemaVersion !== undefined && bundle.documents.schemaVersion !== 1) {
      fail('INVALID_MIGRATION_DOCUMENTS');
    }
    const input = bundle.settings;
    const policy = bundle.restrictions;
    if ((input.version !== undefined && (!['number', 'string'].includes(typeof input.version) ||
        !/^[1-6]$/.test(String(input.version)))) ||
        Number(previous.sciLlmSettingsV2?.version) > 6 ||
        ['profiles', 'taskPolicies', 'taskRoutes'].some(key =>
          input[key] !== undefined && !isPlainObject(input[key])) ||
        ['profileOrder', 'customCategories', 'selectedCategoryIds'].some(key =>
          input[key] !== undefined && !Array.isArray(input[key])) ||
        input.customCategories?.some(category => !isPlainObject(category)) ||
        ['profileOrder', 'selectedCategoryIds'].some(key =>
          input[key]?.some(id => typeof id !== 'string'))) fail('INVALID_MIGRATION_SETTINGS');
    checkImportedSettings(input, policy);
    let payload, settings, publicSettings, privacy;
    try {
      if (policy) {
        const normalized = api.normalizeOutboundPolicy(policy);
        for (const key of ['strictLocal', 'minimize', 'dailyRequests', 'siteRequests', 'dailyBudget']) {
          if (policy[key] !== undefined && policy[key] !== normalized[key]) fail('INVALID_MIGRATION_SETTINGS');
        }
      }
      privacy = api.migrationPrivacyChanges(previous.brevessOutboundPolicyV1, policy);
      settings = await api.saveSettings({
        async get() { return previous; },
        async set(changes) { payload = changes; }
      }, localOnlySettings(input));
      if (Object.keys(input.profiles || {}).some(id => !Object.hasOwn(settings.profiles, id))) {
        fail('INVALID_MIGRATION_SETTINGS');
      }
      publicSettings = api.toPublicSettings(settings);
    } catch (_) { fail('INVALID_MIGRATION_SETTINGS'); }
    const documents = await documentStore.planDocumentImport(bundle.documents.documents);
    const feedback = await corpusStore.planFeedbackImport(bundle.feedbackSamples, bundle.exportedAt);
    return {
      documents, feedback, privacy, payload, settings, publicSettings,
      counts: {
        importedDocuments: documents.ids.length,
        importedFeedback: feedback.ids.length,
        skippedDocuments: bundle.documents.documents.length - documents.ids.length,
        skippedFeedback: bundle.feedbackSamples.length - feedback.ids.length
      }
    };
  }

  function createSafeMigration(input) {
    const safe = root.SciLLM.stripCredentialFields(input);
    // Keep origin protections without exporting positive speech permissions.
    if (safe.restrictions) delete safe.restrictions.onlineSpeechSites;
    return validateMigrationBundle({...createMigrationBundle(safe),
      settings:localOnlySettings(safe.settings),containsSecrets:false});
  }

  async function transferKey(codec, passphrase, salt, usage) {
    const bytes = await codec.derivePortableConfigKey(passphrase,{salt});
    try { return await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,[usage]); }
    finally { bytes.fill(0); }
  }

  async function sealMigration(bundle, passphrase, codec) {
    const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
    const key=await transferKey(codec,passphrase,salt,'encrypt');
    const data=validateMigrationBundle({...bundle,settings:localOnlySettings(bundle.settings)});
    const text=new TextEncoder();
    const encrypted=await crypto.subtle.encrypt({
      name:'AES-GCM',iv,additionalData:text.encode(ENCRYPTED_MIGRATION_KIND)
    },key,text.encode(JSON.stringify(data)));
    return {kind:ENCRYPTED_MIGRATION_KIND,salt:codec.toBase64(salt),iv:codec.toBase64(iv),ciphertext:codec.toBase64(encrypted)};
  }

  async function openMigration(envelope,passphrase,codec) {
    if (envelope?.kind!==ENCRYPTED_MIGRATION_KIND || typeof envelope.ciphertext!=='string' ||
        envelope.ciphertext.length>MAX_MIGRATION_FILE_BYTES || envelope.salt?.length!==24 ||
        envelope.iv?.length!==16) fail('INVALID_MIGRATION_SCHEMA');
    const salt=codec.fromBase64(envelope.salt),iv=codec.fromBase64(envelope.iv);
    if (salt.length!==16 || iv.length!==12) fail('INVALID_MIGRATION_SCHEMA');
    const key=await transferKey(codec,passphrase,salt,'decrypt');
    const plain=await crypto.subtle.decrypt({
      name:'AES-GCM',iv,additionalData:new TextEncoder().encode(ENCRYPTED_MIGRATION_KIND)
    },key,codec.fromBase64(envelope.ciphertext));
    return validateMigrationBundle(JSON.parse(new TextDecoder().decode(plain)));
  }

  // Keep the preview and confirmation protocol together. Only the router
  // supplies access to its stores, write queue and document receipts.
  function createMigrationImporter({
    documentStore, corpusStore, storageGetOne, storageSetOne, cryptoImpl,
    cloneJsonLike, jsonLikeEqual, invalidateDocumentCreationReceipts, serializeAllMutations
  }) {
    let migrationPreview = null;

    function migrationFailure(code) {
      return Object.assign(new Error(code), { code });
    }

    async function migrationTarget() {
      const keys = ['sciLlmSettingsV2', root.SciLLM.V5_SETTINGS_BACKUP_KEY,
        'brevessOutboundPolicyV1', 'brevessAiPrivacyAcknowledgementV1'];
      const rows = await Promise.all(keys.map(storageGetOne));
      return Object.fromEntries(keys.map((key, i) => [key, cloneJsonLike(rows[i][key])]));
    }

    async function writeMigrationSettings(changes) {
      await storageSetOne(changes);
      const stored = await migrationTarget();
      if (!Object.keys(changes).every(key => jsonLikeEqual(stored[key], changes[key]))) {
        throw migrationFailure('MIGRATION_SETTINGS_WRITE_FAILED');
      }
    }

    return async function importMigration(message) {
      // An older worker only accepts "bundle". Never send it a writable
      // payload during preview. Existing one-step callers still get all checks.
      const preview = Object.hasOwn(message, 'previewBundle');
      const confirm = Object.hasOwn(message, 'confirmedBundle');
      const bundle = validateMigrationBundle(preview ? message.previewBundle
        : confirm ? message.confirmedBundle : message.bundle);
      const run = async () => {
        let previous, plan;
        try {
          previous = await migrationTarget();
          plan = await prepareMigrationImport(bundle, previous, documentStore, corpusStore);
          if (preview || confirm) {
            // Bind the last dialog to both the file and the local state. Keep
            // only a digest in this worker, never a second copy of credentials.
            const bytes = new TextEncoder().encode(JSON.stringify([
              bundle, previous, plan.documents.ids, plan.feedback.ids
            ]));
            const digest = [...new Uint8Array(await cryptoImpl.subtle.digest('SHA-256', bytes))].join('.');
            if (preview) {
              migrationPreview = { id: cryptoImpl.randomUUID(), digest };
              return { previewId: migrationPreview.id, ...plan.counts };
            }
            if (message.previewId !== migrationPreview?.id || digest !== migrationPreview?.digest) {
              throw migrationFailure('MIGRATION_PREVIEW_STALE');
            }
          }
          if (!jsonLikeEqual(previous, await migrationTarget())) throw migrationFailure('MIGRATION_PREVIEW_STALE');
        } catch (error) {
          if (/^(?:INVALID_MIGRATION_|MIGRATION_)/.test(error?.code)) throw error;
          throw migrationFailure('MIGRATION_PREFLIGHT_FAILED');
        }
        migrationPreview = null;
        // These databases and extension settings do not share a transaction.
        // Lock first, commit each insert-only batch, then replace settings.
        // A failed later stage can be retried without undoing intervening edits.
        let failure = 'MIGRATION_PRIVACY_FAILED';
        try {
          await writeMigrationSettings(plan.privacy);
          invalidateDocumentCreationReceipts();
          failure = 'MIGRATION_DOCUMENT_WRITE_FAILED';
          // Import is local only. Mirroring either documents or categories
          // starts a two-way flush. Bundle and folder revisions have no common
          // history, so either copy could overwrite the other without review.
          await plan.documents.commit();
          failure = 'MIGRATION_FEEDBACK_WRITE_FAILED';
          await plan.feedback.commit();
          failure = 'MIGRATION_SETTINGS_WRITE_FAILED';
          const latest = await migrationTarget();
          if (!jsonLikeEqual(latest.sciLlmSettingsV2, previous.sciLlmSettingsV2) ||
              !jsonLikeEqual(latest[root.SciLLM.V5_SETTINGS_BACKUP_KEY], previous[root.SciLLM.V5_SETTINGS_BACKUP_KEY])) {
            throw migrationFailure(failure);
          }
          const privacy = root.SciLLM.migrationPrivacyChanges(latest.brevessOutboundPolicyV1,
            plan.privacy.brevessOutboundPolicyV1);
          await writeMigrationSettings({ ...plan.payload, ...privacy });
        } catch (_) {
          // A different settings context can revoke the block during a batch.
          // Preserve any stricter limits it set. Never claim a safe retry if
          // storage cannot confirm the block after a possible partial write.
          if (failure !== 'MIGRATION_PRIVACY_FAILED') {
            try {
              const latest = await migrationTarget();
              if (!Object.keys(plan.privacy).every(key => jsonLikeEqual(latest[key], plan.privacy[key]))) {
                await writeMigrationSettings(root.SciLLM.migrationPrivacyChanges(
                  latest.brevessOutboundPolicyV1, plan.privacy.brevessOutboundPolicyV1));
              }
            } catch (_) { throw migrationFailure('MIGRATION_PRIVACY_UNCONFIRMED'); }
          }
          throw migrationFailure(failure);
        }
        return { imported: true, ...plan.counts, settings: plan.publicSettings, directoryHandleRestored: false };
      };
      return preview ? run() : serializeAllMutations(run);
    };
  }

  return {
    createSafeMigration, sealMigration, openMigration, localOnlySettings, prepareMigrationImport, createMigrationImporter,
    ENCRYPTED_MIGRATION_KIND, MAX_MIGRATION_FILE_BYTES,
    MIGRATION_BUNDLE_KIND,
    MIGRATION_SCHEMA_VERSION,
    MAX_MIGRATION_BUNDLE_BYTES,
    createMigrationBundle,
    validateMigrationBundle
  };
});
