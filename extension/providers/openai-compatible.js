(function attach(root, factory) {
  const api = factory(root.SciLLM || {});
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory(shared) {
  function reasoningBody(config, request) {
    const capability = config.__reasoningCapabilities;
    const level = String(request.reasoningEffort ?? config.reasoningEffort ?? 'auto');
    if (capability?.supported !== true || level === 'auto' ||
        !capability.levels.includes(level)) return {};
    if (capability.mode === 'effort') return { reasoning_effort: level };
    if (capability.mode === 'toggle') return { thinking: { type: level } };
    return {};
  }

  function createOpenAICompatibleAdapter(config, fetchImpl) {
    const adapter = {
      providerId: 'openai-compatible',
      generateTextStream(request) {
        const compatibleImages = config.supportsVision === true ? request.images : [];
        const authHeader = config.authHeader || 'Authorization';
        const prefix = config.authPrefix === undefined ? 'Bearer ' :
          (config.authPrefix ? `${String(config.authPrefix).trim()} ` : '');
        const headers = Object.assign({}, config.customHeaders || {}, {
          'Content-Type': 'application/json',
          [authHeader]: `${prefix}${config.apiKey}`
        });
        return shared.createProviderTextStream({
          fetchImpl,
          url: shared.joinEndpoint(config.baseUrl, '/chat/completions'),
          providerId: 'openai-compatible',
          model: config.model,
          protocol: 'openai-chat',
          request,
          options: {
            method: 'POST',
            headers,
            body: JSON.stringify({
              model: config.model,
              messages: [
                { role: 'system', content: String(request.systemPrompt || '') },
                {
                  role: 'user',
                  content: shared.openAIChatUserContent(request.userPrompt, compatibleImages)
                }
              ],
              max_tokens: shared.normalizeOutputTokenLimit(request.maxOutputTokens),
              ...reasoningBody(config, request),
              stream: true,
              stream_options: { include_usage: true }
            }),
            signal: request.signal,
            timeoutMs: request.timeoutMs
          }
        });
      },
      async generateJson(request) {
        const startedAt = Date.now();
        const compatibleImages = config.supportsVision === true ? request.images : [];
        const authHeader = config.authHeader || 'Authorization';
        const prefix = config.authPrefix === undefined ? 'Bearer ' :
          (config.authPrefix ? `${String(config.authPrefix).trim()} ` : '');
        const headers = Object.assign({}, config.customHeaders || {}, {
          'Content-Type': 'application/json',
          [authHeader]: `${prefix}${config.apiKey}`
        });
        const body = {
          model: config.model,
          messages: [
            { role: 'system', content: shared.withStructuredSchemaPrompt(request, {
              illustrateEmptyClaims: config.jsonMode !== false && request.schemaName === 'figure_unlabeled_overview_standard',
              illustrateEmptyMarkers: config.jsonMode !== false && request.schemaName === 'pdf_figure_panel_inventory_standalone'
            }) },
            { role: 'user', content: shared.openAIChatUserContent(request.userPrompt, compatibleImages) }
          ],
          max_tokens: shared.normalizeOutputTokenLimit(request.maxOutputTokens),
          ...reasoningBody(config, request),
          stream: false
        };
        if (config.jsonMode !== false) body.response_format = { type: 'json_object' };
        const data = await shared.requestJson(
          fetchImpl,
          shared.joinEndpoint(config.baseUrl, '/chat/completions'),
          {
            method: 'POST', headers, body: JSON.stringify(body), signal: request.signal,
            timeoutMs: request.timeoutMs
          }
        );
        shared.emitProviderTelemetry(request, {
          providerId: 'openai-compatible', model: data?.model || config.model,
          elapsedMs: Date.now() - startedAt,
          finishReason: data?.choices?.[0]?.finish_reason,
          usage: data?.usage
        });
        if (data?.choices?.[0]?.finish_reason === 'length') {
          const error = new shared.ProviderRequestError('OUTPUT_TRUNCATED', 'Model output reached its token limit');
          const count = data.usage?.completion_tokens;
          if ((request.schemaName === 'article_chat_json_fallback' ||
              request.schemaName === 'figure_synthesis_standard' ||
              request.schemaName === 'figure_unlabeled_overview_standard') &&
              Number.isSafeInteger(count) && count > 0 && count < body.max_tokens &&
              !data.usage.estimated) {
            error.truncatedBelowLimit = count;
          }
          throw error;
        }
        const text = data.choices?.[0]?.message?.content;
        if (typeof text !== 'string') {
          throw new shared.ProviderRequestError('INVALID_RESPONSE', 'Compatible provider response did not contain text');
        }
        return data.choices[0].finish_reason === 'stop'
          ? shared.parseCompletedJsonText(text) : shared.parseJsonText(text);
      },
      async analyzeChunk(request) {
        return adapter.generateJson({
          ...request,
          schemaName: request.schemaName || 'scientific_annotations',
          responseSchema: request.responseSchema ||
            shared.createAnnotationSchema(request.requestedCategoryIds || [])
        });
      }
    };
    return adapter;
  }

  return { createOpenAICompatibleAdapter };
});
