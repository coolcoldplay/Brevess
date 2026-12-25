(() => {
  const api=globalThis.SciLLM ||= {};
  let guide;
  api.readPublisherPageSkill = () => guide ||= fetch(chrome.runtime.getURL('core/skills/adapt-publisher-page/SKILL.md'))
    .then(async response => {
      if(!response.ok)throw Error('网页适配技能未能加载。');
      return (await response.text()).replace(/^---[\s\S]*?\n---\s*/u,'');
    }).catch(error=>{guide=null;throw error;});
  api.publisherSkillIntent = question => {
    const text=String(question || '');
    // Reader visibility is a per-paper preference, not a publisher extraction repair.
    if (/大纲|outline/iu.test(text) && /(?:第?[一二三四五六1-6]|全部|所有)级|层级|隐藏的标题|(?:max )?depth|hidden headings?/iu.test(text) &&
        !/适配|滤镜|提取|抓取|误收|漏收|extractor/iu.test(text)) return '';
    const page=/网页|页面|期刊|出版社|滤镜|纯净阅读|排版|大纲|图录|图目录|图注|publisher|journal page|reading layout|outline|figure catalog/iu;
    const task=/适配|优化|排版|滤镜|纯净|侧栏|导航栏|漏[收提识图章]|错选|混入|误收|误[拆识]|重影|抓取|识别不了|提取不了|(?:图录|图目录|大纲).{0,8}(?:空|错|缺)|adapt|clean up|sidebar|missing|misidentified|extractor/iu;
    if(!page.test(text) || !task.test(text))return '';
    const layout=/网页|页面|本页|期刊|出版社|滤镜|纯净|排版|导航|侧栏|图录|图目录|漏[收提识图章]|混入|误收|误[拆识]|(?:图录|图目录|大纲).{0,8}(?:空|错|缺)|publisher|journal page|reading layout|sidebar|missing|misidentified|extractor/iu;
    if(!layout.test(text))return '';
    if(/只(?:需|要)?(?:检查|诊断)|不要(?:修改|应用|保存)|without (?:changes|editing)|diagnos(?:e|is) only/iu.test(text))return 'inspect';
    if(/撤[销回]|移除(?:本页|网页)?适配|还原.{0,8}(适配|规则)|undo|revert/iu.test(text))return 'remove';
    const asksToInspect=/(?:请|帮我|帮忙)?(?:检查|诊断|看看|分析|判断|评估)|为什么|能否|如何|是否|\b(?:inspect|review|why|how|diagnose|check)\b/iu.test(text);
    const asksForAction=/(?:请|帮我|帮忙|然后|并(?:且)?|顺便|需要|直接|先)(?:把.{0,24}?)?(?:适配|优化|修复|修正|隐藏|移除|应用|调整|改进|补[回全])|\b(?:please|and|then)\s+(?:adapt|fix|hide|apply|repair|clean up)\b/iu.test(text);
    if(asksToInspect && !asksForAction)return 'inspect';
    return /请?(?:适配|优化|修复|修正|纠正|隐藏|清除|移除|应用|调整|改进|改好|补[回全])|(?:please )?(?:adapt|fix|hide|apply|repair|clean up)/iu.test(text) ? 'repair' : 'inspect';
  };
  // A reader may ask to edit the outline and only inspect the figures in the same turn.
  api.publisherWritableModules = (question, mentioned) => {
    const intent=api.publisherSkillIntent(question);
    if(!intent)return mentioned;
    if(intent==='inspect')return [];
    const clauses=String(question).normalize('NFKC').split(/[。！？;；!\n]|顺便|另外|同时|然后|并(?:且)?(?=检查|核对|查看|修复|优化|应用|隐藏)/u);
    const aliases={outline:/@@@大纲/u,figures:/@@@(?:图解|解图)/u};
    const inspect=/检查|核对|核实|查看|验证|诊断|报告|测[量试]|读取|inspect|verify|check/iu;
    const change=/撤销|恢复|还原|修[复改正]|适配|优化|补[回全]|添加|移除|隐藏|重[建选]|应用|保存|删除|restore|fix|apply|repair|undo/iu;
    return mentioned.filter(module=>!aliases[module] || clauses.some(clause=>
      aliases[module].test(clause) && (!inspect.test(clause) || change.test(clause))));
  };
})();
