(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  (root.SciLLM ||= {}).createFigureLedgers = factory;
})(globalThis, function createFigureLedgers({
    figureProviderAttemptLedgerError,
    FIGURE_PROVIDER_ATTEMPT_STORAGE_TIMEOUT_MS,
    isPlainObject,
    FIGURE_PROVIDER_ATTEMPT_HARD_LIMIT,
    FIGURE_RETRYABLE_TRANSPORT_FAILURES,
    FIGURE_LOGICAL_REQUEST_LEDGER_KEY,
    canonicalStrongJson,
    FIGURE_PROVIDER_ATTEMPT_LEDGER_VERSION,
    FIGURE_OWNER_AUTHORITY_CAPACITY,
    FIGURE_RECEIPT_CAPACITY,
    shared,
    FIGURE_PROVIDER_ATTEMPT_RECEIPTS_PER_OPERATION,
    FIGURE_PROVIDER_ATTEMPT_LEDGER_KEY,
    figureLogicalDispatchAdmissions
}) {
  // Serialize all routers sharing the same storage area. The two journals
  // have separate locks but share the router's dispatch admission map.
  const figureProviderAttemptLedgerTails = new WeakMap();
  const figureLogicalRequestLedgerTails = new WeakMap();

  function figureLogicalInputProjection(value) {
    if (Array.isArray(value)) return value.map(figureLogicalInputProjection);
    if (!value || typeof value !== 'object') return value;
    const projected = {};
    for (const [key, item] of Object.entries(value)) {
      // These are validated before dispatch and CAS, but reopening the same
      // PDF changes their incarnation without changing the scientific input.
      if (['documentGeneration', 'semanticRevision', 'assetId', 'semanticContextDigest',
        'setDigest', 'workspaceLifecycle', 'baseWorkspaceRevision'].includes(key)) continue;
      if (key === 'pdfEvidenceBinding') {
        projected[key] = { documentHash: item?.binding?.documentHash || item?.documentHash || '' };
      } else projected[key] = figureLogicalInputProjection(item);
    }
    return projected;
  }

  function figureDispatchesForProof(adapter, dispatchCollector) {
    const budget = adapter?.figureProviderAttemptBudget || null;
    const durableBinding = adapter?.figureProviderAttemptBinding || null;
    if (!budget || !durableBinding || !(dispatchCollector instanceof Map)) return [];
    return [...dispatchCollector.values()]
      .map(entry => ({
        attemptNumber: entry.attemptNumber,
        dispatchDigest: entry.dispatchDigest
      }));
  }

  function createFigureLogicalRequestLedger({ storageArea, getRuntimeLastError = () => null, lockManager = globalThis.navigator?.locks } = {}) {
    const fail = code => figureProviderAttemptLedgerError(code);
    function call(method, argument) {
      if (typeof storageArea?.[method] !== 'function') return Promise.reject(fail());
      return new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => finish(fail()), FIGURE_PROVIDER_ATTEMPT_STORAGE_TIMEOUT_MS);
        const finish = (error, value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (error) reject(fail()); else resolve(value);
        };
        try {
          const pending = storageArea[method](argument, value => finish(getRuntimeLastError?.(), value));
          if (pending?.then) pending.then(value => finish(null, value), error => finish(error));
        } catch (error) { finish(error); }
      });
    }
    const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
    const validDispatchPanels = value => Array.isArray(value) && value.length <= 52 &&
      value.every(panel => typeof panel === 'string' && /^[A-Z]{1,2}$/u.test(panel)) &&
      new Set(value).size === value.length;
    // Scheduling metadata shares the original ledger transaction. Consumption
    // derives from distinct attempt links; no second counter can reset/drift.
    function validWindow(window) {
      const owner = window?.ownerScope;
      return isPlainObject(window) && hash(window.key) &&
        typeof window.id === 'string' && /^[a-zA-Z0-9:._-]{1,100}$/u.test(window.id) &&
        Array.isArray(window.figureIds) && window.figureIds.length > 0 && window.figureIds.length <= 512 &&
        window.figureIds.every(id => typeof id === 'string' && id.length > 0 && id.length <= 160) &&
        new Set(window.figureIds).size === window.figureIds.length &&
        Number.isSafeInteger(window.maxPhysicalCalls) && window.maxPhysicalCalls >= 1 &&
        window.maxPhysicalCalls <= FIGURE_PROVIDER_ATTEMPT_HARD_LIMIT &&
        hash(window.planDigest) && hash(window.ownerDigest) && isPlainObject(owner) &&
        typeof owner.senderExtensionId === 'string' && owner.senderExtensionId.length > 0 &&
        Number.isSafeInteger(owner.senderTabId) && owner.senderTabId >= 0 &&
        Number.isSafeInteger(owner.senderFrameId) && owner.senderFrameId >= 0 &&
        typeof owner.senderDocumentId === 'string' && owner.senderDocumentId.length > 0 &&
        Number.isSafeInteger(owner.workspaceLifecycle) && owner.workspaceLifecycle >= 0;
    }
    function validReservationOwner(value) {
      const owner = value?.ownerScope;
      return isPlainObject(value) && hash(value.browserSessionId) && isPlainObject(owner) &&
        typeof owner.senderExtensionId === 'string' && owner.senderExtensionId.length > 0 && owner.senderExtensionId.length <= 160 &&
        Number.isSafeInteger(owner.senderTabId) && owner.senderTabId >= 0 &&
        Number.isSafeInteger(owner.senderFrameId) && owner.senderFrameId >= 0 &&
        typeof owner.senderDocumentId === 'string' && owner.senderDocumentId.length > 0 && owner.senderDocumentId.length <= 160 &&
        Number.isSafeInteger(owner.workspaceLifecycle) && owner.workspaceLifecycle >= 0;
    }
    function markRetired(entry, reason) {
      if (entry.status !== 'claimed' || entry.ownerRetired) return false;
      entry.status = 'unknown';
      entry.ownerRetired = { reason };
      return true;
    }
    function windowReservations(ledger, key) {
      return new Set(ledger.targets.flatMap(target => target.attempts)
        .filter(entry => entry.executionWindow?.key === key).map(entry => entry.executionWindow.reservation));
    }
    function windowFailure(code = 'FIGURE_EXECUTION_WINDOW_INVALID') { return fail(code); }
    function normalize(value) {
      if (value === undefined) return { version: 1, targets: [], scopes: [] };
      if (!isPlainObject(value) || value.version !== 1 || !Array.isArray(value.targets) ||
          !Array.isArray(value.scopes) || value.targets.length > 512 || value.scopes.length > 128) throw fail();
      if (value.windows !== undefined && (!Array.isArray(value.windows) || value.windows.length > 128 ||
          value.windows.some(window => !validWindow(window) || !['', 'exhausted', 'cancelled', 'retired'].includes(window.terminal)) ||
          new Set(value.windows.map(window => window.key)).size !== value.windows.length)) throw fail();
      const seen = new Set();
      for (const scope of value.scopes) {
        if (!hash(scope.key) || seen.has(scope.key) || !Number.isSafeInteger(scope.used) ||
            scope.used < 0 || scope.used > FIGURE_PROVIDER_ATTEMPT_HARD_LIMIT ||
            !Number.isSafeInteger(scope.tokenLimit) || scope.tokenLimit < 1 ||
            !Number.isSafeInteger(scope.reservedOutputTokens) || scope.reservedOutputTokens < 0 ||
            scope.reservedOutputTokens > scope.tokenLimit) throw fail();
        seen.add(scope.key);
      }
      seen.clear();
      for (const target of value.targets) {
        if (!hash(target.key) || seen.has(target.key) || !hash(target.scopeKey) ||
            !value.scopes.some(scope => scope.key === target.scopeKey) ||
            !Number.isSafeInteger(target.limit) || target.limit < 1 || target.limit > FIGURE_PROVIDER_ATTEMPT_HARD_LIMIT ||
            !Number.isSafeInteger(target.tokenLimit) || target.tokenLimit < 1 ||
            !Array.isArray(target.attempts) || target.attempts.length > target.limit) throw fail();
        seen.add(target.key);
        for (const entry of target.attempts) {
          if (!hash(entry.actor) || !hash(entry.physicalDigest) ||
              !['claimed', 'unknown', 'responded', 'sealed'].includes(entry.status) ||
              !Number.isSafeInteger(entry.reservedOutputTokens) || entry.reservedOutputTokens < 1 ||
              typeof entry.usageKnown !== 'boolean' ||
              (entry.inputTokensProvided !== undefined && typeof entry.inputTokensProvided !== 'boolean') ||
              (entry.outputTokensProvided !== undefined && typeof entry.outputTokensProvided !== 'boolean') ||
              !Number.isSafeInteger(entry.knownInputTokens) || entry.knownInputTokens < 0 ||
              !Number.isSafeInteger(entry.knownOutputTokens) || entry.knownOutputTokens < 0 ||
              (entry.proofDigest && !hash(entry.proofDigest))) throw fail();
          if (entry.reservationOwner !== undefined && !validReservationOwner(entry.reservationOwner)) throw fail();
          if (entry.ownerRetired !== undefined && (!entry.reservationOwner || !isPlainObject(entry.ownerRetired) ||
              Object.keys(entry.ownerRetired).length !== 1 || !['tab_retired', 'document_replaced', 'browser_session_changed'].includes(entry.ownerRetired.reason) ||
              entry.status !== 'unknown')) throw fail();
          if (entry.executionWindow !== undefined) {
            const link = entry.executionWindow, window = value.windows?.find(window => window.key === link.key);
            if (!window || !Number.isSafeInteger(link.reservation) || link.reservation < 1 ||
                link.reservation > window.maxPhysicalCalls || typeof link.operationId !== 'string' || !link.operationId) throw fail();
          }
          if (!['', 'checkpoint', 'cache'].includes(entry.proofKind) ||
              (entry.dispatchPanels !== undefined && !validDispatchPanels(entry.dispatchPanels))) throw fail();
          if (entry.transportFailure !== undefined && (!FIGURE_RETRYABLE_TRANSPORT_FAILURES.has(entry.transportFailure) ||
              entry.status !== 'unknown')) throw fail();
          if (entry.explicitResume !== undefined) {
            const link = entry.explicitResume;
            const index = target.attempts.indexOf(entry);
            if (!isPlainObject(link) || !hash(link.intentDigest) || !hash(link.priorDigest) ||
                !Array.isArray(link.priorNumbers) || !link.priorNumbers.length ||
                new Set(link.priorNumbers).size !== link.priorNumbers.length ||
                link.priorNumbers.some(number => !Number.isSafeInteger(number) || number < 1 || number > index ||
                  !['unknown', 'responded'].includes(target.attempts[number - 1]?.status) ||
                  target.attempts[number - 1].actor === entry.actor) ||
                !Number.isSafeInteger(link.remainingCalls) || link.remainingCalls < 1 ||
                !Number.isSafeInteger(link.remainingTokens) || link.remainingTokens < entry.reservedOutputTokens ||
                !Number.isSafeInteger(link.remainingScopeCalls) || link.remainingScopeCalls < 1 ||
                !Number.isSafeInteger(link.remainingScopeTokens) || link.remainingScopeTokens < entry.reservedOutputTokens ||
                entry.retryOf !== undefined || target.attempts.some((other, i) => i < index &&
                  other.explicitResume?.intentDigest === link.intentDigest)) throw fail();
          }
          if (entry.retryOf !== undefined) {
            const parent = target.attempts[entry.retryOf - 1];
            if (!Number.isSafeInteger(entry.retryOf) || entry.retryOf < 1 || entry.retryOf > target.attempts.indexOf(entry) ||
                !parent?.transportFailure || parent.retryOf || parent.actor !== entry.actor ||
                parent.physicalDigest !== entry.physicalDigest || parent.reservedOutputTokens !== entry.reservedOutputTokens ||
                JSON.stringify(parent.dispatchPanels || []) !== JSON.stringify(entry.dispatchPanels || [])) throw fail();
          }
        }
        if (target.attempts.filter(entry => entry.retryOf).length > 1) throw fail();
        if (target.attempts.reduce((sum, entry) => sum + entry.reservedOutputTokens, 0) > target.tokenLimit) throw fail();
      }
      for (const scope of value.scopes) {
        const attempts = value.targets.filter(target => target.scopeKey === scope.key).flatMap(target => target.attempts);
        if (scope.used !== attempts.length || scope.reservedOutputTokens !==
            attempts.reduce((sum, entry) => sum + entry.reservedOutputTokens, 0)) throw fail();
      }
      for (const window of value.windows || []) {
        const reservations = windowReservations(value, window.key);
        if (reservations.size < 1 || reservations.size > window.maxPhysicalCalls ||
            [...reservations].some(number => number > reservations.size) ||
            (window.terminal === 'exhausted' && reservations.size !== window.maxPhysicalCalls)) throw fail();
        for (const number of reservations) {
          const attempts = value.targets.flatMap(target => target.attempts)
            .filter(entry => entry.executionWindow?.key === window.key && entry.executionWindow.reservation === number);
          if (new Set(attempts.map(entry => entry.actor)).size !== 1 ||
              new Set(attempts.map(entry => entry.physicalDigest)).size !== 1 ||
              new Set(attempts.map(entry => entry.executionWindow.operationId)).size !== 1) throw fail();
        }
      }
      return structuredClone(value);
    }
    async function mutate(action) {
      const previous = figureLogicalRequestLedgerTails.get(storageArea) || Promise.resolve();
      const transaction = async () => {
        const raw = await call('get', FIGURE_LOGICAL_REQUEST_LEDGER_KEY);
        const ledger = normalize(raw?.[FIGURE_LOGICAL_REQUEST_LEDGER_KEY]);
        const outcome = action(ledger);
        if (outcome.write) await call('set', { [FIGURE_LOGICAL_REQUEST_LEDGER_KEY]: ledger });
        if (outcome.error) throw outcome.error;
        return outcome.value;
      };
      // Web Locks serialize the storage read/modify/write across extension workers.
      // The existing queue still serializes callers sharing this storage object.
      const job = previous.then(() => typeof lockManager?.request === 'function'
        ? lockManager.request('brevess-figure-logical-ledger-v1', transaction) : transaction());
      if (storageArea && typeof storageArea === 'object') figureLogicalRequestLedgerTails.set(storageArea, job.catch(() => {}));
      return job;
    }
    function retryChild(target, entry) {
      return target?.attempts.find(candidate => candidate.retryOf === target.attempts.indexOf(entry) + 1);
    }
    function inspectTarget(ledger, input, actor, proofDigest = '', dispatchPanels = [], physicalDigest = '', retryOf = 0, explicitResume = null) {
      if (!hash(input?.key) || !hash(input?.scopeKey) || !hash(actor) ||
          !Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > FIGURE_PROVIDER_ATTEMPT_HARD_LIMIT ||
          !Number.isSafeInteger(input.tokenLimit) || input.tokenLimit < 1) throw fail();
      const target = ledger.targets.find(entry => entry.key === input.key);
      if (target && (target.scopeKey !== input.scopeKey || target.limit !== input.limit || target.tokenLimit !== input.tokenLimit)) throw fail();
      // A claimed attempt stays unresolved. Only the same live actor's exact,
      // non-overlapping Panel extraction may share this Figure budget bucket.
      // Legacy/whole-Figure claims have no coverage proof and remain blocked.
      const disjointClaim = entry => !entry.ownerRetired && entry.status === 'claimed' && entry.actor === actor &&
        entry.physicalDigest !== physicalDigest && dispatchPanels.length > 0 &&
        Array.isArray(entry.dispatchPanels) && entry.dispatchPanels.length > 0 &&
        dispatchPanels.every(panel => !entry.dispatchPanels.includes(panel));
      // The parent remains unknown. Only its admitted child can establish a
      // current actor response or a durable recovery proof for continuation.
      const retryCoversUnknown = entry => {
        if (target.attempts.indexOf(entry) + 1 === retryOf) return true;
        const child = retryChild(target, entry);
        return child && ((child.status === 'sealed' && child.proofDigest && child.proofKind) ||
          (child.status === 'responded' && (child.actor === actor || (proofDigest && child.proofDigest === proofDigest))) ||
          disjointClaim(child));
      };
      const manualChildCovers = entry => target.attempts.some(child =>
        child.explicitResume?.priorNumbers.includes(target.attempts.indexOf(entry) + 1) &&
        ((child.status === 'sealed' && child.proofDigest && child.proofKind) ||
          (child.status === 'responded' && (child.actor === actor || (proofDigest && child.proofDigest === proofDigest))) ||
          disjointClaim(child)));
      const unresolved = target?.attempts.find(entry => entry.status !== 'sealed' &&
          (entry.ownerRetired || entry.status === 'claimed' || entry.status === 'unknown' || entry.actor !== actor) &&
          !disjointClaim(entry) && (entry.ownerRetired || !manualChildCovers(entry)) &&
          !(entry.status === 'unknown' && !entry.ownerRetired && retryCoversUnknown(entry)) &&
          !(entry.status === 'responded' && !entry.ownerRetired && proofDigest && entry.proofDigest === proofDigest));
      if (unresolved && explicitResume && typeof lockManager?.request === 'function') {
        const snapshot = explicitResume.targets?.find(value => value.key === input.key);
        // Checkpoint recovery may seal an observed response after authorization.
        // Admit only the exact attempt/proof transitions committed by recover;
        // every other field and every unknown remains bound to the gesture.
        const observed = snapshot?.attempts?.map((entry, index) =>
          entry.status === 'responded' && snapshot.checkpointSeals?.some(seal =>
            seal.number === index + 1 && seal.proofDigest === entry.proofDigest)
            ? { ...entry, status: 'sealed' } : entry);
        // Compare the entire observed history: a concurrent response, usage update,
        // claim, or another user's reservation invalidates this particular gesture.
        if (hash(explicitResume.intentDigest) && hash(snapshot?.priorDigest) &&
            JSON.stringify(observed) === JSON.stringify(target.attempts) &&
            target.attempts.every(entry => entry.status === 'sealed' ||
              (['unknown', 'responded'].includes(entry.status) && !entry.ownerRetired && entry.actor !== actor)) &&
            !target.attempts.some(entry => entry.explicitResume?.intentDigest === explicitResume.intentDigest)) return target;
      }
      if (unresolved) {
        const error = fail('FIGURE_REQUEST_REPLAY_AMBIGUOUS');
        error.figureOutcome = ['claimed', 'unknown'].includes(unresolved.status) ? 'unknown' : 'response_uncommitted';
        error.canContinueIndependentTargets = true;
        error.figureRecoveryReason = unresolved.ownerRetired ? 'owner_retired_remote_unconfirmed'
          : unresolved.status === 'claimed' ? (unresolved.reservationOwner ? 'owner_retirement_unproven' : 'legacy_owner_unverifiable') : '';
        throw error;
      }
      return target;
    }
    return {
      snapshotPending() {
        return mutate(ledger => ({ value: ledger.targets.filter(target =>
          target.attempts.some(entry => entry.status !== 'sealed')).map(target =>
          ({ key: target.key, scopeKey: target.scopeKey, attempts: structuredClone(target.attempts) })) }));
      },
      inspect(inputs, actor, proofDigest = '', explicitResume = null) {
        return mutate(ledger => {
          let cacheDigest = '';
          if (!proofDigest && inputs.length === 1) {
            const target = ledger.targets.find(target => target.key === inputs[0].key);
            const pending = target?.attempts
              .filter(entry => entry.status !== 'sealed' && entry.actor !== actor &&
                !(entry.status === 'unknown' && retryChild(target, entry)?.proofKind === 'cache')) || [];
            if (pending.length && pending.every(entry => entry.status === 'responded' &&
                entry.proofKind === 'cache' && entry.proofDigest && entry.proofDigest === pending[0].proofDigest)) cacheDigest = pending[0].proofDigest;
          }
          for (const input of inputs) inspectTarget(ledger, input, actor, proofDigest || cacheDigest, [], '', 0, explicitResume);
          return { value: cacheDigest ? { cacheProofPending: true, expectedCacheProofDigest: cacheDigest } : undefined };
        });
      },
      reserve(inputs, actor, physicalDigest, outputTokens, dispatchPanels = [], retryClaims = [], explicitResume = null, executionWindow = null, operationId = executionWindow?.operationId || "", reservationOwner = null) {
        return mutate(ledger => {
          if (!hash(physicalDigest) || !Number.isSafeInteger(outputTokens) || outputTokens < 1 ||
              !validDispatchPanels(dispatchPanels) || !inputs.length || new Set(inputs.map(input => input.key)).size !== inputs.length) throw fail();
          if (reservationOwner !== null && !validReservationOwner(reservationOwner)) throw fail();
          if (ledger.targets.some(target => target.attempts.some(entry => entry.actor === actor && entry.ownerRetired)))
            throw fail('FIGURE_REQUEST_REPLAY_AMBIGUOUS');
          const boundWindows = new Set(ledger.targets.flatMap(target => target.attempts)
            .filter(entry => entry.executionWindow?.operationId === operationId).map(entry => entry.executionWindow.key));
          if (boundWindows.size && (!executionWindow || [...boundWindows].some(key => key !== executionWindow.key))) throw windowFailure();
          let window = null, windowReservation = 0;
          if (executionWindow) {
            if (!validWindow(executionWindow) || typeof executionWindow.operationId !== 'string' || !executionWindow.operationId ||
                inputs.some(input => !executionWindow.figureIds.includes(input.figureId))) throw windowFailure();
            window = ledger.windows?.find(window => window.key === executionWindow.key);
            if (window && window.ownerDigest !== executionWindow.ownerDigest) {
              window.terminal = 'retired';
              return { write: true, error: windowFailure('FIGURE_EXECUTION_WINDOW_CLOSED') };
            }
            if (window && (window.id !== executionWindow.id || window.planDigest !== executionWindow.planDigest ||
                window.maxPhysicalCalls !== executionWindow.maxPhysicalCalls ||
                JSON.stringify(window.figureIds) !== JSON.stringify(executionWindow.figureIds) ||
                canonicalStrongJson(window.ownerScope) !== canonicalStrongJson(executionWindow.ownerScope))) throw windowFailure();
            if (window?.terminal) throw windowFailure(window.terminal === 'exhausted'
              ? 'FIGURE_EXECUTION_WINDOW_LIMIT' : 'FIGURE_EXECUTION_WINDOW_CLOSED');
            windowReservation = windowReservations(ledger, executionWindow.key).size + 1;
            if (windowReservation > executionWindow.maxPhysicalCalls) throw windowFailure('FIGURE_EXECUTION_WINDOW_LIMIT');
            if (!window && (ledger.windows?.length || 0) >= 128) throw fail('FIGURE_REQUEST_RECEIPT_CAPACITY');
          }
          const claims = [];
          const manualLinks = new Map();
          // All admission checks precede mutation, including shared scope usage.
          const scopeIncrements = new Map();
          for (const input of inputs) {
            const prior = ledger.targets.find(entry => entry.key === input.key);
            const retryClaim = retryClaims.find(claim => claim.key === input.key);
            if (retryClaims.length) {
              const parent = prior?.attempts[retryClaim?.number - 1];
              if (inputs.length !== 1 || retryClaims.length !== 1 || !parent?.transportFailure || parent.retryOf ||
                  parent.status !== 'unknown' || parent.actor !== actor || retryClaim.actor !== actor ||
                  parent.physicalDigest !== physicalDigest || retryClaim.physicalDigest !== physicalDigest ||
                  parent.reservedOutputTokens !== outputTokens || prior.attempts.some(entry => entry.retryOf) ||
                  JSON.stringify(parent.dispatchPanels || []) !== JSON.stringify(dispatchPanels)) {
                const error = fail('FIGURE_REQUEST_REPLAY_AMBIGUOUS');
                error.figureOutcome = 'unknown';
                error.canContinueIndependentTargets = true;
                throw error;
              }
            }
            let needsManual = false;
            try { inspectTarget(ledger, input, actor, '', dispatchPanels, physicalDigest, retryClaim?.number || 0); }
            catch (error) { if (error?.code !== 'FIGURE_REQUEST_REPLAY_AMBIGUOUS' || retryClaims.length) throw error; needsManual = true; }
            const target = inspectTarget(ledger, input, actor, '', dispatchPanels, physicalDigest, retryClaim?.number || 0, explicitResume);
            if (needsManual) {
              const snapshot = explicitResume.targets.find(value => value.key === input.key);
              const charged = entries => entries.reduce((sum, entry) => sum + Math.max(entry.reservedOutputTokens, entry.knownOutputTokens), 0);
              const scopeAttempts = ledger.targets.filter(value => value.scopeKey === input.scopeKey).flatMap(value => value.attempts);
              manualLinks.set(input.key, { intentDigest: explicitResume.intentDigest, priorDigest: snapshot.priorDigest,
                priorNumbers: target.attempts.flatMap((entry, index) => entry.status === 'sealed' ? [] : [index + 1]),
                remainingCalls: input.limit - target.attempts.length,
                remainingTokens: input.tokenLimit - charged(target.attempts),
                remainingScopeCalls: FIGURE_PROVIDER_ATTEMPT_HARD_LIMIT - scopeAttempts.length,
                remainingScopeTokens: Math.ceil(input.tokenLimit / input.limit) * FIGURE_PROVIDER_ATTEMPT_HARD_LIMIT - charged(scopeAttempts) });
            }
            if (target?.attempts.some(entry => entry.status === 'claimed' && entry.physicalDigest === physicalDigest))
              throw fail('FIGURE_REQUEST_REPLAY_AMBIGUOUS');
            if ((target?.attempts.length || 0) >= input.limit) throw fail('FIGURE_PROVIDER_ATTEMPT_LIMIT');
            if ((target?.attempts.reduce((sum, entry) => sum + Math.max(entry.reservedOutputTokens, entry.knownOutputTokens), 0) || 0) +
                outputTokens > input.tokenLimit) throw fail('FIGURE_PROVIDER_ATTEMPT_LIMIT');
            scopeIncrements.set(input.scopeKey, (scopeIncrements.get(input.scopeKey) || 0) + 1);
          }
          const missingTargets = inputs.filter(input => !ledger.targets.some(entry => entry.key === input.key)).length;
          const missingScopes = [...scopeIncrements.keys()].filter(key => !ledger.scopes.some(scope => scope.key === key)).length;
          if (ledger.targets.length + missingTargets > 512 || ledger.scopes.length + missingScopes > 128)
            throw fail('FIGURE_REQUEST_RECEIPT_CAPACITY');
          for (const [key, increment] of scopeIncrements) {
            const scope = ledger.scopes.find(entry => entry.key === key);
            if ((scope?.used || 0) + increment > FIGURE_PROVIDER_ATTEMPT_HARD_LIMIT) throw fail('FIGURE_PROVIDER_ATTEMPT_LIMIT');
            const source = inputs.find(input => input.scopeKey === key);
            const tokenLimit = Math.ceil(source.tokenLimit / source.limit) * FIGURE_PROVIDER_ATTEMPT_HARD_LIMIT;
            if (scope && scope.tokenLimit !== tokenLimit) throw fail();
            const chargedTokens = ledger.targets.filter(target => target.scopeKey === key).flatMap(target => target.attempts)
              .reduce((sum, entry) => sum + Math.max(entry.reservedOutputTokens, entry.knownOutputTokens), 0);
            if (chargedTokens + increment * outputTokens > tokenLimit) throw fail('FIGURE_PROVIDER_ATTEMPT_LIMIT');
          }
          if (executionWindow) {
            if (!window) {
              const { operationId: _operationId, ...metadata } = executionWindow;
              window = { ...structuredClone(metadata), terminal: '' };
              (ledger.windows ||= []).push(window);
            }
            if (windowReservation === window.maxPhysicalCalls) window.terminal = 'exhausted';
          }
          for (const input of inputs) {
            let scope = ledger.scopes.find(entry => entry.key === input.scopeKey);
            if (!scope) { scope = { key: input.scopeKey, used: 0, reservedOutputTokens: 0,
              tokenLimit: Math.ceil(input.tokenLimit / input.limit) * FIGURE_PROVIDER_ATTEMPT_HARD_LIMIT }; ledger.scopes.push(scope); }
            let target = ledger.targets.find(entry => entry.key === input.key);
            if (!target) { target = { key: input.key, scopeKey: input.scopeKey, limit: input.limit,
              tokenLimit: input.tokenLimit, attempts: [] }; ledger.targets.push(target); }
            scope.used += 1;
            scope.reservedOutputTokens += outputTokens;
            target.attempts.push({ actor, physicalDigest, status: 'claimed', proofDigest: '', proofKind: '',
              ...(reservationOwner ? { reservationOwner: structuredClone(reservationOwner) } : {}),
              ...(executionWindow ? { executionWindow: { key: executionWindow.key, reservation: windowReservation,
                operationId: executionWindow.operationId } } : {}),
              ...(retryClaims.length ? { retryOf: retryClaims[0].number } : {}),
              ...(manualLinks.has(input.key) ? { explicitResume: manualLinks.get(input.key) } : {}),
              ...(dispatchPanels.length ? { dispatchPanels: [...dispatchPanels] } : {}),
              reservedOutputTokens: outputTokens, usageKnown: false, inputTokensProvided: false,
              outputTokensProvided: false, knownInputTokens: 0, knownOutputTokens: 0 });
            claims.push({ key: input.key, number: target.attempts.length, actor, physicalDigest,
              ...(executionWindow ? { executionWindowReservation: windowReservation } : {}),
              ...(manualLinks.has(input.key) ? { explicitResume: true } : {}) });
          }
          return { write: true, value: claims };
        });
      },
      inspectWindow(requested, reservation = 0) {
        return mutate(ledger => {
          if (!validWindow(requested)) throw windowFailure();
          const window = ledger.windows?.find(window => window.key === requested.key);
          if (!window) {
            if (reservation) throw windowFailure();
            return {};
          }
          if (window.ownerDigest !== requested.ownerDigest) {
            window.terminal = 'retired';
            return { write: true, error: windowFailure('FIGURE_EXECUTION_WINDOW_CLOSED') };
          }
          if (window.id !== requested.id || window.planDigest !== requested.planDigest ||
              window.maxPhysicalCalls !== requested.maxPhysicalCalls ||
              JSON.stringify(window.figureIds) !== JSON.stringify(requested.figureIds) ||
              canonicalStrongJson(window.ownerScope) !== canonicalStrongJson(requested.ownerScope)) throw windowFailure();
          if (reservation && (!windowReservations(ledger, window.key).has(reservation) ||
              ['cancelled', 'retired'].includes(window.terminal))) throw windowFailure('FIGURE_EXECUTION_WINDOW_CLOSED');
          return {};
        });
      },
      closeWindow(key, ownerDigest, terminal = 'cancelled') {
        return mutate(ledger => {
          if (!hash(key) || !hash(ownerDigest) || !['cancelled', 'retired'].includes(terminal)) throw windowFailure();
          const window = ledger.windows?.find(window => window.key === key);
          if (!window) return {};
          if (window.ownerDigest !== ownerDigest) throw windowFailure();
          window.terminal = terminal;
          return { write: true };
        });
      },
      closeOperationWindows(operationId, ownerScope) {
        return mutate(ledger => {
          const keys = new Set(ledger.targets.flatMap(target => target.attempts)
            .filter(entry => entry.executionWindow?.operationId === operationId).map(entry => entry.executionWindow.key));
          let write = false;
          for (const window of ledger.windows || []) if (keys.has(window.key)) {
            if (canonicalStrongJson(window.ownerScope) !== canonicalStrongJson(ownerScope)) throw windowFailure();
            window.terminal = 'cancelled'; write = true;
          }
          return { write };
        });
      },
      reconcileBrowserSession(sessionId) {
        return mutate(ledger => {
          if (!hash(sessionId)) throw fail();
          let write = false;
          for (const target of ledger.targets) for (const entry of target.attempts)
            if (entry.reservationOwner && entry.reservationOwner.browserSessionId !== sessionId &&
                markRetired(entry, 'browser_session_changed')) {
              write = true;
              const window = ledger.windows?.find(window => window.key === entry.executionWindow?.key);
              if (window) window.terminal = 'retired';
            }
          return { write };
        });
      },
      retireOwnerWindows(trusted, currentDocument = false) {
        return mutate(ledger => {
          if (!trusted || typeof trusted.senderExtensionId !== 'string' || !trusted.senderExtensionId ||
              !Number.isSafeInteger(trusted.senderTabId) || trusted.senderTabId < 0 || (currentDocument &&
              (!Number.isSafeInteger(trusted.senderFrameId) || trusted.senderFrameId < 0 ||
                typeof trusted.senderDocumentId !== 'string' || !trusted.senderDocumentId))) throw fail();
          let write = false;
          for (const target of ledger.targets) for (const entry of target.attempts) {
            const owner = entry.reservationOwner?.ownerScope;
            if (owner && owner.senderExtensionId === trusted.senderExtensionId && owner.senderTabId === trusted.senderTabId &&
                (!currentDocument || ((trusted.senderFrameId === 0 || owner.senderFrameId === trusted.senderFrameId) &&
                  owner.senderDocumentId !== trusted.senderDocumentId)))
              write = markRetired(entry, currentDocument ? 'document_replaced' : 'tab_retired') || write;
          }
          for (const window of ledger.windows || []) if (window.ownerScope.senderExtensionId === trusted.senderExtensionId &&
              window.ownerScope.senderTabId === trusted.senderTabId && (!currentDocument ||
                (window.ownerScope.senderFrameId === trusted.senderFrameId && window.ownerScope.senderDocumentId !== trusted.senderDocumentId))) {
            window.terminal = 'retired'; write = true;
          }
          return { write };
        });
      },
      settle(claims, status, proofDigest = '', proofKind = '', transportFailure = '') {
        return mutate(ledger => {
          if (!['unknown', 'responded', 'sealed'].includes(status) || (proofDigest && !hash(proofDigest)) ||
              !['', 'checkpoint', 'cache'].includes(proofKind) ||
              (transportFailure && (status !== 'unknown' || !FIGURE_RETRYABLE_TRANSPORT_FAILURES.has(transportFailure)))) throw fail();
          for (const claim of claims) {
            const entry = ledger.targets.find(target => target.key === claim.key)?.attempts[claim.number - 1];
            if (!entry || entry.actor !== claim.actor || entry.physicalDigest !== claim.physicalDigest) throw fail();
            if (ledger.targets.find(target => target.key === claim.key).attempts.some(child =>
                child.explicitResume?.priorNumbers.includes(claim.number))) throw fail('FIGURE_REQUEST_REPLAY_AMBIGUOUS');
            if (entry.ownerRetired && !(entry.status === 'unknown' && status === 'unknown' && !proofDigest && !proofKind && !transportFailure))
              throw fail('FIGURE_REQUEST_REPLAY_AMBIGUOUS');
            if (entry.status === 'unknown' && status !== 'unknown') throw fail();
            if (transportFailure && entry.status !== 'claimed' && entry.transportFailure !== transportFailure) throw fail();
            if (entry.status !== 'sealed') entry.status = status;
            if (transportFailure) entry.transportFailure = transportFailure;
            if (proofDigest) entry.proofDigest = proofDigest;
            if (proofKind) entry.proofKind = proofKind;
          }
          return { write: true };
        });
      },
      recordUsage(claims, usage) {
        return mutate(ledger => {
          const inputKnown = usage?.inputTokensProvided === true;
          const outputKnown = usage?.outputTokensProvided === true;
          if (!inputKnown && !outputKnown) return {};
          const inputTokens = Number(usage.inputTokens), outputTokens = Number(usage.outputTokens);
          if ((inputKnown && (!Number.isSafeInteger(inputTokens) || inputTokens < 0)) ||
              (outputKnown && (!Number.isSafeInteger(outputTokens) || outputTokens < 0))) throw fail();
          for (const claim of claims) {
            const entry = ledger.targets.find(target => target.key === claim.key)?.attempts[claim.number - 1];
            if (!entry || entry.actor !== claim.actor || entry.physicalDigest !== claim.physicalDigest) throw fail();
            if ((inputKnown && entry.inputTokensProvided && entry.knownInputTokens !== inputTokens) ||
                (outputKnown && entry.outputTokensProvided && entry.knownOutputTokens !== outputTokens)) throw fail();
            if (inputKnown) { entry.inputTokensProvided = true; entry.knownInputTokens = inputTokens; }
            if (outputKnown) { entry.outputTokensProvided = true; entry.knownOutputTokens = outputTokens; }
            entry.usageKnown = entry.inputTokensProvided === true && entry.outputTokensProvided === true;
          }
          return { write: true };
        });
      },
      async recover(inputs, actor, proofDigest, explicitResume = null) {
        const seals = [];
        await mutate(ledger => {
          if (!hash(proofDigest)) throw fail();
          for (const input of inputs) {
            const target = inspectTarget(ledger, input, actor, proofDigest, [], '', 0, explicitResume);
            for (const entry of target?.attempts || []) if (entry.status === 'responded' && entry.proofDigest === proofDigest &&
                !target.attempts.some(child => child.explicitResume?.priorNumbers.includes(target.attempts.indexOf(entry) + 1))) {
              entry.status = 'sealed';
              const snapshot = explicitResume?.targets?.find(value => value.key === input.key);
              if (snapshot) seals.push({ snapshot, number: target.attempts.indexOf(entry) + 1, proofDigest });
            }
          }
          return { write: true };
        });
        // A failed durable write must never widen the in-memory authorization.
        // Keep priorDigest as the original observation for the new claim's audit.
        for (const { snapshot, number, proofDigest: sealedProof } of seals)
          (snapshot.checkpointSeals ||= []).push({ number, proofDigest: sealedProof });
      }
    };
  }

  function createFigureProviderAttemptLedger({
    storageArea,
    getRuntimeLastError = () => null,
    nowImpl = () => Date.now(),
    storageTimeoutMs = FIGURE_PROVIDER_ATTEMPT_STORAGE_TIMEOUT_MS
  } = {}) {
    if (!storageArea || typeof storageArea !== 'object' ||
        typeof storageArea.get !== 'function' || typeof storageArea.set !== 'function') {
      return {
        bindRequest: async () => {
          throw figureProviderAttemptLedgerError();
        },
        reserveAttempt: async () => {
          throw figureProviderAttemptLedgerError();
        },
        settleAttempt: async () => {
          throw figureProviderAttemptLedgerError();
        },
        prepareAttemptProof: async () => {
          throw figureProviderAttemptLedgerError();
        },
        sealRespondedAttempts: async () => {
          throw figureProviderAttemptLedgerError();
        },
        terminate: async () => {
          throw figureProviderAttemptLedgerError();
        },
        controlOperation: async () => {
          throw figureProviderAttemptLedgerError();
        },
        commitTrustedDocument: async () => {
          throw figureProviderAttemptLedgerError();
        },
        retireTrustedTab: async () => {
          throw figureProviderAttemptLedgerError();
        },
        listPendingTabRetirements: async () => {
          throw figureProviderAttemptLedgerError();
        },
        confirmTrustedTabRetirement: async () => {
          throw figureProviderAttemptLedgerError();
        }
      };
    }
    const timeoutMs = Math.max(1, Math.min(
      30000, Math.floor(Number(storageTimeoutMs) ||
        FIGURE_PROVIDER_ATTEMPT_STORAGE_TIMEOUT_MS)
    ));

    function storageCall(method, argument) {
      return new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          reject(figureProviderAttemptLedgerError());
        }, timeoutMs);
        const finish = (error, value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (error) reject(error);
          else resolve(value);
        };
        const callback = value => {
          let runtimeError = null;
          try { runtimeError = getRuntimeLastError?.() || null; } catch (_) {}
          finish(runtimeError, value);
        };
        try {
          const pending = storageArea[method](argument, callback);
          if (pending?.then) pending.then(
            value => finish(null, value),
            error => finish(error)
          );
        } catch (error) {
          finish(error);
        }
      });
    }

    function normalizeOwnerScope(value, { optional = false } = {}) {
      if ((value === undefined || value === null) && optional) return null;
      if (!value || typeof value !== 'object' || Array.isArray(value) ||
          value.version !== 1 || typeof value.senderExtensionId !== 'string' ||
          !value.senderExtensionId || value.senderExtensionId.length > 256 ||
          !Number.isSafeInteger(value.senderTabId) || value.senderTabId < 0 ||
          !Number.isSafeInteger(value.senderFrameId) || value.senderFrameId < 0 ||
          typeof value.senderDocumentId !== 'string' || !value.senderDocumentId ||
          value.senderDocumentId.length > 256 ||
          !Number.isSafeInteger(value.workspaceLifecycle) || value.workspaceLifecycle < 0) {
        throw figureProviderAttemptLedgerError();
      }
      return {
        version: 1,
        senderExtensionId: value.senderExtensionId,
        senderTabId: value.senderTabId,
        senderFrameId: value.senderFrameId,
        senderDocumentId: value.senderDocumentId,
        workspaceLifecycle: value.workspaceLifecycle
      };
    }

    function ownerTabMatches(left, right) {
      return left?.senderExtensionId === right?.senderExtensionId &&
        left?.senderTabId === right?.senderTabId;
    }

    function ownerDocumentMatches(left, right) {
      return ownerTabMatches(left, right) &&
        left?.senderFrameId === right?.senderFrameId;
    }

    function ownerScopeMatches(left, right) {
      if (!left || !right) return left === right;
      return ownerDocumentMatches(left, right) &&
        left.senderDocumentId === right.senderDocumentId &&
        left.workspaceLifecycle === right.workspaceLifecycle;
    }

    function normalizeEnvelope(value, now) {
      if (value === undefined) {
        return {
          version: FIGURE_PROVIDER_ATTEMPT_LEDGER_VERSION,
          operations: [],
          pendingControls: [],
          pendingTabRetirements: [],
          ownerTabs: [],
          ownerDocuments: []
        };
      }
      const pendingControlSources = value?.pendingControls === undefined
        ? [] : value.pendingControls;
      const pendingTabRetirementSources = value?.pendingTabRetirements === undefined
        ? [] : value.pendingTabRetirements;
      const ownerTabSources = value?.ownerTabs === undefined ? [] : value.ownerTabs;
      const ownerDocumentSources = value?.ownerDocuments === undefined
        ? [] : value.ownerDocuments;
      if (!value || typeof value !== 'object' || Array.isArray(value) ||
          value.version !== FIGURE_PROVIDER_ATTEMPT_LEDGER_VERSION ||
          !Array.isArray(value.operations) ||
          !Array.isArray(pendingControlSources) ||
          !Array.isArray(pendingTabRetirementSources) ||
          !Array.isArray(ownerTabSources) || !Array.isArray(ownerDocumentSources) ||
          pendingTabRetirementSources.length > FIGURE_OWNER_AUTHORITY_CAPACITY ||
          ownerTabSources.length > FIGURE_OWNER_AUTHORITY_CAPACITY ||
          ownerDocumentSources.length > FIGURE_OWNER_AUTHORITY_CAPACITY ||
          value.operations.length + pendingControlSources.length >
            FIGURE_RECEIPT_CAPACITY) {
        throw figureProviderAttemptLedgerError();
      }
      const operations = [];
      const seen = new Set();
      for (const source of value.operations) {
        if (!source || typeof source !== 'object' || Array.isArray(source)) {
          throw figureProviderAttemptLedgerError();
        }
        const operationId = typeof source.operationId === 'string'
          ? source.operationId : '';
        const publicOperationId = typeof source.publicOperationId === 'string'
          ? shared.normalizeOperationId?.(source.publicOperationId) || ''
          : operationId;
        const bindingSignature = typeof source.bindingSignature === 'string'
          ? source.bindingSignature : '';
        const immutableLimit = Number(source.immutableLimit);
        const reservedAttempts = Number(source.reservedAttempts);
        const lastTouchedAt = Number(source.lastTouchedAt);
        const receipts = Array.isArray(source.receipts) ? source.receipts : null;
        if (!/^figure:[a-f0-9]{64}$/u.test(operationId) || !publicOperationId ||
            seen.has(operationId) ||
            !/^[a-f0-9]{64}$/u.test(bindingSignature) ||
            !Number.isSafeInteger(immutableLimit) || immutableLimit < 1 ||
            immutableLimit > FIGURE_PROVIDER_ATTEMPT_HARD_LIMIT ||
            !Number.isSafeInteger(reservedAttempts) || reservedAttempts < 0 ||
            reservedAttempts > immutableLimit || !Number.isFinite(lastTouchedAt) ||
            !receipts || receipts.length > FIGURE_PROVIDER_ATTEMPT_RECEIPTS_PER_OPERATION) {
          throw figureProviderAttemptLedgerError();
        }
        const terminalCode = [
          'CANCELLED', 'REQUEST_TIMEOUT', 'FIGURE_PROVIDER_ATTEMPT_LIMIT',
          'FIGURE_REQUEST_REPLAY_AMBIGUOUS'
        ].includes(source.terminalCode) ? source.terminalCode : '';
        if (source.terminalCode !== undefined && source.terminalCode !== '' &&
            !terminalCode) {
          throw figureProviderAttemptLedgerError();
        }
        const releasedAt = Number(source.releasedAt || 0);
        if (!Number.isFinite(releasedAt) || releasedAt < 0) {
          throw figureProviderAttemptLedgerError();
        }
        // Every receipt remains authoritative for the owner document's entire
        // storage.session lifetime. Only a trusted committed navigation or tab
        // removal may retire it; wall time never creates a fresh budget.
        const ownerScope = normalizeOwnerScope(source.ownerScope, { optional: true });
        const normalizedReceipts = [];
        const seenReceipts = new Set();
        for (const receiptSource of receipts) {
          const receipt = typeof receiptSource?.receipt === 'string'
            ? receiptSource.receipt : '';
          const requestSignature = typeof receiptSource?.requestSignature === 'string'
            ? receiptSource.requestSignature : '';
          const status = receiptSource?.status === undefined
            ? 'claimed' : receiptSource.status;
          const targetKeyDigest = typeof receiptSource?.targetKeyDigest === 'string'
            ? receiptSource.targetKeyDigest : requestSignature;
          const semanticSignature = typeof receiptSource?.semanticSignature === 'string'
            ? receiptSource.semanticSignature : requestSignature;
          const resumeCheckpointDigest = typeof receiptSource?.resumeCheckpointDigest === 'string'
            ? receiptSource.resumeCheckpointDigest : '';
          const continuationDigest = typeof receiptSource?.continuationDigest === 'string'
            ? receiptSource.continuationDigest : '';
          const continuationConsumed = receiptSource?.continuationConsumed === true;
          const logicalTargetDigest = receiptSource?.logicalTargetDigest || '';
          if (!/^figure-request-[A-Za-z0-9._:-]{8,140}$/u.test(receipt) ||
              !/^[a-f0-9]{64}$/u.test(requestSignature) ||
              !/^[a-f0-9]{64}$/u.test(targetKeyDigest) ||
              !/^[a-f0-9]{64}$/u.test(semanticSignature) ||
              (resumeCheckpointDigest &&
                !/^[a-f0-9]{64}$/u.test(resumeCheckpointDigest)) ||
              (continuationDigest &&
                !/^[a-f0-9]{64}$/u.test(continuationDigest)) ||
              (logicalTargetDigest && !/^[a-f0-9]{64}$/u.test(logicalTargetDigest)) ||
              !['claimed', 'superseded'].includes(status) ||
              seenReceipts.has(receipt)) {
            throw figureProviderAttemptLedgerError();
          }
          seenReceipts.add(receipt);
          normalizedReceipts.push({
            receipt, requestSignature, targetKeyDigest, semanticSignature,
            resumeCheckpointDigest, continuationDigest, continuationConsumed, status,
            logicalTargetDigest
          });
        }
        const dispatchSources = source.providerDispatches === undefined
          ? null : source.providerDispatches;
        if (dispatchSources !== null && (!Array.isArray(dispatchSources) ||
            dispatchSources.length !== reservedAttempts ||
            dispatchSources.length > FIGURE_PROVIDER_ATTEMPT_HARD_LIMIT)) {
          throw figureProviderAttemptLedgerError();
        }
        const normalizedDispatches = [];
        const seenAttemptNumbers = new Set();
        const sourceDispatches = dispatchSources || Array.from(
          { length: reservedAttempts },
          (_, index) => {
            const outer = normalizedReceipts.at(-1);
            return {
              attemptNumber: index + 1,
              receipt: outer?.receipt || '',
              requestSignature: outer?.requestSignature || '',
              dispatchDigest: outer?.requestSignature || '',
              // A pre-v2 active ledger cannot prove that its last reserved call
              // reached a durable checkpoint. Migrate it conservatively as an
              // unsealed dispatch; earlier calls are treated as settled only so
              // the immutable total remains representable.
              status: !terminalCode && releasedAt === 0 &&
                index === reservedAttempts - 1 ? 'claimed' : 'sealed'
            };
          }
        );
        for (const dispatchSource of sourceDispatches) {
          const attemptNumber = Number(dispatchSource?.attemptNumber);
          const receipt = typeof dispatchSource?.receipt === 'string'
            ? dispatchSource.receipt : '';
          const requestSignature = typeof dispatchSource?.requestSignature === 'string'
            ? dispatchSource.requestSignature : '';
          const dispatchDigest = typeof dispatchSource?.dispatchDigest === 'string'
            ? dispatchSource.dispatchDigest : requestSignature;
          const status = dispatchSource?.status;
          const proofKind = dispatchSource?.proofKind === undefined
            ? '' : dispatchSource.proofKind;
          const proofDigest = dispatchSource?.proofDigest === undefined
            ? '' : dispatchSource.proofDigest;
          const outer = normalizedReceipts.find(entry => entry.receipt === receipt);
          if (!Number.isSafeInteger(attemptNumber) || attemptNumber < 1 ||
              attemptNumber > reservedAttempts || seenAttemptNumbers.has(attemptNumber) ||
              !outer || outer.requestSignature !== requestSignature ||
              !/^[a-f0-9]{64}$/u.test(dispatchDigest) ||
              !['claimed', 'responded', 'sealed'].includes(status) ||
              !['', 'checkpoint', 'cache'].includes(proofKind) ||
              (proofKind ? !/^[a-f0-9]{64}$/u.test(proofDigest) : proofDigest !== '') ||
              (proofKind && status !== 'responded')) {
            throw figureProviderAttemptLedgerError();
          }
          seenAttemptNumbers.add(attemptNumber);
          normalizedDispatches.push({
            attemptNumber, receipt, requestSignature, dispatchDigest, status,
            proofKind, proofDigest,
            ...(dispatchSource.transportFailure !== undefined ? { transportFailure: dispatchSource.transportFailure } : {}),
            ...(dispatchSource.retryOf !== undefined ? { retryOf: dispatchSource.retryOf } : {}),
            ...(dispatchSource.retryRecoveryProof !== undefined ? { retryRecoveryProof: dispatchSource.retryRecoveryProof } : {})
          });
        }
        normalizedDispatches.sort((left, right) =>
          left.attemptNumber - right.attemptNumber
        );
        if (normalizedDispatches.some((entry, index) => entry.attemptNumber !== index + 1)) {
          throw figureProviderAttemptLedgerError();
        }
        for (const entry of normalizedDispatches) {
          if (entry.transportFailure !== undefined && (!FIGURE_RETRYABLE_TRANSPORT_FAILURES.has(entry.transportFailure) || entry.status !== 'claimed'))
            throw figureProviderAttemptLedgerError();
          if (entry.retryOf !== undefined) {
            const parent = normalizedDispatches[entry.retryOf - 1];
            if (!Number.isSafeInteger(entry.retryOf) || entry.retryOf < 1 || entry.retryOf >= entry.attemptNumber ||
                !parent?.transportFailure || parent.retryOf || parent.receipt !== entry.receipt ||
                parent.requestSignature !== entry.requestSignature || parent.dispatchDigest !== entry.dispatchDigest ||
                normalizedDispatches.filter(candidate => candidate.retryOf === entry.retryOf).length !== 1)
              throw figureProviderAttemptLedgerError();
          }
          if (entry.retryRecoveryProof !== undefined && (!entry.retryOf || entry.status !== 'sealed' ||
              !['checkpoint', 'cache'].includes(entry.retryRecoveryProof?.kind) ||
              !/^[a-f0-9]{64}$/u.test(entry.retryRecoveryProof?.digest || ''))) throw figureProviderAttemptLedgerError();
        }
        seen.add(operationId);
        operations.push({
          operationId, publicOperationId,
          bindingSignature,
          immutableLimit,
          reservedAttempts,
          receipts: normalizedReceipts,
          providerDispatches: normalizedDispatches,
          terminalCode,
          releasedAt,
          ownerScope,
          lastTouchedAt
        });
      }
      const pendingControls = [];
      for (const source of pendingControlSources) {
        const operationId = typeof source?.operationId === 'string'
          ? source.operationId : '';
        const publicOperationId = typeof source?.publicOperationId === 'string'
          ? shared.normalizeOperationId?.(source.publicOperationId) || ''
          : operationId;
        const command = source?.command;
        const lastTouchedAt = Number(source?.lastTouchedAt);
        if (!/^figure:[a-f0-9]{64}$/u.test(operationId) || !publicOperationId ||
            seen.has(operationId) ||
            !['cancel', 'release'].includes(command) ||
            !Number.isFinite(lastTouchedAt)) {
          throw figureProviderAttemptLedgerError();
        }
        seen.add(operationId);
        const ownerScope = normalizeOwnerScope(source?.ownerScope, { optional: true });
        pendingControls.push({
          operationId, publicOperationId, command, ownerScope, lastTouchedAt
        });
      }
      const ownerTabs = [];
      const seenTabs = new Set();
      for (const source of ownerTabSources) {
        const senderExtensionId = typeof source?.senderExtensionId === 'string'
          ? source.senderExtensionId : '';
        const senderTabId = Number(source?.senderTabId);
        const navigationGeneration = Number(source?.navigationGeneration);
        const retired = source?.retired === true;
        const lastTouchedAt = Number(source?.lastTouchedAt);
        const key = `${senderExtensionId}:${senderTabId}`;
        if (!senderExtensionId || senderExtensionId.length > 256 ||
            !Number.isSafeInteger(senderTabId) || senderTabId < 0 ||
            !Number.isSafeInteger(navigationGeneration) || navigationGeneration < 1 ||
            !Number.isFinite(lastTouchedAt) || seenTabs.has(key)) {
          throw figureProviderAttemptLedgerError();
        }
        seenTabs.add(key);
        ownerTabs.push({
          senderExtensionId, senderTabId, navigationGeneration, retired, lastTouchedAt
        });
      }
      const pendingTabRetirements = [];
      const seenRetirements = new Set();
      for (const source of pendingTabRetirementSources) {
        const senderExtensionId = typeof source?.senderExtensionId === 'string'
          ? source.senderExtensionId : '';
        const senderTabId = Number(source?.senderTabId);
        const lastTouchedAt = Number(source?.lastTouchedAt);
        const key = `${senderExtensionId}:${senderTabId}`;
        if (!senderExtensionId || senderExtensionId.length > 256 ||
            !Number.isSafeInteger(senderTabId) || senderTabId < 0 ||
            !Number.isFinite(lastTouchedAt) || seenRetirements.has(key)) {
          throw figureProviderAttemptLedgerError();
        }
        seenRetirements.add(key);
        pendingTabRetirements.push({ senderExtensionId, senderTabId, lastTouchedAt });
      }
      const ownerDocuments = [];
      const seenDocuments = new Set();
      for (const source of ownerDocumentSources) {
        const senderExtensionId = typeof source?.senderExtensionId === 'string'
          ? source.senderExtensionId : '';
        const senderDocumentId = typeof source?.senderDocumentId === 'string'
          ? source.senderDocumentId : '';
        const senderTabId = Number(source?.senderTabId);
        const senderFrameId = Number(source?.senderFrameId);
        const navigationGeneration = Number(source?.navigationGeneration);
        const workspaceLifecycle = source?.workspaceLifecycle === undefined ||
          source?.workspaceLifecycle === null
          ? null : Number(source.workspaceLifecycle);
        const lastTouchedAt = Number(source?.lastTouchedAt);
        const key = `${senderExtensionId}:${senderTabId}:${senderFrameId}`;
        if (!senderExtensionId || senderExtensionId.length > 256 ||
            !senderDocumentId || senderDocumentId.length > 256 ||
            !Number.isSafeInteger(senderTabId) || senderTabId < 0 ||
            !Number.isSafeInteger(senderFrameId) || senderFrameId < 0 ||
            !Number.isSafeInteger(navigationGeneration) || navigationGeneration < 1 ||
            (workspaceLifecycle !== null &&
              (!Number.isSafeInteger(workspaceLifecycle) || workspaceLifecycle < 0)) ||
            !Number.isFinite(lastTouchedAt) || seenDocuments.has(key)) {
          throw figureProviderAttemptLedgerError();
        }
        seenDocuments.add(key);
        ownerDocuments.push({
          senderExtensionId, senderTabId, senderFrameId, senderDocumentId,
          navigationGeneration, workspaceLifecycle, lastTouchedAt
        });
      }
      return {
        version: FIGURE_PROVIDER_ATTEMPT_LEDGER_VERSION,
        operations,
        pendingControls,
        pendingTabRetirements,
        ownerTabs,
        ownerDocuments
      };
    }

    function normalizeBinding(input, requireReceipt) {
      const operationId = typeof input?.operationId === 'string'
        ? input.operationId : '';
      const publicOperationId = typeof input?.publicOperationId === 'string'
        ? shared.normalizeOperationId?.(input.publicOperationId) || ''
        : operationId;
      const bindingSignature = typeof input?.bindingSignature === 'string'
        ? input.bindingSignature : '';
      const immutableLimit = Number(input?.immutableLimit);
      const receipt = typeof input?.receipt === 'string' ? input.receipt : '';
      const requestSignature = typeof input?.requestSignature === 'string'
        ? input.requestSignature : '';
      const semanticSignature = typeof input?.semanticSignature === 'string'
        ? input.semanticSignature : requestSignature;
      const targetKeyDigest = typeof input?.targetKeyDigest === 'string'
        ? input.targetKeyDigest : semanticSignature;
      const resumeCheckpointDigest = typeof input?.resumeCheckpointDigest === 'string'
        ? input.resumeCheckpointDigest : '';
      const resumeCacheDigest = typeof input?.resumeCacheDigest === 'string'
        ? input.resumeCacheDigest : '';
      const logicalTargetDigest = input?.logicalTargetDigest || '';
      if (!/^figure:[a-f0-9]{64}$/u.test(operationId) || !publicOperationId ||
          !/^[a-f0-9]{64}$/u.test(bindingSignature) ||
          !Number.isSafeInteger(immutableLimit) || immutableLimit < 1 ||
          immutableLimit > FIGURE_PROVIDER_ATTEMPT_HARD_LIMIT ||
          (requireReceipt && (!/^figure-request-[A-Za-z0-9._:-]{8,140}$/u.test(receipt) ||
            !/^[a-f0-9]{64}$/u.test(requestSignature) ||
            !/^[a-f0-9]{64}$/u.test(semanticSignature) ||
            !/^[a-f0-9]{64}$/u.test(targetKeyDigest) ||
            (resumeCheckpointDigest &&
              !/^[a-f0-9]{64}$/u.test(resumeCheckpointDigest)) ||
            (resumeCacheDigest &&
              !/^[a-f0-9]{64}$/u.test(resumeCacheDigest)) ||
            (logicalTargetDigest && !/^[a-f0-9]{64}$/u.test(logicalTargetDigest))))) {
        throw figureProviderAttemptLedgerError();
      }
      const ownerScope = normalizeOwnerScope(input?.ownerScope, { optional: true });
      return {
        operationId, publicOperationId, bindingSignature,
        immutableLimit, receipt, requestSignature,
        semanticSignature, targetKeyDigest, resumeCheckpointDigest,
        resumeCacheDigest, ownerScope, logicalTargetDigest
      };
    }

    function logicalError(code, operation) {
      const error = figureProviderAttemptLedgerError(code);
      if (operation) {
        error.providerAttempt = operation.reservedAttempts;
        error.providerAttemptLimit = operation.immutableLimit;
      }
      return error;
    }

    function consumedDispatch(operation, dispatch) {
      return dispatch.status === 'sealed' || Boolean(dispatch.transportFailure && operation.providerDispatches.some(child =>
        child.retryOf === dispatch.attemptNumber && child.status === 'sealed' && child.retryRecoveryProof));
    }

    function serialize(operation) {
      const previous = figureProviderAttemptLedgerTails.get(storageArea) ||
        Promise.resolve();
      const pending = previous.then(operation, operation);
      figureProviderAttemptLedgerTails.set(
        storageArea, pending.catch(() => undefined)
      );
      return pending;
    }

    async function mutate(mutator, { readOnly = false } = {}) {
      try {
        return await serialize(async () => {
          const now = Number(nowImpl());
          const stored = await storageCall('get', FIGURE_PROVIDER_ATTEMPT_LEDGER_KEY);
          const envelope = normalizeEnvelope(
            stored?.[FIGURE_PROVIDER_ATTEMPT_LEDGER_KEY], now
          );
          const outcome = mutator(envelope, now) || {};
          if (outcome.write === true && !readOnly) {
            await storageCall('set', {
              [FIGURE_PROVIDER_ATTEMPT_LEDGER_KEY]: envelope
            });
          }
          if (outcome.error) throw outcome.error;
          return outcome.value;
        });
      } catch (error) {
        if ([
          'FIGURE_PROVIDER_ATTEMPT_LIMIT', 'FIGURE_REQUEST_RECEIPT_MISMATCH',
          'FIGURE_REQUEST_REPLAY_AMBIGUOUS',
          'FIGURE_REQUEST_RECEIPT_CAPACITY', 'CANCELLED', 'REQUEST_TIMEOUT',
          'FIGURE_PROVIDER_ATTEMPT_LEDGER_UNAVAILABLE'
        ].includes(error?.code)) throw error;
        throw figureProviderAttemptLedgerError();
      }
    }

    function findOperation(envelope, operationId) {
      return envelope.operations.find(entry => entry.operationId === operationId) || null;
    }

    function validateOperationBaseBinding(operation, binding) {
      return operation.publicOperationId === binding.publicOperationId &&
        operation.bindingSignature === binding.bindingSignature &&
        operation.immutableLimit === binding.immutableLimit &&
        ownerScopeMatches(operation.ownerScope, binding.ownerScope);
    }

    function validateOperationBinding(operation, binding) {
      return validateOperationBaseBinding(operation, binding);
    }

    function ownerAuthorityError(operation = null) {
      return logicalError('CANCELLED', operation);
    }

    function ensureOwnerAuthority(envelope, ownerScope, now, {
      allowCreate = true, allowLifecycleAdvance = false
    } = {}) {
      if (!ownerScope) return { tab: null, document: null, write: false };
      let write = false;
      let tab = envelope.ownerTabs.find(entry => ownerTabMatches(entry, ownerScope)) || null;
      if (!tab) {
        if (!allowCreate) throw ownerAuthorityError();
        if (envelope.ownerTabs.length >= FIGURE_OWNER_AUTHORITY_CAPACITY) {
          throw logicalError('FIGURE_REQUEST_RECEIPT_CAPACITY');
        }
        tab = {
          senderExtensionId: ownerScope.senderExtensionId,
          senderTabId: ownerScope.senderTabId,
          navigationGeneration: 1,
          retired: false,
          lastTouchedAt: now
        };
        envelope.ownerTabs.push(tab);
        write = true;
      }
      if (tab.retired) throw ownerAuthorityError();
      let document = envelope.ownerDocuments.find(entry =>
        ownerDocumentMatches(entry, ownerScope)
      ) || null;
      if (!document) {
        if (!allowCreate) throw ownerAuthorityError();
        if (envelope.ownerDocuments.length >= FIGURE_OWNER_AUTHORITY_CAPACITY) {
          throw logicalError('FIGURE_REQUEST_RECEIPT_CAPACITY');
        }
        document = {
          senderExtensionId: ownerScope.senderExtensionId,
          senderTabId: ownerScope.senderTabId,
          senderFrameId: ownerScope.senderFrameId,
          senderDocumentId: ownerScope.senderDocumentId,
          navigationGeneration: tab.navigationGeneration,
          workspaceLifecycle: ownerScope.workspaceLifecycle,
          lastTouchedAt: now
        };
        envelope.ownerDocuments.push(document);
        write = true;
      }
      if (document.senderDocumentId !== ownerScope.senderDocumentId ||
          document.navigationGeneration !== tab.navigationGeneration) {
        throw ownerAuthorityError();
      }
      let removedOperationIds = [];
      if (document.workspaceLifecycle === null) {
        if (!allowCreate) throw ownerAuthorityError();
        document.workspaceLifecycle = ownerScope.workspaceLifecycle;
        write = true;
      } else if (document.workspaceLifecycle !== ownerScope.workspaceLifecycle) {
        if (!allowLifecycleAdvance ||
            ownerScope.workspaceLifecycle !== document.workspaceLifecycle + 1) {
          throw ownerAuthorityError();
        }
        document.workspaceLifecycle = ownerScope.workspaceLifecycle;
        removedOperationIds = removeOwnerOperations(envelope, scope =>
          ownerDocumentMatches(scope, ownerScope) &&
          scope.senderDocumentId === ownerScope.senderDocumentId &&
          scope.workspaceLifecycle !== ownerScope.workspaceLifecycle
        );
        write = true;
      }
      if (tab.lastTouchedAt !== now || document.lastTouchedAt !== now) {
        tab.lastTouchedAt = now;
        document.lastTouchedAt = now;
        write = true;
      }
      return { tab, document, write, removedOperationIds };
    }

    function normalizeTrustedDocumentInput(input, { tabOnly = false } = {}) {
      const senderExtensionId = typeof input?.senderExtensionId === 'string'
        ? input.senderExtensionId : '';
      const senderTabId = Number(input?.senderTabId);
      const senderFrameId = Number(input?.senderFrameId);
      const senderDocumentId = typeof input?.senderDocumentId === 'string'
        ? input.senderDocumentId : '';
      if (!senderExtensionId || senderExtensionId.length > 256 ||
          !Number.isSafeInteger(senderTabId) || senderTabId < 0 ||
          (!tabOnly && (!Number.isSafeInteger(senderFrameId) || senderFrameId < 0 ||
            !senderDocumentId || senderDocumentId.length > 256))) {
        throw figureProviderAttemptLedgerError();
      }
      return { senderExtensionId, senderTabId, senderFrameId, senderDocumentId };
    }

    function removeOwnerOperations(envelope, predicate) {
      const removedOperationIds = [];
      envelope.operations = envelope.operations.filter(operation => {
        if (!operation.ownerScope || !predicate(operation.ownerScope)) return true;
        // v2 records without stable identity must remain conservatively visible.
        // New records also retain their physical unknown until a proof seals it.
        if (operation.providerDispatches.some(entry => entry.status !== 'sealed')) return true;
        removedOperationIds.push(operation.operationId);
        return false;
      });
      envelope.pendingControls = envelope.pendingControls.filter(control => {
        if (!control.ownerScope || !predicate(control.ownerScope)) return true;
        removedOperationIds.push(control.operationId);
        return false;
      });
      return [...new Set(removedOperationIds)];
    }

    return {
      async bindRequest(input) {
        const binding = normalizeBinding(input, true);
        const proofValidated = input?.proofValidated === true;
        const inspectOnly = input?.inspectOnly === true;
        const advisoryConsumed = Number(input?.advisoryConsumed || 0);
        if (!Number.isSafeInteger(advisoryConsumed) || advisoryConsumed < 0 ||
            advisoryConsumed > binding.immutableLimit) {
          throw figureProviderAttemptLedgerError();
        }
        return mutate((envelope, now) => {
          if (envelope.operations.some(operation => operation.operationId !== binding.operationId && operation.providerDispatches.some(dispatch =>
            dispatch.status !== 'sealed' && !operation.receipts.find(receipt =>
              receipt.receipt === dispatch.receipt)?.logicalTargetDigest))) {
            return { error: logicalError('FIGURE_REQUEST_REPLAY_AMBIGUOUS') };
          }
          const conflictingOwner = [...envelope.operations, ...envelope.pendingControls]
            .find(entry => entry.publicOperationId === binding.publicOperationId &&
              (entry.operationId !== binding.operationId ||
                !ownerScopeMatches(entry.ownerScope, binding.ownerScope)));
          if (conflictingOwner) {
            return { error: ownerAuthorityError(
              envelope.operations.includes(conflictingOwner) ? conflictingOwner : null
            ) };
          }
          const authority = ensureOwnerAuthority(envelope, binding.ownerScope, now, {
            allowLifecycleAdvance: true
          });
          let operation = findOperation(envelope, binding.operationId);
          const pendingControlIndex = envelope.pendingControls.findIndex(entry =>
            entry.operationId === binding.operationId
          );
          const pendingControl = pendingControlIndex >= 0
            ? envelope.pendingControls[pendingControlIndex] : null;
          if (pendingControl) {
            if (!ownerScopeMatches(pendingControl.ownerScope, binding.ownerScope)) {
              return { error: ownerAuthorityError() };
            }
            envelope.pendingControls.splice(pendingControlIndex, 1);
            if (!operation) {
              operation = {
                operationId: binding.operationId,
                publicOperationId: binding.publicOperationId,
                bindingSignature: binding.bindingSignature,
                immutableLimit: binding.immutableLimit,
                reservedAttempts: 0,
                receipts: [{
                  receipt: binding.receipt,
                  requestSignature: binding.requestSignature,
                  targetKeyDigest: binding.targetKeyDigest,
                  semanticSignature: binding.semanticSignature,
                  logicalTargetDigest: binding.logicalTargetDigest,
                  resumeCheckpointDigest: binding.resumeCheckpointDigest,
                  continuationDigest: '',
                  continuationConsumed: false,
                  status: 'claimed'
                }],
                providerDispatches: [],
                terminalCode: pendingControl.command === 'cancel' ? 'CANCELLED' : '',
                releasedAt: pendingControl.command === 'release' ? now : 0,
                ownerScope: binding.ownerScope,
                lastTouchedAt: now
              };
              envelope.operations.push(operation);
            } else if (validateOperationBinding(operation, binding)) {
              if (pendingControl.command === 'cancel' && !operation.terminalCode) {
                operation.terminalCode = 'CANCELLED';
              }
              if (pendingControl.command === 'release' && operation.releasedAt === 0) {
                operation.releasedAt = now;
              }
              operation.lastTouchedAt = now;
            } else {
              operation.terminalCode = 'FIGURE_PROVIDER_ATTEMPT_LIMIT';
              operation.lastTouchedAt = now;
            }
            return {
              write: true,
              error: logicalError(
                operation.terminalCode || 'FIGURE_PROVIDER_ATTEMPT_LIMIT', operation
              )
            };
          }
          if (!operation) {
            if (advisoryConsumed > 0 ||
                envelope.operations.length + envelope.pendingControls.length >=
                  FIGURE_RECEIPT_CAPACITY) {
              return {
                error: advisoryConsumed > 0
                  ? figureProviderAttemptLedgerError()
                  : logicalError('FIGURE_REQUEST_RECEIPT_CAPACITY')
              };
            }
            operation = {
              operationId: binding.operationId,
              publicOperationId: binding.publicOperationId,
              bindingSignature: binding.bindingSignature,
              immutableLimit: binding.immutableLimit,
              reservedAttempts: 0,
              receipts: [],
              providerDispatches: [],
              terminalCode: '',
              releasedAt: 0,
              ownerScope: binding.ownerScope,
              lastTouchedAt: now
            };
            envelope.operations.push(operation);
          } else if (!validateOperationBaseBinding(operation, binding)) {
            operation.terminalCode = 'FIGURE_PROVIDER_ATTEMPT_LIMIT';
            operation.lastTouchedAt = now;
            return {
              write: true,
              error: logicalError('FIGURE_PROVIDER_ATTEMPT_LIMIT', operation)
            };
          }
          if (operation.terminalCode && !(operation.terminalCode === 'FIGURE_REQUEST_REPLAY_AMBIGUOUS' &&
              binding.logicalTargetDigest && operation.providerDispatches.every(dispatch =>
                consumedDispatch(operation, dispatch) || operation.receipts.find(receipt =>
                  receipt.receipt === dispatch.receipt)?.logicalTargetDigest !== binding.logicalTargetDigest))) {
            return { error: logicalError(operation.terminalCode, operation) };
          }
          const receipt = operation.receipts.find(entry =>
            entry.receipt === binding.receipt
          );
          const existingReceipt = Boolean(receipt);
          if (receipt && receipt.requestSignature !== binding.requestSignature) {
            return {
              error: logicalError('FIGURE_REQUEST_RECEIPT_MISMATCH', operation)
            };
          }
          let write = operation.lastTouchedAt !== now;
          if (!receipt) {
            // A new outer receipt may continue only from an observably newer
            // request (normally one carrying the checkpoint ACK produced by the
            // prior receipt), and only after every prior provider dispatch was
            // durably consumed. This keeps force-refresh from minting a receipt
            // that repeats an already completed semantic request.
            const priorTargetReceipts = operation.receipts.filter(entry =>
              entry.targetKeyDigest === binding.targetKeyDigest
            );
            const semanticMismatch = priorTargetReceipts.some(entry =>
              entry.semanticSignature !== binding.semanticSignature
            );
            const priorTarget = priorTargetReceipts.at(-1) || null;
            if (semanticMismatch) {
              return {
                error: logicalError('FIGURE_REQUEST_RECEIPT_MISMATCH', operation)
              };
            }
            const unsealedDispatches = operation.providerDispatches.filter(entry =>
              !consumedDispatch(operation, entry) && (!binding.logicalTargetDigest ||
                operation.receipts.find(receipt => receipt.receipt === entry.receipt)?.logicalTargetDigest === binding.logicalTargetDigest)
              // Retain the remote unknown, but let its linked responded child
              // carry the exact proof through the existing validation below.
              && !(entry.transportFailure && operation.providerDispatches.some(child =>
                child.retryOf === entry.attemptNumber && child.status === 'responded' && child.proofKind && child.proofDigest))
            );
            let recoveredProofKind = '';
            let recoveredProofDigest = '';
            if (unsealedDispatches.length) {
              const firstProof = unsealedDispatches[0];
              const proofKind = firstProof.proofKind;
              const proofDigest = proofKind === 'checkpoint'
                ? binding.resumeCheckpointDigest
                : proofKind === 'cache'
                  ? binding.resumeCacheDigest : '';
              const proofStructureMatches = Boolean(proofKind) &&
                unsealedDispatches.every(entry => {
                  const sourceReceipt = operation.receipts.find(candidate =>
                    candidate.receipt === entry.receipt
                  );
                  return entry.status === 'responded' &&
                    entry.proofKind === proofKind &&
                    entry.proofDigest === firstProof.proofDigest &&
                    sourceReceipt?.targetKeyDigest === binding.targetKeyDigest;
                });
              const proofMatches = proofStructureMatches &&
                Boolean(proofDigest) && firstProof.proofDigest === proofDigest;
              if (!proofMatches) {
                if (proofKind === 'cache' && !binding.resumeCacheDigest &&
                    proofStructureMatches) {
                  return {
                    value: {
                      immutableLimit: operation.immutableLimit,
                      reservedAttempts: operation.reservedAttempts,
                      existingReceipt: false,
                      cacheProofPending: true,
                      expectedCacheProofDigest: firstProof.proofDigest,
                      removedOperationIds: []
                    }
                  };
                }
                return {
                  error: logicalError('FIGURE_REQUEST_REPLAY_AMBIGUOUS', operation)
                };
              }
              recoveredProofKind = proofKind;
              recoveredProofDigest = proofDigest;
            }
            const effectiveContinuationDigest = recoveredProofKind === 'checkpoint'
              ? recoveredProofDigest : priorTarget?.continuationDigest;
            const effectiveContinuationConsumed = recoveredProofKind === 'checkpoint'
              ? false : priorTarget?.continuationConsumed;
            const continuationMatches = Boolean(effectiveContinuationDigest) &&
              effectiveContinuationConsumed !== true &&
              binding.resumeCheckpointDigest === effectiveContinuationDigest;
            if (priorTarget && recoveredProofKind !== 'cache' &&
                !continuationMatches) {
              return {
                error: logicalError('FIGURE_REQUEST_REPLAY_AMBIGUOUS', operation)
              };
            }
            if (operation.releasedAt > 0) {
              return {
                error: logicalError('FIGURE_PROVIDER_ATTEMPT_LIMIT', operation)
              };
            }
            if (operation.receipts.length >=
                FIGURE_PROVIDER_ATTEMPT_RECEIPTS_PER_OPERATION) {
              return {
                error: logicalError('FIGURE_REQUEST_RECEIPT_CAPACITY', operation)
              };
            }
            // A checkpoint is untrusted until the caller has completed the
            // full envelope/result/route/plan validation.  Report a read-only
            // pending bind first; the exact same CAS is retried with
            // proofValidated only after that validation succeeds.  This keeps
            // a correctly re-signed but semantically invalid checkpoint from
            // sealing dispatches, consuming a continuation, or superseding the
            // prior receipt.
            if (binding.resumeCheckpointDigest && !proofValidated) {
              return {
                value: {
                  immutableLimit: operation.immutableLimit,
                  reservedAttempts: operation.reservedAttempts,
                  existingReceipt: false,
                  proofPending: true,
                  removedOperationIds: []
                }
              };
            }
            if (recoveredProofKind) {
              for (const dispatch of unsealedDispatches) {
                dispatch.status = 'sealed';
                if (dispatch.retryOf) dispatch.retryRecoveryProof = { kind: recoveredProofKind, digest: recoveredProofDigest };
                dispatch.proofKind = '';
                dispatch.proofDigest = '';
              }
              if (recoveredProofKind === 'checkpoint' && priorTarget) {
                priorTarget.continuationDigest = recoveredProofDigest;
                priorTarget.continuationConsumed = false;
              }
              write = true;
            }
            if (priorTarget) {
              priorTarget.continuationConsumed = true;
            }
            for (const priorReceipt of operation.receipts) {
              if (priorReceipt.status === 'claimed' && (!binding.logicalTargetDigest ||
                  priorReceipt.logicalTargetDigest === binding.logicalTargetDigest)) priorReceipt.status = 'superseded';
            }
            operation.receipts.push({
              receipt: binding.receipt,
              requestSignature: binding.requestSignature,
              targetKeyDigest: binding.targetKeyDigest,
              semanticSignature: binding.semanticSignature,
              logicalTargetDigest: binding.logicalTargetDigest,
              resumeCheckpointDigest: binding.resumeCheckpointDigest,
              continuationDigest: '',
              continuationConsumed: false,
              status: 'claimed'
            });
            write = true;
          }
          operation.lastTouchedAt = now;
          return {
            write: write || authority.write,
            value: {
              immutableLimit: operation.immutableLimit,
              reservedAttempts: operation.reservedAttempts,
              existingReceipt,
              removedOperationIds: authority.removedOperationIds
            }
          };
        }, { readOnly: inspectOnly });
      },

      async reserveAttempt(input, dispatchDigestInput) {
        const binding = normalizeBinding(input, true);
        const dispatchDigest = typeof dispatchDigestInput === 'string'
          ? dispatchDigestInput : '';
        // Only the router's successful persistent logical reservation issues
        // this single-use admission; message fields and copied bindings cannot.
        const admission = figureLogicalDispatchAdmissions.get(input);
        const logicalAdmission = admission?.digest === dispatchDigest;
        figureLogicalDispatchAdmissions.delete(input);
        if (!/^[a-f0-9]{64}$/u.test(dispatchDigest)) {
          throw figureProviderAttemptLedgerError();
        }
        return mutate((envelope, now) => {
          const operation = findOperation(envelope, binding.operationId);
          if (!operation) return { error: figureProviderAttemptLedgerError() };
          const authority = ensureOwnerAuthority(
            envelope, binding.ownerScope, now, { allowCreate: false }
          );
          if (!validateOperationBinding(operation, binding)) {
            operation.terminalCode = 'FIGURE_PROVIDER_ATTEMPT_LIMIT';
            operation.lastTouchedAt = now;
            return {
              write: true,
              error: logicalError('FIGURE_PROVIDER_ATTEMPT_LIMIT', operation)
            };
          }
          const receipt = operation.receipts.find(entry =>
            entry.receipt === binding.receipt
          );
          if (!receipt || receipt.requestSignature !== binding.requestSignature) {
            return {
              error: logicalError('FIGURE_REQUEST_RECEIPT_MISMATCH', operation)
            };
          }
          if (receipt.status !== 'claimed') {
            return {
              error: logicalError('FIGURE_REQUEST_REPLAY_AMBIGUOUS', operation)
            };
          }
          if (operation.terminalCode && !(operation.terminalCode === 'FIGURE_REQUEST_REPLAY_AMBIGUOUS' &&
              binding.logicalTargetDigest && operation.providerDispatches.every(dispatch =>
                consumedDispatch(operation, dispatch) ||
                (logicalAdmission && dispatch.receipt === binding.receipt &&
                  dispatch.requestSignature === binding.requestSignature) || operation.receipts.find(receipt =>
                  receipt.receipt === dispatch.receipt)?.logicalTargetDigest !== binding.logicalTargetDigest))) {
            return { error: logicalError(operation.terminalCode, operation) };
          }
          if (operation.releasedAt > 0) {
            return {
              error: logicalError('FIGURE_PROVIDER_ATTEMPT_LIMIT', operation)
            };
          }
          if (operation.reservedAttempts >= operation.immutableLimit) {
            operation.terminalCode = 'FIGURE_PROVIDER_ATTEMPT_LIMIT';
            operation.lastTouchedAt = now;
            return {
              write: true,
              error: logicalError('FIGURE_PROVIDER_ATTEMPT_LIMIT', operation)
            };
          }
          const retryOf = logicalAdmission ? admission.retryOf || 0 : 0;
          if (retryOf) {
            const parent = operation.providerDispatches[retryOf - 1];
            if (!parent?.transportFailure || parent.retryOf || parent.receipt !== binding.receipt ||
                parent.requestSignature !== binding.requestSignature || parent.dispatchDigest !== dispatchDigest ||
                operation.providerDispatches.some(entry => entry.retryOf === retryOf))
              return { error: logicalError('FIGURE_REQUEST_REPLAY_AMBIGUOUS', operation) };
          }
          const attemptNumber = operation.reservedAttempts + 1;
          operation.reservedAttempts = attemptNumber;
          operation.providerDispatches.push({
            attemptNumber,
            receipt: binding.receipt,
            requestSignature: binding.requestSignature,
            dispatchDigest,
            ...(retryOf ? { retryOf } : {}),
            status: 'claimed',
            proofKind: '',
            proofDigest: ''
          });
          operation.lastTouchedAt = now;
          return {
            write: true,
            value: {
              immutableLimit: operation.immutableLimit,
              reservedAttempts: operation.reservedAttempts,
              attemptNumber
            }
          };
        });
      },

      async markTransportUnknown(input, attemptNumber, dispatchDigest, failure) {
        const binding = normalizeBinding(input, true);
        if (!FIGURE_RETRYABLE_TRANSPORT_FAILURES.has(failure)) throw figureProviderAttemptLedgerError();
        return mutate((envelope, now) => {
          const operation = findOperation(envelope, binding.operationId);
          ensureOwnerAuthority(envelope, binding.ownerScope, now, { allowCreate: false });
          const dispatch = operation?.providerDispatches.find(entry => entry.attemptNumber === attemptNumber);
          if (!operation || !validateOperationBinding(operation, binding) || !dispatch || dispatch.status !== 'claimed' ||
              dispatch.receipt !== binding.receipt || dispatch.requestSignature !== binding.requestSignature ||
              dispatch.dispatchDigest !== dispatchDigest || operation.receipts.find(entry => entry.receipt === binding.receipt)?.status !== 'claimed')
            throw figureProviderAttemptLedgerError();
          dispatch.transportFailure = failure;
          return { write: true };
        });
      },

      async settleAttempt(
        input, attemptNumberInput, dispatchDigestInput, nextStatusInput
      ) {
        const binding = normalizeBinding(input, true);
        const attemptNumber = Number(attemptNumberInput);
        const dispatchDigest = typeof dispatchDigestInput === 'string'
          ? dispatchDigestInput : '';
        const nextStatus = nextStatusInput === 'sealed' ? 'sealed' :
          nextStatusInput === 'responded' ? 'responded' : '';
        if (!Number.isSafeInteger(attemptNumber) || attemptNumber < 1 ||
            !/^[a-f0-9]{64}$/u.test(dispatchDigest) || !nextStatus) {
          throw figureProviderAttemptLedgerError();
        }
        return mutate((envelope, now) => {
          const operation = findOperation(envelope, binding.operationId);
          if (!operation) return { error: figureProviderAttemptLedgerError() };
          ensureOwnerAuthority(envelope, binding.ownerScope, now, { allowCreate: false });
          if (!validateOperationBinding(operation, binding)) {
            return { error: logicalError('FIGURE_PROVIDER_ATTEMPT_LIMIT', operation) };
          }
          const dispatch = operation.providerDispatches.find(entry =>
            entry.attemptNumber === attemptNumber
          );
          if (!dispatch || dispatch.receipt !== binding.receipt ||
              dispatch.requestSignature !== binding.requestSignature ||
              dispatch.dispatchDigest !== dispatchDigest || dispatch.transportFailure) {
            return { error: logicalError('FIGURE_REQUEST_RECEIPT_MISMATCH', operation) };
          }
          const receipt = operation.receipts.find(entry =>
            entry.receipt === binding.receipt
          );
          if (!receipt || receipt.status !== 'claimed') {
            return { error: logicalError('FIGURE_REQUEST_REPLAY_AMBIGUOUS', operation) };
          }
          if (dispatch.status === 'sealed' || dispatch.status === nextStatus) {
            return { value: {
              immutableLimit: operation.immutableLimit,
              reservedAttempts: operation.reservedAttempts,
              attemptNumber,
              status: dispatch.status
            } };
          }
          const validTransition = dispatch.status === 'claimed' &&
              (nextStatus === 'responded' || nextStatus === 'sealed') ||
            dispatch.status === 'responded' && nextStatus === 'sealed';
          if (!validTransition) {
            return { error: figureProviderAttemptLedgerError() };
          }
          dispatch.status = nextStatus;
          if (nextStatus === 'sealed') {
            dispatch.proofKind = '';
            dispatch.proofDigest = '';
          }
          operation.lastTouchedAt = now;
          return { write: true, value: {
            immutableLimit: operation.immutableLimit,
            reservedAttempts: operation.reservedAttempts,
            attemptNumber,
            status: dispatch.status
          } };
        });
      },

      async prepareAttemptProof(
        input, consumedAttemptsInput = [], proofInput = null
      ) {
        const binding = normalizeBinding(input, true);
        if (!Array.isArray(consumedAttemptsInput) || !consumedAttemptsInput.length ||
            consumedAttemptsInput.length > FIGURE_PROVIDER_ATTEMPT_HARD_LIMIT) {
          throw figureProviderAttemptLedgerError();
        }
        const consumedAttempts = consumedAttemptsInput.map(source => {
          const attemptNumber = Number(source?.attemptNumber);
          const dispatchDigest = typeof source?.dispatchDigest === 'string'
            ? source.dispatchDigest : '';
          if (!Number.isSafeInteger(attemptNumber) || attemptNumber < 1 ||
              !/^[a-f0-9]{64}$/u.test(dispatchDigest)) {
            throw figureProviderAttemptLedgerError();
          }
          return { attemptNumber, dispatchDigest };
        });
        if (new Set(consumedAttempts.map(entry => entry.attemptNumber)).size !==
            consumedAttempts.length) {
          throw figureProviderAttemptLedgerError();
        }
        const proofKind = ['checkpoint', 'cache'].includes(proofInput?.kind)
          ? proofInput.kind : '';
        const proofDigest = typeof proofInput?.digest === 'string'
          ? proofInput.digest : '';
        if (!proofKind || !/^[a-f0-9]{64}$/u.test(proofDigest)) {
          throw figureProviderAttemptLedgerError();
        }
        return mutate((envelope, now) => {
          const operation = findOperation(envelope, binding.operationId);
          if (!operation) return { error: figureProviderAttemptLedgerError() };
          ensureOwnerAuthority(envelope, binding.ownerScope, now, { allowCreate: false });
          if (!validateOperationBinding(operation, binding)) {
            return { error: logicalError('FIGURE_PROVIDER_ATTEMPT_LIMIT', operation) };
          }
          const outerReceipt = operation.receipts.find(entry =>
            entry.receipt === binding.receipt &&
            entry.requestSignature === binding.requestSignature
          );
          if (!outerReceipt || outerReceipt.status !== 'claimed') {
            return { error: logicalError('FIGURE_REQUEST_RECEIPT_MISMATCH', operation) };
          }
          const candidates = consumedAttempts.map(consumed => {
            const dispatch = operation.providerDispatches.find(entry =>
              entry.attemptNumber === consumed.attemptNumber
            );
            if (!dispatch || dispatch.receipt !== binding.receipt ||
                dispatch.requestSignature !== binding.requestSignature ||
                dispatch.dispatchDigest !== consumed.dispatchDigest ||
                dispatch.status !== 'responded' ||
                (dispatch.proofKind && (dispatch.proofKind !== proofKind ||
                  dispatch.proofDigest !== proofDigest))) {
              throw figureProviderAttemptLedgerError();
            }
            return dispatch;
          });
          let write = false;
          for (const dispatch of candidates) {
            if (!dispatch.proofKind) {
              dispatch.proofKind = proofKind;
              dispatch.proofDigest = proofDigest;
              write = true;
            }
          }
          if (write) operation.lastTouchedAt = now;
          return { write, value: {
            immutableLimit: operation.immutableLimit,
            reservedAttempts: operation.reservedAttempts,
            preparedAttempts: candidates.length,
            proofKind,
            proofDigest
          } };
        });
      },

      async sealRespondedAttempts(
        input, consumedAttemptsInput = [], continuationDigestInput = '', proofInput = null
      ) {
        const binding = normalizeBinding(input, true);
        if (!Array.isArray(consumedAttemptsInput) ||
            consumedAttemptsInput.length > FIGURE_PROVIDER_ATTEMPT_HARD_LIMIT) {
          throw figureProviderAttemptLedgerError();
        }
        const consumedAttempts = consumedAttemptsInput.map(source => {
          const attemptNumber = Number(source?.attemptNumber);
          const dispatchDigest = typeof source?.dispatchDigest === 'string'
            ? source.dispatchDigest : '';
          if (!Number.isSafeInteger(attemptNumber) || attemptNumber < 1 ||
              !/^[a-f0-9]{64}$/u.test(dispatchDigest)) {
            throw figureProviderAttemptLedgerError();
          }
          return { attemptNumber, dispatchDigest };
        });
        if (new Set(consumedAttempts.map(entry => entry.attemptNumber)).size !==
            consumedAttempts.length) {
          throw figureProviderAttemptLedgerError();
        }
        const continuationDigest = typeof continuationDigestInput === 'string'
          ? continuationDigestInput : '';
        if (continuationDigest && !/^[a-f0-9]{64}$/u.test(continuationDigest)) {
          throw figureProviderAttemptLedgerError();
        }
        const proofKind = ['checkpoint', 'cache'].includes(proofInput?.kind)
          ? proofInput.kind : '';
        const proofDigest = typeof proofInput?.digest === 'string'
          ? proofInput.digest : '';
        if (!proofKind || !/^[a-f0-9]{64}$/u.test(proofDigest)) {
          throw figureProviderAttemptLedgerError();
        }
        return mutate((envelope, now) => {
          const operation = findOperation(envelope, binding.operationId);
          if (!operation) return { error: figureProviderAttemptLedgerError() };
          ensureOwnerAuthority(envelope, binding.ownerScope, now, { allowCreate: false });
          if (!validateOperationBinding(operation, binding)) {
            return { error: logicalError('FIGURE_PROVIDER_ATTEMPT_LIMIT', operation) };
          }
          const candidates = consumedAttempts.map(consumed => {
            const dispatch = operation.providerDispatches.find(entry =>
              entry.attemptNumber === consumed.attemptNumber
            );
            if (!dispatch || dispatch.receipt !== binding.receipt ||
                dispatch.requestSignature !== binding.requestSignature ||
                dispatch.dispatchDigest !== consumed.dispatchDigest ||
                dispatch.status !== 'responded' ||
                dispatch.proofKind !== proofKind ||
                dispatch.proofDigest !== proofDigest) {
              throw figureProviderAttemptLedgerError();
            }
            return dispatch;
          });
          const outerReceipt = operation.receipts.find(entry =>
            entry.receipt === binding.receipt &&
            entry.requestSignature === binding.requestSignature
          );
          if (!outerReceipt || outerReceipt.status !== 'claimed') {
            return { error: logicalError('FIGURE_REQUEST_RECEIPT_MISMATCH', operation) };
          }
          if (!candidates.length) {
            const advancesContinuation = continuationDigest &&
              outerReceipt.continuationDigest !== continuationDigest;
            if (advancesContinuation) {
              outerReceipt.continuationDigest = continuationDigest;
              outerReceipt.continuationConsumed = false;
              operation.lastTouchedAt = now;
            }
            return { write: Boolean(advancesContinuation), value: {
              immutableLimit: operation.immutableLimit,
              reservedAttempts: operation.reservedAttempts,
              sealedAttempts: 0
            } };
          }
          for (const dispatch of candidates) {
            dispatch.status = 'sealed';
            if (dispatch.retryOf) dispatch.retryRecoveryProof = { kind: proofKind, digest: proofDigest };
            dispatch.proofKind = '';
            dispatch.proofDigest = '';
          }
          if (continuationDigest) {
            outerReceipt.continuationDigest = continuationDigest;
            outerReceipt.continuationConsumed = false;
          }
          operation.lastTouchedAt = now;
          return { write: true, value: {
            immutableLimit: operation.immutableLimit,
            reservedAttempts: operation.reservedAttempts,
            sealedAttempts: candidates.length
          } };
        });
      },

      async terminate(input, code) {
        const binding = normalizeBinding(input, false);
        const terminalCode = [
          'CANCELLED', 'REQUEST_TIMEOUT', 'FIGURE_PROVIDER_ATTEMPT_LIMIT',
          'FIGURE_REQUEST_REPLAY_AMBIGUOUS'
        ].includes(code) ? code : 'FIGURE_PROVIDER_ATTEMPT_LIMIT';
        return mutate((envelope, now) => {
          const operation = findOperation(envelope, binding.operationId);
          if (!operation) return { error: figureProviderAttemptLedgerError() };
          ensureOwnerAuthority(envelope, binding.ownerScope, now, { allowCreate: false });
          if (!validateOperationBinding(operation, binding)) {
            operation.terminalCode = 'FIGURE_PROVIDER_ATTEMPT_LIMIT';
          } else if (!operation.terminalCode && operation.releasedAt === 0) {
            operation.terminalCode = terminalCode;
          }
          operation.lastTouchedAt = now;
          return {
            write: true,
            value: {
              immutableLimit: operation.immutableLimit,
              reservedAttempts: operation.reservedAttempts,
              terminalCode: operation.terminalCode
            }
          };
        });
      },

      async controlOperation(input, command) {
        const operationId = typeof input?.operationId === 'string'
          ? input.operationId : '';
        const publicOperationId = typeof input?.publicOperationId === 'string'
          ? shared.normalizeOperationId?.(input.publicOperationId) || ''
          : operationId;
        if (!/^figure:[a-f0-9]{64}$/u.test(operationId) ||
            !publicOperationId ||
            !['cancel', 'release', 'status'].includes(command)) {
          throw figureProviderAttemptLedgerError();
        }
        const ownerScope = normalizeOwnerScope(input?.ownerScope, { optional: true });
        return mutate((envelope, now) => {
          const conflictingOwner = [...envelope.operations, ...envelope.pendingControls]
            .find(entry => entry.publicOperationId === publicOperationId &&
              (entry.operationId !== operationId ||
                !ownerScopeMatches(entry.ownerScope, ownerScope)));
          if (conflictingOwner) {
            return { error: ownerAuthorityError(
              envelope.operations.includes(conflictingOwner) ? conflictingOwner : null
            ) };
          }
          const authority = ensureOwnerAuthority(envelope, ownerScope, now, {
            allowCreate: command !== 'status'
          });
          const operation = findOperation(envelope, operationId);
          if (!operation) {
            const pending = envelope.pendingControls.find(entry =>
              entry.operationId === operationId
            );
            if (command === 'status') {
              return { value: {
                active: false,
                cancelled: pending?.command === 'cancel',
                released: pending?.command === 'release'
              } };
            }
            if (!pending && envelope.operations.length + envelope.pendingControls.length >=
                FIGURE_RECEIPT_CAPACITY) {
              return { error: logicalError('FIGURE_REQUEST_RECEIPT_CAPACITY') };
            }
            if (pending) {
              if (command === 'cancel') pending.command = 'cancel';
              pending.lastTouchedAt = now;
            } else {
              envelope.pendingControls.push({
                operationId, publicOperationId, command, ownerScope, lastTouchedAt: now
              });
            }
            const terminalCommand = command === 'cancel' || pending?.command === 'cancel'
              ? 'cancel' : 'release';
            return {
              write: true,
              value: {
                active: false,
                cancelled: terminalCommand === 'cancel',
                released: terminalCommand === 'release',
                cleanupComplete: true,
                requestedCommand: command,
                terminalCode: terminalCommand === 'cancel' ? 'CANCELLED' : ''
              }
            };
          }
          if (!ownerScopeMatches(operation.ownerScope, ownerScope)) {
            return { error: ownerAuthorityError(operation) };
          }
          if (command === 'status') {
            return { value: {
              active: !operation.terminalCode && operation.releasedAt === 0,
              cancelled: operation.terminalCode === 'CANCELLED',
              released: operation.releasedAt > 0,
              immutableLimit: operation.immutableLimit,
              reservedAttempts: operation.reservedAttempts
            } };
          }
          if (command === 'cancel' && !operation.terminalCode && operation.releasedAt === 0) {
            operation.terminalCode = 'CANCELLED';
          }
          // Cleanup acknowledgement is independent of the provider terminal.
          // A response-lost/timeout quarantine must remain authoritative, but
          // exact-owner teardown still needs an idempotent ACK so the caller
          // can clear its durable cleanup intent.  Release records its own
          // durable commit point without rewriting that terminal; cancel can
          // be acknowledged deterministically on every replay while likewise
          // preserving the original terminal code and dispatch receipts.
          if (command === 'release' && operation.releasedAt === 0) {
            operation.releasedAt = now;
          }
          operation.lastTouchedAt = now;
          return {
            write: true,
            value: {
              active: false,
              cancelled: command === 'cancel' || operation.terminalCode === 'CANCELLED',
              released: operation.releasedAt > 0,
              cleanupComplete: true,
              requestedCommand: command,
              terminalCode: operation.terminalCode,
              immutableLimit: operation.immutableLimit,
              reservedAttempts: operation.reservedAttempts
            }
          };
        });
      },

      async advanceWorkspaceLifecycle(input) {
        const ownerScope = normalizeOwnerScope(input?.ownerScope, { optional: false });
        const previous = input?.previousWorkspaceLifecycle;
        if (!ownerScope || !Number.isSafeInteger(previous) || previous < 0 ||
            ownerScope.workspaceLifecycle !== previous + 1) {
          throw figureProviderAttemptLedgerError();
        }
        return mutate((envelope, now) => {
          const tab = envelope.ownerTabs.find(entry => ownerTabMatches(entry, ownerScope));
          const document = envelope.ownerDocuments.find(entry =>
            ownerDocumentMatches(entry, ownerScope));
          const value = { workspaceLifecycle: ownerScope.workspaceLifecycle,
            removedOperationIds: [] };
          // Bootstrap transitions carry no authority. First authenticated bind
          // still creates the owner at the document's then-current lifecycle.
          if (!tab) return { value: { ...value, ignored: true } };
          if (tab.retired || !document ||
              document.senderDocumentId !== ownerScope.senderDocumentId ||
              document.navigationGeneration !== tab.navigationGeneration) {
            throw ownerAuthorityError();
          }
          if (document.workspaceLifecycle === null) return { value };
          if (document.workspaceLifecycle === ownerScope.workspaceLifecycle) {
            return { value }; // retry after a lost acknowledgement
          }
          if (document.workspaceLifecycle !== previous) throw ownerAuthorityError();
          document.workspaceLifecycle = ownerScope.workspaceLifecycle;
          tab.lastTouchedAt = document.lastTouchedAt = now;
          value.removedOperationIds = removeOwnerOperations(envelope, scope =>
            ownerDocumentMatches(scope, ownerScope) &&
            scope.senderDocumentId === ownerScope.senderDocumentId &&
            scope.workspaceLifecycle !== ownerScope.workspaceLifecycle);
          return { write: true, value };
        });
      },

      async commitTrustedDocument(input) {
        const trusted = normalizeTrustedDocumentInput(input);
        return mutate((envelope, now) => {
          let tab = envelope.ownerTabs.find(entry => ownerTabMatches(entry, trusted)) || null;
          let document = envelope.ownerDocuments.find(entry =>
            ownerDocumentMatches(entry, trusted)
          ) || null;
          const sameDocument = Boolean(
            tab && !tab.retired && document &&
            document.senderDocumentId === trusted.senderDocumentId &&
            document.navigationGeneration === tab.navigationGeneration
          );
          if (sameDocument) {
            tab.lastTouchedAt = now;
            document.lastTouchedAt = now;
            return { write: true, value: { removedOperationIds: [], sameDocument: true } };
          }
          if (!tab) {
            // Browser navigation events are extension-wide and include tabs
            // that have never started Figure work. They must not manufacture
            // permanent owner tombstones. The first authenticated Figure bind
            // is the sole authority-creation point; a later navigation merely
            // advances an owner that already exists.
            return { value: {
              removedOperationIds: [], sameDocument: false, ignored: true
            } };
          } else if (tab.retired) {
            return { error: ownerAuthorityError() };
          } else if (trusted.senderFrameId === 0) {
            if (!Number.isSafeInteger(tab.navigationGeneration + 1)) {
              return { error: figureProviderAttemptLedgerError() };
            }
            tab.navigationGeneration += 1;
            tab.retired = false;
            tab.lastTouchedAt = now;
          }
          if (!document) {
            if (envelope.ownerDocuments.length >= FIGURE_OWNER_AUTHORITY_CAPACITY) {
              return { error: logicalError('FIGURE_REQUEST_RECEIPT_CAPACITY') };
            }
            document = {
              senderExtensionId: trusted.senderExtensionId,
              senderTabId: trusted.senderTabId,
              senderFrameId: trusted.senderFrameId,
              senderDocumentId: trusted.senderDocumentId,
              navigationGeneration: tab.navigationGeneration,
              workspaceLifecycle: null,
              lastTouchedAt: now
            };
            envelope.ownerDocuments.push(document);
          } else {
            document.senderDocumentId = trusted.senderDocumentId;
            document.navigationGeneration = tab.navigationGeneration;
            document.workspaceLifecycle = null;
            document.lastTouchedAt = now;
          }
          if (trusted.senderFrameId === 0) {
            envelope.ownerDocuments = envelope.ownerDocuments.filter(entry =>
              !ownerTabMatches(entry, trusted) || entry.senderFrameId === 0
            );
          }
          const removedOperationIds = removeOwnerOperations(envelope, scope =>
            ownerTabMatches(scope, trusted) &&
            (trusted.senderFrameId === 0 || scope.senderFrameId === trusted.senderFrameId)
          );
          return {
            write: true,
            value: { removedOperationIds, sameDocument: false }
          };
        });
      },

      async retireTrustedTab(input) {
        const trusted = normalizeTrustedDocumentInput(input, { tabOnly: true });
        return mutate((envelope, now) => {
          const existingTab = envelope.ownerTabs.find(entry =>
            ownerTabMatches(entry, trusted)
          ) || null;
          const ownsDurableWork = envelope.operations.some(entry =>
            ownerTabMatches(entry.ownerScope, trusted)
          ) || envelope.pendingControls.some(entry =>
            ownerTabMatches(entry.ownerScope, trusted)
          ) || envelope.ownerDocuments.some(entry =>
            ownerTabMatches(entry, trusted)
          );
          if (!existingTab && !ownsDurableWork) {
            return { value: { removedOperationIds: [], ignored: true } };
          }
          let retirement = envelope.pendingTabRetirements.find(entry =>
            ownerTabMatches(entry, trusted)
          ) || null;
          if (!retirement) {
            if (envelope.pendingTabRetirements.length >=
                FIGURE_OWNER_AUTHORITY_CAPACITY) {
              return { error: logicalError('FIGURE_REQUEST_RECEIPT_CAPACITY') };
            }
            retirement = {
              senderExtensionId: trusted.senderExtensionId,
              senderTabId: trusted.senderTabId,
              lastTouchedAt: now
            };
            envelope.pendingTabRetirements.push(retirement);
          } else {
            retirement.lastTouchedAt = now;
          }
          let tab = existingTab;
          if (!tab) {
            if (envelope.ownerTabs.length >= FIGURE_OWNER_AUTHORITY_CAPACITY) {
              return { error: logicalError('FIGURE_REQUEST_RECEIPT_CAPACITY') };
            }
            tab = {
              senderExtensionId: trusted.senderExtensionId,
              senderTabId: trusted.senderTabId,
              navigationGeneration: 1,
              retired: true,
              lastTouchedAt: now
            };
            envelope.ownerTabs.push(tab);
          } else if (!tab.retired) {
            if (!Number.isSafeInteger(tab.navigationGeneration + 1)) {
              return { error: figureProviderAttemptLedgerError() };
            }
            tab.navigationGeneration += 1;
            tab.retired = true;
            tab.lastTouchedAt = now;
          } else {
            tab.lastTouchedAt = now;
          }
          envelope.ownerDocuments = envelope.ownerDocuments.filter(entry =>
            !ownerTabMatches(entry, trusted)
          );
          const removedOperationIds = removeOwnerOperations(envelope, scope =>
            ownerTabMatches(scope, trusted)
          );
          return { write: true, value: { removedOperationIds } };
        });
      },

      async listPendingTabRetirements() {
        return mutate(envelope => ({
          value: envelope.pendingTabRetirements.map(entry => ({
            senderExtensionId: entry.senderExtensionId,
            senderTabId: entry.senderTabId
          }))
        }));
      },

      async confirmTrustedTabRetirement(input) {
        const trusted = normalizeTrustedDocumentInput(input, { tabOnly: true });
        return mutate(envelope => {
          const before = envelope.pendingTabRetirements.length;
          envelope.pendingTabRetirements = envelope.pendingTabRetirements.filter(entry =>
            !ownerTabMatches(entry, trusted)
          );
          return {
            write: envelope.pendingTabRetirements.length !== before,
            value: { confirmed: true }
          };
        });
      }
    };
  }

  return {
    createFigureLogicalRequestLedger, createFigureProviderAttemptLedger,
    figureLogicalInputProjection, figureDispatchesForProof
  };
});
