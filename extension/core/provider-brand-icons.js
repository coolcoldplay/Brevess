/* Bundled brand icons. Never send credentials, model IDs or custom URLs to an icon service. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SciLLM = Object.assign(root.SciLLM || {}, api);
})(globalThis, function () {
  'use strict';
  const brands = Object.freeze({
    openai: ['OpenAI', 'openai.png'],
    anthropic: ['Anthropic Claude', 'claude.png'],
    gemini: ['Google Gemini', 'gemini.png'],
    deepseek: ['DeepSeek', 'deepseek.ico'],
    typesafe: ['TypeSafe Jev', 'typesafe.png'],
    grok: ['Grok · xAI', 'grok.png'],
    kimi: ['Kimi · 月之暗面', 'kimi.ico'],
    zhipu: ['智谱 GLM', 'zhipu.png'],
    doubao: ['豆包 · 火山方舟', 'doubao.png'],
    qwen: ['通义千问 · 阿里云百炼', 'qwen.png'],
    hunyuan: ['腾讯混元', 'hunyuan.png'],
    qianfan: ['百度千帆', 'qianfan.ico'],
    minimax: ['MiniMax', 'minimax.ico']
  });
  const aliases = { 'codex-local': 'openai', 'deepseek-harness': 'deepseek', 'hunyuan-tokenhub': 'hunyuan', 'hunyuan-classic': 'hunyuan' };
  const officialHosts = Object.freeze({
    'api.openai.com': 'openai', 'api.anthropic.com': 'anthropic',
    'generativelanguage.googleapis.com': 'gemini', 'api.deepseek.com': 'deepseek',
    'api.typesafe.ai': 'typesafe', 'api.x.ai': 'grok',
    'api.moonshot.cn': 'kimi', 'api.moonshot.ai': 'kimi',
    'open.bigmodel.cn': 'zhipu', 'api.z.ai': 'zhipu',
    'ark.cn-beijing.volces.com': 'doubao', 'dashscope.aliyuncs.com': 'qwen',
    'dashscope-intl.aliyuncs.com': 'qwen', 'dashscope-us.aliyuncs.com': 'qwen',
    'tokenhub.tencentmaas.com': 'hunyuan', 'api.hunyuan.cloud.tencent.com': 'hunyuan',
    'qianfan.baidubce.com': 'qianfan', 'api.minimaxi.com': 'minimax', 'api.minimax.io': 'minimax'
  });
  function getProviderBrand(profile = {}) {
    const config = profile.config || {};
    let id = String(profile.providerId || '');
    if (id === 'openai-compatible') {
      id = String(config.presetId || 'custom');
      if (!id || id === 'custom') {
        try {
          const url = new URL(config.baseUrl);
          id = url.protocol === 'https:' && !url.username && !url.password ? officialHosts[url.hostname] : '';
        } catch (_) { id = ''; }
      }
    }
    id = aliases[id] || id;
    const brand = Object.hasOwn(brands, id) ? brands[id] : null;
    return brand ? { id, label: brand[0], src: 'icons/providers/' + brand[1] } : null;
  }
  // These identify a *model*, not the identity of a gateway. Keep settings'
  // strict provider/HTTPS-host matching separate, even on compatible APIs.
  const families = [
    ['deepseek', /deep[ _-]?seek|深度求索/i],
    ['anthropic', /claude|anthropic/i],
    ['gemini', /gemini/i], ['gemma', /gemma/i],
    ['openai', /gpt|chatgpt|openai|o[134](?=$|[-_. ])/i],
    ['qwen', /qwen|qwq|qvq|通义千问|千问/i],
    ['kimi', /kimi|moonshot|月之暗面/i], ['zhipu', /(?:chat)?glm|zhipu|z[.-]ai|智谱/i],
    ['doubao', /doubao|bytedance|豆包/i], ['hunyuan', /hunyuan|hy\d|混元/i],
    ['qianfan', /ernie|qianfan|文心/i], ['minimax', /mini[-_]?max/i],
    ['grok', /grok|x[.-]?ai\b/i], ['mistral', /mi[sx]tral|ministral|codestral|devstral|pixtral|magistral|voxtral/i],
    ['meta', /(?:meta[-_ ])?llama/i], ['microsoft', /phi[-_. ]?\d|microsoft/i],
    ['nvidia', /nemotron|nvidia/i], ['cohere', /cohere|command[-_ ]?[ar]\b/i],
    ['aya', /aya[-_ ]/i], ['perplexity', /sonar|perplexity/i], ['nova', /(?:amazon[.-])?nova/i],
    ['ai21', /jamba|ai21/i], ['ai2', /olmo|allenai/i], ['ibm', /granite/i],
    ['nousresearch', /hermes|nousresearch/i], ['arcee', /arcee|trinity/i],
    ['yi', /yi[-_ ]|01-ai/i], ['stepfun', /step(?:fun|[-_ ]?\d)|阶跃/i],
    ['spark', /spark|讯飞星火/i], ['baichuan', /baichuan|百川/i],
    ['longcat', /longcat/i], ['xiaomimimo', /mimo|xiaomi/i], ['internlm', /internlm|书生/i],
    ['ling', /(?:ring|ling)[-_ ]\d|inclusionai/i], ['rwkv', /rwkv/i], ['sensenova', /sensenova|商汤/i],
    ['openrouter', /openrouter/i], ['siliconcloud', /silicon(?:flow|cloud)|硅基流动/i],
    ['huggingface', /huggingface/i], ['together', /together/i], ['fireworks', /fireworks/i],
    ['deepinfra', /deepinfra/i], ['cerebras', /cerebras/i], ['groq', /groq/i],
    ['bedrock', /bedrock/i], ['modelscope', /modelscope|魔搭/i], ['ollama', /ollama/i],
    ['lmstudio', /lm[-_ ]?studio/i], ['vllm', /vllm/i]
  ].map(([id, pattern]) => [id, new RegExp('^(?:' + pattern.source + ')', 'i')]);
  const gateways = {
    'openrouter.ai':'openrouter', 'api.siliconflow.cn':'siliconcloud', 'api.siliconflow.com':'siliconcloud',
    'api.groq.com':'groq', 'api.mistral.ai':'mistral', 'api.perplexity.ai':'perplexity',
    'api.cohere.com':'cohere', 'api.together.xyz':'together', 'api.together.ai':'together',
    'api.fireworks.ai':'fireworks', 'api.deepinfra.com':'deepinfra', 'api.cerebras.ai':'cerebras',
    'router.huggingface.co':'huggingface', 'api-inference.modelscope.cn':'modelscope',
    'integrate.api.nvidia.com':'nvidia', 'api.stepfun.com':'stepfun', 'api.xiaomimimo.com':'xiaomimimo',
    'api.baichuan-ai.com':'baichuan', 'api.longcat.chat':'longcat', 'spark-api-open.xf-yun.com':'spark'
  };
  function getChatModelBrand(profile = {}, model = profile.config?.model) {
    const provider = getProviderBrand(profile);
    if (provider && profile.providerId !== 'openai-compatible') return provider;
    // A gateway may return e.g. "org/vendor/model:variant". Prefer the
    // specific model over a routing namespace or a user-edited profile name.
    const detect = text => families.find(([,pattern]) => pattern.test(text))?.[0];
    const parts = String(model || '').trim().slice(0, 256).split('/').reverse();
    let id = detect(parts[0]) || detect(parts[1] || '');
    if (!id && provider) return provider;
    if (!id) {
      try {
        const url = new URL(profile.config?.baseUrl);
        if (url.protocol === 'https:' && !url.username && !url.password && Object.hasOwn(gateways,url.hostname))
          id = gateways[url.hostname];
      } catch { /* No gateway hint. */ }
    }
    id ||= detect(String(profile.name || '').trim().slice(0, 96)) || 'api';
    return getProviderBrand({providerId:id}) || {id, src:'icons/models/' + id + '.svg'};
  }
  return { getProviderBrand, getChatModelBrand };
});
