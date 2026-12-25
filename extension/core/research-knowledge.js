/* Local to the extension origin. Never sent to a provider, sync, or runtime messages. */
(function(root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.BrevessKnowledge = api;
})(globalThis, function(root) {
  'use strict';
  const CATALOG = 'research.catalog.v1', PREFIX = 'research.projection.v1:';
  const norm = s => String(s ?? '').normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
  const valid = s => !!norm(s) && !/^(?:unknown|uncertain|n\/a|未知|不详|未说明|未确定|待核|不确定|未报告)$/u.test(norm(s));
  const canonical = x => JSON.stringify(Object.entries(x || {}).filter(([,v])=>valid(v))
    .map(([k,v])=>[k,norm(v)]).sort(([a],[b])=>a.localeCompare(b)));
  function initialCatalog() {
    // Names adapted from CL, see THIRD_PARTY_NOTICES.md. No inference of
    // alpha/beta lineage from a paper reporting only a CD marker.
    const cells = [
      ['CL:0000084','T 细胞','T cell','T cells','T淋巴细胞','T 淋巴细胞','T细胞','T lymphocyte'],
      ['local:cd4t','CD4⁺ T 细胞','CD4+ T cell','CD4+ T cells','CD4+ T细胞','CD4+T细胞'],
      ['local:cd8t','CD8⁺ T 细胞','CD8+ T cell','CD8+ T cells','CD8+ T细胞','CD8+T细胞'],
      ['CL:0000624','CD4⁺ αβ T 细胞','CD4-positive, alpha-beta T cell'],
      ['CL:0000625','CD8⁺ αβ T 细胞','CD8-positive, alpha-beta T cell'],
      ['CL:0000236','B 细胞','B cell','B cells','B细胞'],
      ['CL:0000235','巨噬细胞','macrophage','macrophages'],
      ['CL:0000129','小胶质细胞','microglial cell','microglia'],
      ['CL:0000540','神经元','neuron','neurons']
    ];
    const parents = [null,0,0,1,2];
    const entities = cells.map(([entityId,name,...aliases],i)=>({
      entityId,name,aliases,type:'entity',definition:entityId.startsWith('CL:') ?
        aliases[0]+' · Cell Ontology 2026-11-13 · '+entityId+' · CC BY 4.0' : '按标志物分组，未限定受体亚型',
      parents:parents[i]==null ? [] : [{parentId:cells[parents[i]][0],kind:'isA'}]
    }));
    const attributes = [
      ['count','绝对数量','absolute count'],['fraction','比例','proportion'],['expression','表达','expression'],
      ['activity','活性','activity'],['secretion','分泌','secretion'],['localization','定位','localization'],
      ['infiltration','浸润','infiltration'],['exhaustion','耗竭','exhaustion'],['cytotoxicity','细胞毒性','cytotoxicity'],
      ['influx','流入','influx'],['clearance','清除','clearance'],['permeability','通透性','permeability']
    ].map(([attributeId,name,...aliases])=>({attributeId,name,aliases}));
    return {revision:0,entities,attributes};
  }
  function validateCatalog(c) {
    for (const [collection,id] of [['entities','entityId'],['attributes','attributeId']]) {
      const rows = c?.[collection];
      if (!Array.isArray(rows) || rows.some(r=>!r || !valid(r.name) ||
        typeof r.name!=='string' || typeof r[id]!=='string'|| !valid(r[id]) ||
        !Array.isArray(r.aliases) || r.aliases.some(a=>typeof a!=='string')) ||
        new Set(rows.map(r=>r[id])).size!==rows.length) throw Error('名称或标识无效、重复');
    }
    const byId = new Map(c.entities.map(e=>[e.entityId,e]));
    for (const e of c.entities) {
      if (!['entity','intervention'].includes(e.type) || !Array.isArray(e.parents) ||
          e.parents.some(p=>!['isA','partOf'].includes(p.kind)||!byId.has(p.parentId))) throw Error('请核对类型和上级');
    }
    for (const kind of ['isA','partOf']) {
      const visiting = new Set(), done = new Set();
      function visit(id) {
        if (visiting.has(id)) throw Error('不能创建循环层级');
        if (done.has(id)) return;
        visiting.add(id);
        for (const p of byId.get(id).parents) if (p.kind===kind) visit(p.parentId);
        visiting.delete(id);
        done.add(id);
      }
      for (const id of byId.keys()) visit(id);
    }
    return c;
  }
  // The model supplies paper-local names, never global catalogue IDs. Only
  // explicit definitions and exact, unambiguous terms give a reusable identity.
  const indexes = new WeakMap();
  const spelling = name=>norm(name).replace(/[‐‑‒–−]/gu,'-')
    .replace(/\s*([+\-])\s*/gu,'$1').replace(/(?<=\p{Script=Han})\s+|\s+(?=\p{Script=Han})/gu,'')
    .replace(/\b(cells|nodes|vessels|neurons|macrophages|lymphocytes|tumors|tumours|receptors|proteins)\b/gu,m=>m.slice(0,-1));
  const short = v=>typeof v==='string' && /^[a-z]{0,2}[A-Z]{2,6}s?$/u.test(v.trim());
  const acceptable = v=>typeof v==='string' && v.trim().length>=2 && v.length<=120 && valid(v) &&
    !/^(?:not (?:shown|reported|applicable)|unknown|none|control|baseline|untreated|vehicle|未注明|未提供|未说明|未测量|未知|不适用|实验组|处理组|对照组?|基线|时间线|实验时间线|统计学|其他|组别)$/iu.test(v.trim()) &&
    !/(?:[<>{}\n\r;；。？！=↑↓↔%]|对比|相比|相较|\b(?:versus|vs\.?)\b|https?:\/\/|(?:对照|治疗|处理|实验|基线|阴性|阳性|安慰剂)组$|\b(?:control|treated|treatment|experimental|sham|placebo|intervention) groups?$|(?:比例|百分比|荧光强度|荧光面积|占比|表达水平|细胞数量|的数量|比值|显著增加|显著降低|显著升高|分布体积|评分|变化量)$)/iu.test(v.trim());
  function defines(code,full) {
    if(!acceptable(code)||!acceptable(full)||short(full)||spelling(code)===spelling(full))return false;
    if(full.includes(code)&&/(?:\p{Script=Han}|[+⁺−-]|\b(?:positive|negative|activated|treated|control|wild type|knockout)\b)/iu.test(full))return false;
    return short(code) || (code.trim().length<=8 && /^[a-zA-Z0-9]+$/u.test(code.trim()) &&
      /[A-Z]/u.test(code) && (/\p{Script=Han}/u.test(full)||full.length>=code.length+3));
  }
  function terms(side) {
    if (!side || side.unresolved || !acceptable(side.name)) return [];
    const name=side.name.trim().normalize('NFKC');
    const parts=[name];
    const pair=name.match(/^(.{2,90}?)\s*\(([^()]{2,60})\)$/u);
    // Keep biological qualifiers such as positive markers or anatomical sites
    // intact. A parenthesis alone is not proof of synonymy.
    if (pair && /^\p{L}[\p{L}\d +\-]{1,28}$/u.test(pair[2]) &&
        (short(pair[2]) || /\p{Script=Han}/u.test(pair[1]) && /^[A-Za-z][A-Za-z -]{5,}$/u.test(pair[2]))) {
      if (acceptable(pair[1]) && !/^(?:positive|negative|activated|treated|control|mouse|human|left|right|brain)$/iu.test(pair[2]))
        parts.unshift(pair[1].trim());
    }
    const alias=side.alias;
    if (acceptable(alias) && !short(alias) && !/^(?:[a-z]{2,4}|\d+)$/u.test(alias.trim())) {
      // A reported expansion may resolve a bare acronym in this paper. It
      // does not teach the rest of the library that the acronym has one sense.
      if (defines(name,alias)) return [alias.trim()];
      if (defines(alias,name)) return [name];
      if (!name.includes(alias) && !alias.includes(name) &&
          /\p{Script=Han}/u.test(name)!==/\p{Script=Han}/u.test(alias)) parts.push(alias.trim());
    }
    return [...new Set(parts.filter(v=>!short(v)))];
  }
  // An abbreviation belongs to a single paper. Collect explicit definitions
  // before resolving its other figures. No alias learned here goes into the
  // global index, even if it happens to be unique in the current library.
  const explanations=new WeakMap();
  const localCode=s=>s.trim().replace(/(?<=[A-Z])s$/u,'');
  // Read only explicitly defined initialisms in this article. Matching the
  // initials of adjacent words is conservative by design. A second pass
  // handles "long name (LN)" followed by "deep LN (dLN)" in either order.
  function paperGlossary(paragraphs) {
    const forms=new Map(),shortened=new Map();
    let remaining=1200000;
    for (const p of paragraphs||[]) {
      if (remaining<=0 || forms.size>=512) break;
      if(typeof p?.text!=='string') continue;
      const t=p.text.slice(0,remaining).normalize('NFKC').replace(/\u00ad/gu,'').replace(/\s+/gu,' ');
      remaining-=t.length;
      for (const m of t.matchAll(/\(([a-zA-Z][a-zA-Z0-9]{1,8})\)/gu)) {
        const key=localCode(m[1]);
        if(!/[A-Z]/u.test(key)||key.length<2||forms.size>=512)continue;
        const suffix=t.slice(Math.max(0,m.index-140),m.index).trim().match(/[a-zA-Z0-9-]+(?: [a-zA-Z0-9-]+){0,8}$/u);
        if(!suffix)continue;
        const words=suffix[0].split(' ');
        let letters='',matched=false;
        for(let i=words.length-1;i>=0;i--){
          const w=words[i];
          letters=(short(w)?localCode(w):w.split('-').map(x=>x[0]||'').join(''))+letters;
          if(letters.length<key.length)continue;
          if(i<words.length-1&&letters.toLowerCase()===key.toLowerCase()){
            matched=true;
            const long=words.slice(i).join(' ');
            if(!forms.has(key))forms.set(key,new Set());
            if(forms.get(key).size<12)forms.get(key).add(long);
            // Coordinated anatomical terms can share a noun phrase. Require
            // both initialisms, the same suffix and a complementary adjective.
            const pair=t.slice(m.index+m[0].length,m.index+m[0].length+80)
              .match(/^\s*(?:,\s*)?(?:and|or|versus|vs\.?)\s+(?:the\s+)?([a-z]+)\s*\(([a-zA-Z][a-zA-Z0-9]{1,8})\)/iu);
            if(pair){
              const next=localCode(pair[2]),head=words[i].toLowerCase(),other=pair[1].toLowerCase();
              const opposites=['deep superficial','anterior posterior','medial lateral','proximal distal',
                'left right','ipsilateral contralateral','dorsal ventral','upper lower'];
              if(opposites.some(x=>x===head+' '+other||x===other+' '+head)&&key.length>=3&&
                 next.toLowerCase()===other[0]+key.slice(1).toLowerCase()&&forms.size<512){
                if(!forms.has(next))forms.set(next,new Set());
                if(forms.get(next).size<12)forms.get(next).add([other,...words.slice(i+1)].join(' '));
              }
            }
          }
          break;
        }
        // Some technical abbreviations use two initials and an internal
        // letter from the second word. Require repeated explicit definitions,
        // never just a match to a sequence of letters in the article.
        if(!matched&&/^[A-Z]{3}$/u.test(key)&&words.length>=2&&shortened.size<512){
          const [a,b]=words.slice(-2);
          if(![a,b].every(w=>/^[a-z]{3,}$/iu.test(w)&&!short(w))||
             (a[0]+b[0]).toUpperCase()!==key.slice(0,2)||!b.slice(1).toUpperCase().includes(key[2]))continue;
          if(!shortened.has(key))shortened.set(key,new Map());
          const candidates=shortened.get(key),name=a+' '+b,k=spelling(name);
          if(candidates.size<12||candidates.has(k))candidates.set(k,{name,n:1+(candidates.get(k)?.n||0)});
        }
      }
    }
    for(const [code,options] of shortened){
      if(options.size!==1||forms.has(code)||forms.size>=512)continue;
      const {name,n}=options.values().next().value;
      if(n>1)forms.set(code,new Set([name]));
    }
    const result=[];
    for(const [code,values] of forms) {
      const long=new Map();
      for(const value of values){
        const words=value.split(' ').map(w=>{
          if(!short(w))return w;
          const nested=forms.get(localCode(w));
          if(!nested||nested.size!==1)return '';
          const expansion=nested.values().next().value;
          return expansion.split(' ').some(short)?'':expansion;
        });
        if(words.every(Boolean)&&acceptable(words.join(' ')))long.set(spelling(words.join(' ')),words.join(' '));
      }
      if(long.size)result.push([code,[...long.values()]]);
    }
    return result;
  }
  // Paper-local expansions are useful for finding text, never for asserting an edge.
  // Index definitions once. No specialty lexicon or scans over the global catalog.
  function paperTerms(glossary=[]) {
    const defs=new Map(glossary.filter(([,v])=>v.length===1).map(([abbr,v])=>[abbr,v[0]]));
    return text=>{
      const result=new Set();
      for(const match of String(text||'').slice(0,2500).normalize('NFKC').matchAll(/\b[A-Za-z][A-Za-z0-9]{1,9}\b/gu)){
        const name=defs.get(localCode(match[0]));
        if(name)result.add(name);
        if(result.size>=12)break;
      }
      return [...result];
    };
  }
  // Proposals are evidence-local: a user's taxonomy is never edited by a model.
  // Reuse the IDs in the local term index for proposed parents and locations.
  // Only declared isA links are transitive. Do not take the closure of AI guesses.
  const vague=/^(?:body|tissues?|organs?|samples?|cells?|agents?|treatments?|drugs?|systems?|methods?|techniques?|procedures?|models?|objects?|participants?|patients?|people|proteins?|measures?|interventions?|groups?|生物体|人体|样品|样本|组织|细胞|药物|干预|处理|操作|方法|模型|技术|实体|对象|指标|材料|部位|未知|无)$/iu;
  const combination=/联合|组合|联用|合用|共同处理|\s[+&]\s|(?:和|与|或|及)(?=[a-z\d])|(?<=[a-z\d])(?:和|与|或|及)|\b(?:and|or|plus|combined|combination|co-treatment)\b/iu;
  function hierarchyName(value) {
    if(!acceptable(value)||vague.test(value.trim())||short(value)||
        combination.test(value)||
        /(?:\b(?:versus|vs)\b|混合|对照|试验组|[、，。;；<>|])/iu.test(value))return '';
    return value.normalize('NFKC').trim();
  }
  function proposed(side,definitions){
    if(!side||side.unresolved||!['entity','intervention'].includes(side.type))return [];
    const proposals=[];
    function add(kind,word,type=side.type){
      if(!word)return;
      const meanings=definitions?.get(type+'|'+localCode(word));
      if(meanings?.size>1)return;
      const name=hierarchyName(meanings?.size===1?meanings.values().next().value:word);
      if(!name||[side.attribute,side.qualifiers?.state].some(v=>spelling(v)===spelling(name)))return;
      // A code embedded in a longer name may denote a component, marker,
      // strain or treatment. Never turn just that substring into an alias.
      if(kind==='base'&&/^[A-Za-z\d.-]{2,14}$/u.test(name)&&/[A-Z\d]/u.test(name)&&
        spelling(side.name)!==spelling(name)&&spelling(side.name).includes(spelling(name)))return;
      if(kind!=='site'&&spelling(name)===spelling(side.qualifiers?.location))return;
      if(!proposals.some(x=>x.kind===kind&&spelling(x.name)===spelling(name)))proposals.push({name,type,kind});
    }
    if(!combination.test(side.name)){
      add('base',side.base);
      // An acronym's full form can be useful even if the same paper labels
      // this observation in another language. Never resolve an acronym globally.
      for(const word of [side.name,side.alias]){
        if(!word||!short(word))continue;
        // This is a text expansion of an abbreviation, not a permanent alias
        // of a possibly more specific translated name.
        const original=definitions?.original?.get(localCode(word));
        if(original?.length===1&&(short(side.name)||!/[+⁺−]/u.test(side.name)))add('base',original[0]);
      }
      const place=side.qualifiers?.location?.trim();
      if(place&&side.name?.startsWith(place)){
        const code=side.name.slice(place.length).replace(/^(?:内|中)?的?\s*/u,'');
        const original=short(code)&&definitions?.original?.get(localCode(code));
        if(original?.length===1)add('base',original[0]);
      }
      add('isA',side.parent);
    }
    add('site',side.qualifiers?.location,'entity');
    // Preserve components and variant codes as context only. A compound is
    // still a single intervention; a modified strain is not its parent strain.
    for(const [token] of String(side.name||'').matchAll(/(?<![A-Za-z0-9])[A-Za-z][A-Za-z0-9]{1,12}(?![A-Za-z0-9]|[+⁺−-](?:\s|$))/gu)){
      if(token===side.name||proposals.length>=7)continue;
      const original=definitions?.original?.get(localCode(token));
      if(original?.length===1&&short(token))add('mention',original[0]);
      else if(!original&&/^[A-Z]{1,6}\d{2,6}$/u.test(token))add('mention',token);
    }
    return proposals;
  }
  function hierarchyForEndpoint(side,c,definitions=explanations.get(c)) {
    if(!side?.entityId||side.unresolved||!c?.entities)return [];
    const ids=lookup(c).ids,entity=ids.get(side.entityId);
    if(!entity||side.type&&side.type!==entity.type)return [];
    const links=new Map();
    function add(entry,kind,depth,source){
      if(!entry||links.has(entry.entityId)||links.size>=8)return;
      links.set(entry.entityId,{id:entry.entityId,name:entry.name,kind,depth,source});
    }
    add(entity,'self',0,entity.provisional?'local':'catalog');
    for(const link of links.values()){
      if(link.depth>=4)continue;
      for(const p of ids.get(link.id)?.parents||[]){
        if(p.kind==='isA')add(ids.get(p.parentId),'isA',link.depth+1,'catalog');
      }
    }
    for(const hint of proposed(side,definitions)){
      let entry=resolveEntity(hint.name,c,hint.type);
      // A location can be compared even when it was never a measured
      // endpoint. It must not create a new catalogue entry or alias.
      if(['site','mention'].includes(hint.kind)&&!entry&&!endpointMatches(hint,c).size){
        const prefix=hint.kind==='site'?'place:':'mention:'+hint.type+':';
        entry={entityId:prefix+spelling(hint.name),name:hint.name};
      }
      if(hint.kind==='isA'&&entity.parents?.some(p=>p.kind==='isA'))continue;
      if(hint.kind==='isA'&&entry?.parents?.some(p=>p.parentId===entity.entityId))continue;
      add(entry,hint.kind,hint.kind==='isA'?1:0,'figure');
    }
    return [...links.values()];
  }
  function hierarchyForClaim(claim,c) {
    const out={};
    for(const key of ['from','to'])out[key]=hierarchyForEndpoint(claim?.[key],c);
    return out;
  }
  function paperExpansions(sides,glossary) {
    const definitions=new Map();
    definitions.original=new Map(glossary||[]);
    for (const s of sides) {
      if (!s || s.unresolved || s.entityId || !s.type) continue;
      const [abbr,long]=defines(s.name,s.alias)?[s.name,s.alias]:[s.alias,s.name];
      if (!defines(abbr,long)) continue;
      const key=s.type+'|'+localCode(abbr);
      if (!definitions.has(key)) definitions.set(key,new Map());
      definitions.get(key).set(spelling(long),long);
    }
    for(const [abbr,names] of glossary||[])for(const type of ['entity','intervention']){
      const key=type+'|'+abbr;
      const terms=definitions.get(key);
      if(terms?.size===1 && names.length===1 && /\p{Script=Han}/u.test(terms.values().next().value))continue;
      const expanded=terms||new Map();
      for(const term of names)expanded.set(spelling(term),term);
      definitions.set(key,expanded);
    }
    return definitions;
  }
  function expanded(side,definitions) {
    if (!side || side.entityId || side.unresolved || typeof side.name!=='string' || defines(side.name,side.alias)) return side;
    const matches=definitions?.get(side.type+'|'+localCode(side.name));
    if(matches?.size>1)return {...side,unresolved:true};
    return matches?.size===1 ? {...side,alias:matches.values().next().value} : side;
  }
  // Only while a search owns the detached catalogue. A subsequent edit,
  // including an in-place change before the first lookup, must use live names.
  const searchKeys=new WeakMap();
  function indexName(index,e,key) {
    if(!index.names.has(key))index.names.set(key,new Set());
    index.names.get(key).add(e);
  }
  function addToIndex(index,e,name=spelling(e.name)) {
    index.ids.set(e.entityId,e);
    indexName(index,e,name);
    for(const alias of e.aliases)indexName(index,e,spelling(alias));
  }
  function lookup(catalog) {
    let index=indexes.get(catalog);
    if(!index || index.revision!==catalog.revision || index.ids.size!==catalog.entities.length){
      index={revision:catalog.revision,ids:new Map(),names:new Map()};
      const cached=searchKeys.get(catalog);
      for(let i=0;i<catalog.entities.length;i++){
        const e=catalog.entities[i];
        if(cached && i>=cached.offset){
          // Keep one string per candidate, not an array for each alias list.
          const name=cached.names[i-cached.offset]??=spelling(e.name);
          addToIndex(index,e,name);
        }else addToIndex(index,e);
      }
      indexes.set(catalog,index);
    }
    return index;
  }
  function resolveEntity(name, catalog, type) {
    if (!valid(name) || !catalog?.entities) return null;
    const index=lookup(catalog);
    const matches=new Set(index.names.get(spelling(name)));
    if(index.ids.has(name))matches.add(index.ids.get(name));
    const candidates=[...matches].filter(e=>!type||type===e.type);
    return candidates.length===1 ? candidates[0] : null;
  }
  function endpointMatches(side,c) {
    const index=lookup(c),matches=new Set();
    for(const term of terms(side))for(const e of index.names.get(spelling(term))||[]){
      if(!side.type||side.type===e.type)matches.add(e);
    }
    return matches;
  }
  function resolveEndpoint(side,c) {
    if(!side || side.unresolved || !c?.entities)return null;
    if(side.entityId)return lookup(c).ids.get(side.entityId)||null;
    side=expanded(side,explanations.get(c));
    if(side.unresolved)return null;
    const matches=endpointMatches(side,c);
    if(matches.size===1)return matches.values().next().value;
    if(matches.size || !side.name || defines(side.name,side.alias))return null;
    const entry=resolveEntity(side.name,c,side.type);
    return entry?.provisional && short(side.name) ? null : entry;
  }
  const ends = claims=>claims.flatMap(r=>{const c=r?.claim||r;return [c?.from,c?.to].filter(Boolean);});
  function addCandidates(c,sides) {
    const added=[];
    for (const side of sides) {
      if(!side || side.unresolved || side.entityId || !['entity','intervention'].includes(side.type))continue;
      const names=terms(side);
      if(!names.length || endpointMatches(side,c).size)continue;
      const entry={entityId:'auto:'+root.crypto.randomUUID(),type:side.type,name:names[0],aliases:names.slice(1),
        provisional:true,parents:[],definition:'由论文解图提取 · 名称与范围待核对'};
      const index=lookup(c);
      c.entities.push(entry);addToIndex(index,entry);added.push(entry);
    }
    return added;
  }

  function descendants(id, catalog, kind='isA') {
    const ids = new Set([id]), children = new Map();
    for (const e of catalog.entities) for (const p of e.parents) if (p.kind===kind) {
      if (!children.has(p.parentId)) children.set(p.parentId,[]);
      children.get(p.parentId).push(e.entityId);
    }
    for (const parent of ids) for (const child of children.get(parent)||[]) ids.add(child);
    return ids;
  }
  function differences(a,b) {
    const out=[];
    for (const key of new Set([...Object.keys(a||{}),...Object.keys(b||{})])) {
      if (norm(a?.[key])!==norm(b?.[key])) out.push(key);
    }
    return out;
  }
  function issue(a,b) {
    if (!a?.from || !a.to || !b?.from || !b.to) return 'review';
    for (const k of ['from','to']) {
      const x=a[k],y=b[k];
      if (!x.entityId || !y.entityId || !valid(x.attribute) || !valid(y.attribute)) return 'review';
      if (x.entityId!==y.entityId || norm(x.attribute)!==norm(y.attribute)) return 'incomparable';
      if (canonical(x.qualifiers)!==canonical(y.qualifiers)) return 'limited';
    }
    for (const [x,y] of [[a.relation,b.relation],[a.baseline,b.baseline],[a.from.change,b.from.change]]) {
      if (!valid(x)||!valid(y)) return 'review';
      if (norm(x)!==norm(y)) return 'incomparable';
    }
    const x=a.conditions||{}, y=b.conditions||{};
    const diff=differences(x,y);
    if (diff.some(k=>valid(x[k])&&valid(y[k]))) return 'incomparable';
    if (diff.length || ['species','model','time','dose','compartment','endpoint'].some(k=>!valid(x[k]))) return 'review';
    return '';
  }
  function compare(a,b) {
    const mismatch=issue(a,b);
    if (mismatch) return mismatch;
    const direction = v=>['increase','增加','升高','上调','↑'].includes(norm(v)) ? 1 :
      ['decrease','减少','降低','下降','下调','↓'].includes(norm(v)) ? -1 : 0;
    const product=direction(a.to.change)*direction(b.to.change);
    return product>0?'support':product<0?'oppose':'review';
  }
  function preparePaths(rows) {
    const adj=new Map();
    for (const r of rows) {
      const c=r.claim, id=c?.from?.entityId;
      if (!id || !c.to?.entityId || id===c.to.entityId || ['isA','partOf'].includes(c.relation) ||
          r.identityConflict || r.unavailable) continue;
      if (!adj.has(id)) adj.set(id,[]);
      adj.get(id).push(r);
    }
    for (const list of adj.values()) list.sort((a,b)=>Number(!!b.reviewed)-Number(!!a.reviewed));
    return adj;
  }
  function stepGaps(last,r,stepNumber) {
    const gaps=[],c=r.claim;
    if (!r.reviewed) gaps.push('第 '+stepNumber+' 步未核查');
    if (!valid(c.to.change)||c.to.change==='noDifference'||/相关|correl|association/iu.test(c.relation)) gaps.push('第 '+stepNumber+' 步不能推出因果');
    if (last) {
      if (!valid(last.to.attribute)||norm(last.to.attribute)!==norm(c.from.attribute)||
          !valid(last.to.change)||norm(last.to.change)!==norm(c.from.change)) gaps.push('中间属性或变化缺少衔接');
      if (canonical(last.to.qualifiers)!==canonical(c.from.qualifiers)) gaps.push('中间实体限定不同');
      const diff=differences(last.conditions,c.conditions);
      const names={model:'模型',time:'时间',compartment:'区室',endpoint:'终点',denominator:'分母',
        dose:'剂量',species:'物种',population:'人群',unit:'单位',intervention:'干预',control:'对照'};
      if (diff.length) gaps.push('条件不同或未报告 · '+diff.map(k=>names[k]||k).join(' / '));
      if (['species','model','time','dose','compartment','endpoint'].some(k=>!valid(c.conditions?.[k])||!valid(last.conditions?.[k]))) gaps.push('适用条件不完整');
    }
    return gaps;
  }
  function findPaths(rows, start, end, {depth=3,limit=24,budget=1500}={}) {
    const paths=[];
    if (!start || !end || start===end) return paths;
    const adj=rows instanceof Map ? rows : preparePaths(rows);
    const queue=[{id:start,steps:[],seen:new Set([start]),gaps:[]}], unique=new Set();
    for (let i=0;i<queue.length;i++) {
      const path=queue[i], last=path.steps.at(-1)?.claim;
      for (const r of adj.get(path.id)||[]) {
        if (--budget<0 || paths.length>=limit) { paths.truncated=true; return paths; }
        const c=r.claim, id=c.to.entityId;
        if (path.seen.has(id)) continue;
        const steps=path.steps.concat(r), gaps=[...path.gaps];
        gaps.push(...stepGaps(last,r,steps.length));
        if (id===end) {
          const key=JSON.stringify(steps.map(s=>[s.workspaceId,s.id,s.claim.claimId]));
          if (steps.length>1&&!unique.has(key)) {
            unique.add(key);
            paths.push({steps,gaps:[...new Set(gaps)],inferred:true});
          }
        } else if (steps.length<Math.min(5,depth)) queue.push({id,steps,seen:new Set([...path.seen,id]),gaps});
      }
    }
    return paths;
  }
  // Existing store, separate keys. A projection and its source versions are
  // always read in one transaction. A lost background wakeup only delays work.
  const run = (stores,mode,fn)=>root.SciLLM.runUserDataTransaction(root.indexedDB,stores,mode,fn);
  const request = r=>root.SciLLM.requestToPromise(r);
  // Immutable candidate rows and exact term buckets live separately from
  // manually saved catalog versions. Normal figure saves read only the buckets
  // required by this paper. Appending a term never dirties every old paper.
  const AUTO='research.entity.v1:', TERM='research.term.v1:', HEAD='research.head.v1';
  const range=prefix=>IDBKeyRange.bound(prefix,prefix+'\uffff');
  const lookupKeys=side=>[...(side.entityId ? ['id:'+side.entityId] : []),
    ...[...terms(side),side.name].filter(Boolean).map(s=>'name:'+spelling(s))];
  const entryKeys=e=>['id:'+e.entityId,...[e.name,...e.aliases].map(s=>'name:'+spelling(s))];
  const readHead=async meta=>(await request(meta.get(HEAD)))?.value || {revision:0,version:0};
  // Issue the next IDB request in the same transaction. A search can be
  // cancelled between pages without materializing a second full record list.
  async function scan(meta,prefix,size,signal,visit) {
    let bounds=range(prefix);
    for(;;){
      const batch=await request(meta.getAll(bounds,size));
      signal?.throwIfAborted();
      for(const record of batch)visit(record);
      if(batch.length<size || batch.at(-1).key===bounds.upper)return;
      bounds=IDBKeyRange.bound(batch.at(-1).key,bounds.upper,true);
    }
  }
  async function readCatalog(tx) {
    const meta=tx.objectStore('meta');
    const [main,entries,head]=await Promise.all([request(meta.get(CATALOG)),request(meta.getAll(range(AUTO))),readHead(meta)]);
    const c=main?.value||initialCatalog();
    return {...c,candidateVersion:head.version,entities:c.entities.concat(entries.map(r=>r.entry))};
  }
  // Only the append-only candidate set is shared between searches. Its writer
  // advances HEAD in the same transaction, and a manual save changes revision
  // and clears the set. Never serve a result without a fresh storage read.
  const searchCandidates=new WeakMap(), MAX_CACHED_CANDIDATES=65536, MAX_ADDITIONS=128;
  function plainCandidate(e) {
    if(e?.provisional!==true || typeof e.entityId!=='string' || !e.entityId.startsWith('auto:') ||
        !Array.isArray(e.parents) || e.parents.length || !Array.isArray(e.aliases) ||
        e.aliases.some(a=>typeof a!=='string'))return false;
    for(const key of Object.keys(e)){
      if(key!=='parents' && key!=='aliases' && typeof e[key]==='object')return false;
    }
    return true;
  }
  async function candidateDelta(meta,saved,count) {
    const keys=await request(meta.getAllKeys(range(AUTO)));
    // Both lists are in IDB key order. An append may insert anywhere, but
    // every old key must still be present, in order, with its own spellings.
    const entries=[], names=[], added=[];
    let prior=0;
    for(let i=0;i<keys.length;i++){
      const old=saved.entries[prior];
      if(old && keys[i]===AUTO+old.entityId){
        entries[i]=old;
        names[i]=saved.names[prior++];
      }else if(added.length<count-saved.entries.length)added.push(i);
      else return null;
    }
    if(prior!==saved.entries.length || keys.length!==count)return null;
    const records=await Promise.all(added.map(i=>request(meta.get(keys[i]))));
    for(const [n,{key,entry}] of records.entries()){
      if(!plainCandidate(entry) || key!==AUTO+entry.entityId)return null;
      entries[added[n]]=entry;
    }
    return {entries,names};
  }
  async function searchCatalog(tx,main,head,signal) {
    const meta=tx.objectStore('meta'), saved=searchCandidates.get(tx.db);
    const version=head.version, revision=main.revision;
    let snapshot;
    const eligible=tx.db && Number.isSafeInteger(revision) && revision===head.revision &&
      Number.isSafeInteger(version) && version>0;
    if(eligible && saved && saved.revision===revision){
      const count=await request(meta.count(range(AUTO)));
      const added=count-saved.entries.length;
      if(!added && version===saved.version)snapshot=saved;
      if(added>0 && added<=MAX_ADDITIONS && version>saved.version && count<=MAX_CACHED_CANDIDATES)
        snapshot=await candidateDelta(meta,saved,count);
    }
    if(!snapshot){
      const entries=[];
      let reusable=eligible;
      await scan(meta,AUTO,2048,signal,r=>{
        entries.push(r.entry);
        if(reusable)reusable=entries.length<=MAX_CACHED_CANDIDATES &&
          plainCandidate(r.entry) && r.key===AUTO+r.entry.entityId;
      });
      // Bound retained memory. Unknown or richer records use the same detached
      // full read as editing, which never consults this cache.
      if(!reusable || !entries.length){
        searchCandidates.delete(tx.db);
        return {...main,candidateVersion:version,entities:main.entities.concat(entries)};
      }
      snapshot={entries,names:[]};
    }
    const {entries,names}=snapshot;
    searchCandidates.set(tx.db,{version,revision,entries,names});
    // The public catalogue is editable. Do not share even its nested arrays.
    const c={...main,candidateVersion:version,entities:main.entities.concat(
      entries.map(e=>({...e,aliases:e.aliases.slice(),parents:[]})))};
    searchKeys.set(c,{offset:main.entities.length,names});
    return c;
  }
  async function indexEntries(meta,entities,replace=false) {
    const batches=new Map();
    for(const entry of entities)for(const key of new Set(entryKeys(entry))) {
      if(!batches.has(key))batches.set(key,[]);
      batches.get(key).push(entry);
    }
    const write=async([suffix,entries])=>{
      const key=TERM+suffix;
      const bucket=replace ? [] : (await request(meta.get(key)))?.entries||[];
      // Two matches of the same type suffice to prove ambiguity. Individual
      // entries remain available in full via ID and the catalog editor.
      const counts=new Map();
      const bounded=bucket.concat(entries).filter(e=>{
        const n=(counts.get(e.type)||0)+1;
        counts.set(e.type,n);
        return n<=2;
      });
      await request(meta.put({key,entries:bounded}));
    };
    const groups=[...batches];
    for(let i=0;i<groups.length;i+=256)await Promise.all(groups.slice(i,i+256).map(write));
  }
  const GLOSSARY='research.glossary.v1:';
  async function scopedCatalog(tx,sides,register,head,binding,prepared) {
    const meta=tx.objectStore('meta');
    head ||= await readHead(meta);
    const key=binding?.workspaceId && binding.documentHash && GLOSSARY+binding.workspaceId;
    const terms=!prepared && key ? await request(meta.get(key)) : null;
    const definitions=paperExpansions(sides,prepared ? prepared.glossary : terms && terms.hash===binding.documentHash &&
      terms.generation===binding.workspaceGeneration ? terms.glossary : []);
    sides=sides.map(side=>expanded(side,definitions));
    const extra=sides.flatMap(s=>proposed(s,definitions));
    const keys=new Set([...sides,...extra].flatMap(lookupKeys));
    // Older manual catalogs need one upgrade, not a full scan on every save.
    // A read-only session can consult the old format without changing it.
    const stored=prepared ? prepared.stored : !head.indexed && (await request(meta.get(CATALOG)))?.value;
    if(stored && register) {
      await indexEntries(meta,stored.entities);
      head={...head,revision:stored.revision,indexed:true};
      await request(meta.put({key:HEAD,value:head}));
    }
    const manual=head.indexed ? {entities:[],revision:head.revision} : stored||initialCatalog();
    const found=new Map(manual.entities.map(e=>[e.entityId,e]));
    const hits=await Promise.all([...keys].map(key=>request(meta.get(TERM+key))));
    for(const bucket of hits)for(const e of bucket?.entries||[])found.set(e.entityId,e);
    // Manual taxonomies may be much larger than this paper. Follow at most
    // four levels and a fixed number of direct IDs, never load all children.
    let fringe=[...found.values()],remaining=96;
    for(let depth=0;depth<4&&remaining;depth++){
      const parentIds=new Set();
      for(const item of fringe)for(const p of item.parents||[]){
        if(p.kind==='isA'&&!found.has(p.parentId)&&parentIds.size<remaining)parentIds.add(p.parentId);
      }
      if(!parentIds.size)break;
      const parents=await Promise.all([...parentIds].map(id=>request(meta.get(TERM+'id:'+id))));
      fringe=parents.flatMap(bucket=>bucket?.entries||[]);
      remaining-=parentIds.size;
      for(const e of fringe)found.set(e.entityId,e);
    }
    const c={...manual,entities:[...found.values()],candidateVersion:head.version};
    explanations.set(c,definitions);
    if(register){
      const additions=addCandidates(c,sides.concat(extra.filter(h=>['base','isA'].includes(h.kind))));
      if(additions.length){
        await indexEntries(meta,additions);
        await Promise.all(additions.map(entry=>request(meta.put({key:AUTO+entry.entityId,entry}))));
        c.candidateVersion=head.version+1;
        await request(meta.put({key:HEAD,value:{...head,revision:c.revision,version:c.candidateVersion}}));
      }
    }
    return c;
  }
  const catalogForEndpoints=(sides,{register=true,binding}={})=>run('meta',register?'readwrite':'readonly',
    tx=>scopedCatalog(tx,sides.filter(Boolean),register,null,binding));
  const catalogForClaims=(claims,options)=>catalogForEndpoints(ends(claims),options);

  const catalog = ()=>run('meta','readonly',readCatalog);
  const history = ()=>run('meta','readonly', async tx=>(await request(tx.objectStore('meta').get(CATALOG)))?.history || []);
  function notify() {
    if (!root.BroadcastChannel) return;
    const channel=new root.BroadcastChannel('brevess-knowledge');
    channel.postMessage({type:'changed'});
    channel.close();
  }
  async function updateCatalog(value, expectedRevision) {
    const next=validateCatalog(structuredClone(value));
    const changed = await run('meta','readwrite', async tx=>{
      const store=tx.objectStore('meta'), record=await request(store.get(CATALOG));
      const prev=await readCatalog(tx);
      if ((value.candidateVersion??prev.candidateVersion)!==prev.candidateVersion)
        throw Error('本机目录有新候选，请刷新后再修改');
      if (prev.revision!==expectedRevision) throw Error('其他窗口已修改目录，请重新打开核对');
      for (const [field,id] of [['entities','entityId'],['attributes','attributeId']]) {
        const old=new Map(prev[field].map(r=>[r[id],r.name]));
        for (const item of next[field]) {
          const name=old.get(item[id]);
          if (name && name!==item.name && !item.aliases.includes(name)) item.aliases.push(name);
        }
      }
      const updated={revision:prev.revision+1,updatedAt:Date.now(),entities:next.entities,attributes:next.attributes};
      await request(store.delete(range(AUTO)));
      await request(store.delete(range(TERM)));
      await indexEntries(store,updated.entities,true);
      updated.candidateVersion=prev.candidateVersion;
      await request(store.put({key:HEAD,value:{version:prev.candidateVersion,revision:updated.revision,indexed:true}}));
      await request(store.put({key:CATALOG,value:updated,history:[prev,...(record?.history||[])]}));
      return updated;
    });
    notify();
    return changed;
  }
  const include = path=>['figures/inventory.json','figures/workspace-draft.json','article/structure.json','pdf/document.json','article/bibliography.json','pdf/bibliography.json'].includes(path) ||
    path.startsWith('internal/figure-retry-staging/');
  const stamp = (owner,c)=>JSON.stringify([10,c.revision,owner.workspaceGeneration,owner.storageRevision,owner.contentHash,owner.title]);
  const writeProjections=fn=>run(['workspaces','workspaceAssets','meta'],'readwrite',fn);
  async function refresh(id,force=false) {
    return writeProjections(tx=>projectWorkspace(tx,id,force));
  }
  async function projectWorkspace(tx,id,force) {
      const meta=tx.objectStore('meta'), key=PREFIX+id;
      const owner=await request(tx.objectStore('workspaces').get(id));
      if (!owner || owner.deletionPending || owner.webRetention==='visit-v1') {
        await request(meta.delete(key));
        await request(meta.delete(GLOSSARY+id));
        return [];
      }
      const head=await readHead(meta);
      const stored=!head.indexed && (await request(meta.get(CATALOG)))?.value;
      if(!head.indexed&&!head.revision)head.revision=stored?.revision||0;
      const token=stamp(owner,head);
      if (!force) {
        const cached=await request(meta.get(key));
        if (cached?.token===token && Array.isArray(cached.rows)) return cached.rows;
      }
      const store=tx.objectStore('workspaceAssets');
      const keys=await request(store.index('workspaceId').getAllKeys(id));
      const visible=keys.filter(k=>include(k.slice(id.length+1)));
      const assets=visible.some(k=>k.startsWith(id+'\0figures/')) ?
        await Promise.all(visible.map(k=>request(store.get(k)))):[];
      // Never publish an unconfirmed retry, even after a worker crash.
      if (assets.some(a=>a.relativePath.startsWith('internal/') && a.content?.status==='pending_confirmation')) {
        await request(meta.delete(key));
        return null;
      }
      const projection=root.BrevessKnowledgeProjection;
      if (!projection) throw Error('解图索引组件未加载');
      const snapshot={workspace:owner,assets:assets.filter(a=>!a.relativePath.startsWith('internal/') &&
        (!a.workspaceGeneration || a.workspaceGeneration===owner.workspaceGeneration))};
      const raw=projection.projectEvidence(snapshot,null,{deferResolution:true});
      const sides=ends(raw.filter(row=>row.claim).map(row=>row.identityConflict||row.editedAt&&!(row.claim.from.entityId&&row.claim.to.entityId) ?
        {from:{...row.claim.from,unresolved:true},to:{...row.claim.to,unresolved:true}} : row.claim));
      const article=snapshot.assets.find(a=>a.relativePath==='article/structure.json')?.content;
      const binding={workspaceId:id,workspaceGeneration:owner.workspaceGeneration,documentHash:article?.documentHash};
      let glossary=[];
      if(raw.length && binding.documentHash) {
        const k=GLOSSARY+id, old=force ? null : await request(meta.get(k));
        if(force || old?.format!==3 || old.hash!==binding.documentHash || old.generation!==owner.workspaceGeneration ||
          old.revision!==article.revision){
          const source=await request(store.get(id+'\0article/paragraphs.json'));
          const paragraphs=source?.workspaceId===id && source.workspaceGeneration===owner.workspaceGeneration &&
            source.content?.revision===article.revision && source.content?.paragraphs;
          if(Array.isArray(paragraphs)){
            glossary=paperGlossary(paragraphs);
            await request(meta.put({key:k,format:3,generation:owner.workspaceGeneration,
              hash:binding.documentHash,revision:article.revision,glossary}));
          }else await request(meta.delete(k));
        }else glossary=old.glossary||[];
      }
      const c=await scopedCatalog(tx,sides,true,head,binding,{glossary,stored});
      const terms=paperTerms(glossary);
      const rows=raw.map(row=>{
        const result=projection.resolveRow(row,c);
        if(result.claim)result.hierarchy=hierarchyForClaim(result.claim,c);
        const concepts=terms([row.observation,row.design,row.claim?.from?.name,row.claim?.to?.name,
          row.claim?.from?.qualifiers?.location,row.claim?.to?.qualifiers?.location].filter(Boolean).join(' · '));
        if(concepts.length)result.concepts=concepts;
        return result;
      });
      await request(meta.put({key,token,rows}));
      return rows;
  }
  async function repairProjections(ids,signal) {
    // Keep the original registration order. A failed group rolls back before
    // retrying its papers independently, so a bad source cannot hide its peers.
    const repair=group=>writeProjections(async tx=>{
      for(const id of group){
        signal?.throwIfAborted();
        await projectWorkspace(tx,id,true);
      }
      signal?.throwIfAborted();
    });
    for(let start=0;start<ids.length;start+=8){
      const group=ids.slice(start,start+8);
      signal?.throwIfAborted();
      try{await repair(group);}
      catch{
        signal?.throwIfAborted();
        if(group.length>1)for(const id of group){
          await repair([id]).catch(()=>null);
          signal?.throwIfAborted();
        }
      }
    }
  }
  // Only an explicit workspace alias can contribute personal corrections.
  // Never mutate the saved PDF metadata or join by a similar-looking title.
  function bibliographyView(library) {
    const entries=new Map();
    for (const e of library?.entries||[]) for (const id of e.aliases) {
      if (id.startsWith('workspace:')) entries.set(id,e);
    }
    return (row,id=row.workspaceId)=>{
      const e=entries.get(id);
      if (!e) return row;
      if (e.removedAt) return null;
      const view={...row};
      for (const key of ['title','journal','authors','publicationDate']) {
        if (e.fields[key]) view[key]=e.fields[key];
      }
      if (e.fields.authors) view.authorText=e.fields.authors;
      if (e.fields.publicationDate) view.year=e.fields.publicationDate.slice(0,4);
      for (const k of ['doi','pmid']) {
        if (!e.fields[k]) continue;
        const value=norm(e.fields[k]).replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/u,'');
        const ok=k==='doi' ? /^10\.\d{4,9}\/\S+$/u.test(value) : /^\d{1,12}$/u.test(value);
        if (!ok || (row[k] && norm(row[k])!==value)) view.identityConflict=true;
        else view[k]=value;
      }
      if (view.identityConflict) view.reviewed=false;
      else if (view.doi||view.pmid) view.paperId=view.doi?'doi:'+norm(view.doi):'pmid:'+view.pmid;
      return view;
    };
  }
  let libraryStore;
  function reconcileContext(rows,c) {
    // The same site may later occur as an actual entity in another paper.
    // Resolve both against today's catalogue without changing saved claims.
    const resolved=new Map();
    for(const row of rows)for(const side of ['from','to']){
      const levels=row.hierarchy?.[side];
      if(!levels?.some(l=>l.kind==='site'||l.kind==='mention'))continue;
      row.hierarchy[side]=levels.flatMap(level=>{
        if(level.kind!=='site'&&level.kind!=='mention')return [level];
        const type=level.kind==='site'?'entity':row.claim[side].type;
        if(!resolved.has(type))resolved.set(type,new Map());
        const byName=resolved.get(type);
        if(!byName.has(level.name)){
          const entry=resolveEntity(level.name,c,type);
          byName.set(level.name,{entry,ambiguous:!entry&&endpointMatches({name:level.name,type},c).size>0});
        }
        const {entry,ambiguous}=byName.get(level.name);
        if(!entry&&(level.kind==='mention'||ambiguous))return [];
        return [{...level,id:entry?.entityId||'place:'+spelling(level.name),name:entry?.name||level.name}];
      });
    }
    return rows;
  }
  function reconcilePapers(rows) {
    const byDoi=new Map(), byPmid=new Map();
    for (const r of rows) if (!r.identityConflict && r.doi && r.pmid) {
      const doi=norm(r.doi), pmid=norm(r.pmid);
      for (const [map,k,v] of [[byDoi,doi,pmid],[byPmid,pmid,doi]]) {
        if (!map.has(k)) map.set(k,new Set());
        map.get(k).add(v);
      }
    }
    for (const r of rows) {
      const doi=norm(r.doi), pmid=norm(r.pmid), ds=byPmid.get(pmid), ps=byDoi.get(doi);
      if (r.identityConflict||ds?.size>1||ps?.size>1||byDoi.get(ds?.values().next().value)?.size>1||byPmid.get(ps?.values().next().value)?.size>1) {
        r.identityConflict=true;
        r.paperId='unresolved:'+r.workspaceId;
        r.reviewed=false;
      } else if (ds?.size===1) r.paperId='doi:'+ds.values().next().value;
    }
    return rows;
  }
  function findRelated(rows,c,q={}) {
    const name=norm(q.text), entity=q.entityId || (name&&resolveEntity(name,c)?.entityId);
    const ids=entity && (q.includeChildren===false ? new Set([entity]) : descendants(entity,c));
    const attr=c.attributes.filter(a=>[a.name,...a.aliases].some(v=>norm(v)===name));
    const terms=attr.length===1 ? [attr[0].name,...attr[0].aliases].map(norm) : [name];
    return rows.filter(r=>{
      if (q.excludePaperId && r.paperId===q.excludePaperId || q.reviewedOnly && !r.reviewed) return false;
      const a=r.claim;
      if (q.claim && (!a || !a.from.entityId || !a.to.entityId ||
        a.from.entityId!==q.claim.from?.entityId || a.to.entityId!==q.claim.to?.entityId)) return false;
      if (!name && !ids) return true;
      const direct=ids && (ids.has(a?.from?.entityId)||ids.has(a?.to?.entityId));
      if (q.entityId && !direct && q.includeChildren===false) return false;
      if (direct && (!name || !q.entityId)) return true;
      const levels=['from','to'].flatMap(side=>r.hierarchy?.[side]||[]);
      const byId=direct || (ids && q.includeChildren!==false &&
        levels.some(level=>['base','isA'].includes(level.kind)&&ids.has(level.id)));
      if (q.entityId && !byId) return false;
      if (name && !(byId&&!q.entityId)) {
        const text=norm([r.title,r.doi,r.pmid,r.figure,r.observation,r.notes,a?.from?.name,a?.to?.name,...levels.map(x=>x.name),
          a?.from?.attribute,a?.to?.attribute,...Object.values(a?.conditions||{})].join(' '));
        if (!terms.some(t=>text.includes(t))) return false;
      }
      return true;
    }).map(r=>q.claim ? {...r,stance:compare(q.claim,r.claim),differences:differences(q.claim.conditions,r.claim.conditions)} : r)
      .sort((a,b)=>Number(!!b.reviewed)-Number(!!a.reviewed));
  }
  async function search(q={}) {
    const snapshot=final=>run(['meta','workspaces'],'readonly',async tx=>{
      const meta=tx.objectStore('meta');
      const [main,head,owners]=await Promise.all([request(meta.get(CATALOG)),readHead(meta),
        request(tx.objectStore('workspaces').getAll())]);
      q.signal?.throwIfAborted();
      const source=main?.value||initialCatalog();
      const active=new Map(), dirty=[], rows=[];
      for(const w of owners)if(!w.deletionPending && w.webRetention!=='visit-v1')
        active.set(PREFIX+w.workspaceId,{owner:w});
      // Recheck every row, even after a previous clean read.
      if(active.size)await scan(meta,PREFIX,128,q.signal,entry=>{
        const item=active.get(entry.key);
        if(!item || entry.token!==stamp(item.owner,source) || !Array.isArray(entry.rows) ||
            entry.rows.some(r=>r?.workspaceId!==item.owner.workspaceId || !r.id))return;
        item.rows=entry.rows;
      });
      for(const item of active.values()){
        if(!item.rows)dirty.push(item.owner.workspaceId);
        else for(const row of item.rows)rows.push(row);
      }
      if (!final && dirty.length) return {dirty};
      // A manual rebuild is also the escape hatch after restoring records
      // outside the catalogue writer, even if counts and clocks still match.
      if (q.rebuild) searchCandidates.delete(tx.db);
      const c=await searchCatalog(tx,source,head,q.signal);
      return {c,dirty,rows};
    });
    try {
      q.signal?.throwIfAborted();
      let state=q.rebuild ? null : await snapshot(false);
      const todo=q.rebuild ? await run('workspaces','readonly',
        tx=>request(tx.objectStore('workspaces').getAllKeys())) : state.dirty;
      await repairProjections(todo,q.signal);
      q.signal?.throwIfAborted();
      if (!state || todo.length) state=await snapshot(true);
      if (root.BrevessLibraryCatalog?.createLibraryCatalogStore && state.rows.length) {
        libraryStore ||= root.BrevessLibraryCatalog.createLibraryCatalogStore();
        const view=bibliographyView(await libraryStore.read());
        state.rows=state.rows.map(row=>view(row)).filter(Boolean);
      }
      q.signal?.throwIfAborted();
      const rows=findRelated(reconcilePapers(reconcileContext(state.rows,state.c)),state.c,q);
      searchKeys.delete(state.c);
      return {catalog:state.c,rows,
        errors:state.dirty.length ? [state.dirty.length+' 篇待同步，请核对解图重试或重建索引'] : []};
    } catch (e) {
      if (q.signal?.aborted || e?.name==='AbortError') throw e;
      return {catalog:initialCatalog(),rows:[],errors:['本机资料库暂不可用，请检查存储权限并重试']};
    }
  }
  return {initialCatalog,validateCatalog,catalog,catalogForEndpoints,catalogForClaims,paperGlossary,paperTerms,hierarchyForEndpoint,hierarchyForClaim,updateCatalog,history,resolveEntity,resolveEndpoint,descendants,compare,preparePaths,stepGaps,
    differences,findPaths,bibliographyView,reconcilePapers,findRelated,search,refresh,include,notify};
});
