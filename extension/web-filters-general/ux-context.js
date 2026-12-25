(function(g,factory){const api=factory();if(typeof module==='object')module.exports=api;g.WFGUXContext=api;})(globalThis,function(){
'use strict';
function cleanReadingRequest(question){
 const text=String(question||'').trim().normalize('NFKC');
 if(/^(?:请(?:帮我)?|帮我)?(?:开启|切换到|做一个|做成)?(?:纯净|专注)阅读(?:界面|模式)?[。!]?$/u.test(text)||
    /^\/?(?:优化阅读滤镜|阅读滤镜|出版社论文纯净阅读|clean reading(?: filter)?|clean publisher article)$/iu.test(text))return true;
 const catalog=globalThis.SciLLM;
 const builtin=catalog?.DEFAULT_DISPLAY_QUICK_PROMPTS?.find(row=>row.id==='publisher_clean');
 if(builtin&&text===builtin.prompt.normalize('NFKC'))return true;
 if(!/^Identify the article column,/i.test(text))return false;
 return catalog?.getBuiltinCatalog?.('en')?.settings?.displayQuickPrompts?.some(row=>row.id==='publisher_clean'&&row.prompt.normalize('NFKC')===text)===true;
}
// Only deliberate editing requests switch the normal question box into a preview.
// The same parser runs in the panel and in the worker. Never interpret page text.
const colors = {
  blue: ['蓝', 0, 0, 255], red: ['红', 255, 0, 0], green: ['绿', 0, 128, 0],
  orange: ['橙', 255, 165, 0], yellow: ['黄', 255, 255, 0], cyan: ['青', 0, 255, 255],
  purple: ['紫', 128, 0, 128], pink: ['粉', 255, 192, 203],
  black: ['黑', 0, 0, 0], white: ['白', 255, 255, 255], gray: ['灰', 128, 128, 128]
};
function editRequest(question) {
 return String(question || '').normalize('NFKC').trim().toLowerCase()
   .replace(/^(?:请(?:帮我)?|麻烦(?:帮我)?|帮我|我想要?|我要|please\s+)/u, '').trim()
   .replace(/[。.!]+$/u, '').trim();
}
function textColorChange(question, {adjusting = false} = {}) {
 const text = editRequest(question).replace(/(?:,?并|,?然后)?保存(?:为|到|成)(?:本站|当前网站|这个网站)(?:的)?(?:脚本|滤镜|规则)?$/u,'');
 if (!adjusting && !/(?:网页|页面|这页|本站|webpage|page|website|site)/u.test(text)) return null;
 const zh = /^(?:把|将)?(?:(?:这(?:个|张)?|当前|整个|此|该)?(?:网页|页面)|这页|本站)?(?:上|中|里)?(?:的)?(?:所有|全部)?(?:的)?([蓝红绿橙黄青紫粉])色?(?:的)?(?:字体|文字|文本|字)(?:颜色|色)?(?:都|全部)?(?:改成|变成|换成|改为|替换为|替换成|调成|设为|变为)([蓝红绿橙黄青紫粉黑白灰]色?|#[0-9a-f]{6})$/u.exec(text.replace(/\s+/gu,''));
 const en = /^(?:change|replace|turn|make) (?:all )?(?:the )?([a-z]+) (?:text|font|lettering)(?: on (?:this|the) (?:webpage|page|website|site))? (?:to |with |into )?([a-z]+|#[0-9a-f]{6})(?: on (?:this|the) (?:webpage|page|website|site))?$/u.exec(text);
 if (!zh && !en) return null;
 const key = value => Object.keys(colors).find(k => k === value || colors[k][0] === value.replace(/色$/u, ''));
 const [,from,to] = zh || en, family = key(from), target = key(to);
 if (!family || ['black','white','gray'].includes(family) || family === target || (!target && !to.startsWith('#'))) return null;
 const rgb = target ? colors[target].slice(1) : to.slice(1).match(/../gu).map(pair => Number.parseInt(pair,16));
 return {type:'replaceColor', target:{frame:'top',roots:[],selector:'body'}, properties:['color'],
   fromFamily:family, from:[...colors[family].slice(1),1], to:[...rgb,1]};
}
function outlineFields(question) {
 const text = editRequest(question);
 const layoutExample = /(?:像|类似|仿照|参照|按照|按|跟|和|like |similar to ).{0,14}(?:哔哩哔哩|bilibili|b站|pubmed)/u.test(text);
 if (layoutExample && /(?:视频(?:网站|站|列表)?|论文|文献|检索|结果|网站|网页|页面|这页|站点|site|page|videos?|papers?)/u.test(text) &&
   /(?:做|适配|调整|更改|创建|列进|列入|展示|显示|提取|定制|自定义|生成|仿照|参照|make|adapt|customize|create)/u.test(text)) return true;
 return /(?:每(?:个|篇|条|项|行|一)|论文列表|结果列表|检索结果|条目|多篇|字段|期刊|年份|被引|引用次数|发表时间|作者|视频站|播放量|时长|视频列表|each |every |fields|journal|year|citations)/u.test(text) &&
  /(?:提取|抽取|筛选|显示|展示|排除|过滤|列出|列进|列入|收集|适配|放到|放入|整理|移除|新增|增加|加上|去掉|extract|include|exclude|show)/u.test(text);
}
function displayDepthOnly(text) {
 if (!/(?:大纲|目录|\boutline\b)/u.test(text)) return false;
 return /(?:只|仅|最多|只需)?(?:显示|展示|保留|展开|设置|调到|调整|设为|改成|改为)(?:大纲|目录)?(?:层级|深度)?(?:到|至|为|前|第|到第|至第)?\s*[一二两三四五六七八九十\d]+\s*(?:层|级)(?:标题|目录|大纲)?$|(?:只|仅)?(?:设置|调整|修改)(?:大纲|目录)(?:的)?(?:显示)?(?:深度|层级)$|\b(?:depth|level)\s*\d+$|\b\d+\s*levels?$/u.test(text);
}
function saveAfterPreview(question) {
 const text = editRequest(question);
 if (/(?:不要|别|暂不|无需|不想|不需要|不必|不要自动|don't|do not|without).{0,6}(?:保存|save)/u.test(text)) return '';
 if (/保存(?:为|到|成)(?:本站|当前网站|这个网站)(?:的)?(?:脚本|滤镜|规则)?$/u.test(text)) return 'site';
 if (/(?:保存|存为|存成)(?:为|到|成|并应用于)?(?:同类|相似|同站点|同网站)(?:网页|页面|网站)?(?:的)?(?:脚本|滤镜|规则)?$|save (?:as (?:a )?(?:script|filter) )?for similar pages$/u.test(text)) return 'similar';
 return /(?:并|然后|再|且|同时|,)(?:帮我)?保存(?:为|到|成)?(?:本地|当前网页|网页)?(?:的)?(?:脚本|滤镜|规则)?$|and save (?:it|this filter)$/u.test(text) ? 'save' : '';
}
function filterIntent(question, {adjusting = false, hasPlan = false} = {}) {
 const text = editRequest(question);
 if (!text || text.includes('@@@')) return '';
 if (/^(?:如何编辑此页面|怎么编辑这个网页|how (?:do i|to) edit this page)\??$/u.test(text)) return 'help';
 if (/[?？]|(?:吗|么|呢)$/u.test(text) || displayDepthOnly(text)) return '';
 if (/^(?:我的(?:脚本|滤镜)|(?:列出|查看|打开)(?:我的|已保存的)?(?:网页|页面)?(?:滤镜|脚本)(?:列表)?|my scripts|(?:list|show) (?:my )?(?:saved )?(?:page )?(?:filters|scripts))$/u.test(text)) return 'list';
 if (/^(?:删除|移除)(?:这个|当前|此|该|已保存的?)?(?:网页|页面|侧栏)?(?:大纲|目录)(?:提取|过滤)(?:脚本|滤镜|规则)$/u.test(text)) return 'delete-outline';
 if (/^(?:恢复|还原|重置)(?:默认|原始)?(?:网页|页面|侧栏)(?:的)?(?:大纲|目录)(?:的)?(?:提取(?:范围|规则)?|过滤(?:规则)?)$/u.test(text)) return 'reset-outline';
 if (/^(?:保存|保留)(?:这个|当前|此|本次|该)?(?:网页|页面)?(?:滤镜|脚本|显示调整|大纲提取规则)(?:到(?:本地|当前网页))?$|^save (?:this |the |current )?(?:page )?(?:filter|script)$/u.test(text)) return 'save';
 if (/^(?:仅本站|保存(?:为|到|成)(?:本站|当前网站|这个网站)(?:的)?(?:脚本|滤镜|规则)?|save (?:this )?filter for this site)$/u.test(text)) return 'site';
 if (/^保存(?:到|并应用于)(?:同类|相似)(?:网页|页面)$|^save (?:this )?filter for similar pages$/u.test(text)) return 'similar';
 if (/^(?:删除|移除)(?:这个|当前|此|该|已保存的?)?(?:网页|页面)?(?:滤镜|脚本)$|^(?:delete|remove) (?:this |the |current )?(?:page )?(?:filter|script)$/u.test(text)) return 'delete';
 if (/^(?:还原|恢复|查看)(?:(?:当前|此|这个)?(?:页面|网页)(?:的)?)?(?:原貌|原样|原始显示|原始样式|原始页面)$|^(?:还原|恢复)(?:原始)?(?:网页|页面)$|^(?:暂停|关闭|停用)(?:当前|这个)?(?:网页|页面)?滤镜$|^(?:restore|show) (?:the )?original (?:page|view)$/u.test(text)) return 'restore';
 if (/^(?:预览|查看|打开|显示|重新应用)(?:当前|这个|此)?(?:网页|页面)?滤镜(?:的)?(?:效果)?$|^(?:preview|show) (?:the |current )?(?:page )?filter$/u.test(text)) return 'preview';
 if (/^撤销(?:上一步|上次|刚才的?)?(?:网页|页面)?滤镜(?:调整|修改|预览)?$|^undo (?:the )?(?:last )?filter(?: change)?$/u.test(text)) return 'undo';
 if (hasPlan && /^预览效果$/u.test(text)) return 'preview';
 if (adjusting) {
   if (/^(?:预览(?:一下|效果)?|查看效果|重新预览|preview)$/u.test(text)) return 'preview';
   if (/^(?:撤销(?:上一步|上次修改)?|undo)$/u.test(text)) return 'undo';
   if (/^(?:还原|恢复原状|查看原文|restore)$/u.test(text)) return 'restore';
   if (/^(?:保存|保存到当前网页|保存预览|save)$/u.test(text)) return 'save';
   if (/^(?:取消预览|放弃预览|cancel preview)$/u.test(text)) return 'cancel-preview';
 }
 if (/^(?:(?:把|将)?(?:这个|当前|此|该)?(?:网页|页面|侧栏|插件)?(?:的)?(?:大纲|目录)(?:中|里|的)?(?:只|仅|只需|仅需)?(?:提取|过滤|排除|忽略)|(?:调整|修改|更改|自定义|设置|缩小|扩大)(?:网页|页面|侧栏|插件)?(?:大纲|目录)(?:的)?(?:提取|过滤)|(?:网页|页面|侧栏|插件)(?:大纲|目录)(?:中|里)?(?:只|仅)(?:显示|保留)|(?:filter|customize|adjust) (?:the )?(?:page |web |sidebar )?outline (?:extraction|filters?|to ))/u.test(text)) return 'outline';
 if (outlineFields(text) && /(?:大纲|目录|\boutline\b)/u.test(text) &&
   /^(?:把|将|让|从|给|为|按|在|对|提取|抽取|整理|每|修改|调整|更改|创建|新增|移除|自定义|适配|这(?:个|张)?(?:网站|网页|页面)|(?:网页|页面|侧栏|插件)?(?:的)?(?:大纲|目录)|(?:extract|include|show|add|customize) )/u.test(text)) return 'outline';
 if (textColorChange(text,{adjusting})) return 'display';
 if (/^(?:(?:为|给)(?:这个|当前|此|该)?(?:网页|页面|网站|站点))?(?:创建|新建|制作|做|添加|生成|设计|修改|编辑|调整|更新|更改|自定义|优化)(?:一个|一下)?(?:当前|这个|此|该)?(?:网页|页面|阅读)?滤镜(?:[\s,:、]|$|来|使|让|把|将|并|为|的(?:配色|字体|背景|布局|样式|颜色))|^(?:网页|页面|阅读)滤镜[: ,]|^(?:create|add|make|edit|change|update|modify|customize) (?:a |the |this |current )?(?:web |page |reading )?filter(?:\b|:)/u.test(text)) return 'display';
 if (/^(?:(?:把|将)?(?:这(?:个|张)?|当前|整个|此|该)?(?:网页|页面|这页)(?:上|中|里)?的?(?:所有|全部)?(?:正文|文章)?(?:的)?(?:背景|文字|字体|字号|字色|文本|行距|行高|宽度|边距|配色|布局|链接|侧栏|广告|导航栏|页脚|标题栏).{0,14}(?:改成|改为|调成|调整为|设为|设置为|变为|隐藏|放大|缩小|加大|调大|移到)|(?:隐藏|收起|显示|移除|放大|缩小|调整|加宽|调大|调小)(?:这个|当前|此|该)?(?:网页|页面|这页)(?:上|中|里)?的?(?:所有|全部)?(?:正文|文章)?(?:的)?(?:广告|侧栏|页脚|导航栏|标题栏|字体|字号|字距|行距|行高|宽度|边距|配色|布局))|^(?:change|adjust|hide|remove|increase|decrease) (?:the |this )?(?:page|webpage)(?:'s)? (?:font|text size|background|sidebar|ads|footer|margins|layout)\b/u.test(text)) return 'display';
 return '';
}
function outlineIntent(question){const q=String(question||'').trim();return /(?:调整|修改|自定义|重做|设置|分组|过滤).{0,18}(?:插件)?(?:大纲|目录)|(?:提取|生成).{0,12}(?:插件|侧栏).{0,8}(?:大纲|目录)|(?:大纲|目录).{0,18}(?:提取|分组|层级|范围|字段|排除)|(?:按|每)(?:每)?(?:条|个|篇|项).{0,20}(?:动态|帖子|消息|文章|事件|活动|结果).{0,25}(?:列出|提取|显示|分组)|(?:adjust|customize|change|extract|group).{0,30}(?:outline|toc)/i.test(q);}
function route({question='',adjustmentMode='display',contextScope={},webSearch={mode:'off'},sourceIds=[],adjusting=false,hasAuxiliarySources=false}={}){
 const mode=webSearch?.mode??'off';
 if(!['off','on','deep','auto'].includes(mode))throw Error('WEB_SEARCH_MODE_INVALID');
 const scoped=['sectionIds','sectionTitles','scopes'].some(k=>Array.isArray(contextScope?.[k])&&contextScope[k].length>0);
 if(adjusting&&(adjustmentMode==='outline'||outlineIntent(question))){if(scoped)throw Error('ORIGINAL_CONTEXT_COMBINATION_UNSUPPORTED');return {kind:'outline',webSearch:{mode:'off',enabled:false},contextScope};}
 if(adjusting){if(scoped)throw Error('ORIGINAL_CONTEXT_COMBINATION_UNSUPPORTED');return {kind:'display',webSearch:{mode:'off',enabled:false},contextScope};}
 if(sourceIds.length<=1&&(!hasAuxiliarySources||scoped||mode!=='off'))return {kind:'original',scoped,webSearch:{mode,enabled:['on','deep'].includes(mode)},contextScope};
 if(scoped||mode!=='off')throw Error('ORIGINAL_CONTEXT_COMBINATION_UNSUPPORTED');
 return {kind:'research',webSearch:{mode:'off',enabled:false},contextScope};
}
function shouldSubmit(e){return e.key==='Enter'&&!e.shiftKey&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.isComposing&&!e.composing&&e.keyCode!==229;}
return {route,shouldSubmit,outlineIntent,cleanReadingRequest,filterIntent,textColorChange,outlineFields,saveAfterPreview};
});
