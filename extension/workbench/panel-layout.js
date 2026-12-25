(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  Object.assign(root.Workbench ||= {},api);
})(globalThis,()=>{
  'use strict';
  const gap=16;
  const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
  const measure=(s,cls)=>globalThis.Workbench?.measureWorkbenchText?.(s,cls) ??
    Array.from(s).reduce((sum,c)=>sum+(c.charCodeAt(0)>255?15:8),0);

  // The text renderer and the optimiser share the line breaks. Avoid cutting
  // an English word when it can fit on the next line.
  function panelLines(text,width,cls='panel-body',limit=80){
    const rows=[];
    for(const paragraph of String(text||'').split(/\r?\n/)){
      if(paragraph.length<=width && measure(paragraph,cls)<=width-2){
        rows.push(paragraph);
        if(rows.length>=limit)break;
        continue;
      }
      const chars=Array.from(paragraph);
      let i=0;
      if(!chars.length)rows.push('');
      while(i<chars.length&&rows.length<limit){
        let lo=1,hi=Math.min(chars.length-i,Math.max(1,Math.ceil(width/2)));
        while(lo<hi){
          const n=Math.ceil((lo+hi)/2);
          if(measure(chars.slice(i,i+n).join(''),cls)<=width-2)lo=n;
          else hi=n-1;
        }
        let end=i+lo;
        if(end<chars.length&&/\w/.test(chars[end])&&/\w/.test(chars[end-1])){
          let word=end;
          while(word>i&&/\w/.test(chars[word-1]))word--;
          if(word>i)end=word;
        }
        rows.push(chars.slice(i,end).join('').trimEnd());
        i=end;
        while(chars[i]===' ')i++;
      }
      if(rows.length>=limit)break;
    }
    return rows;
  }
  function panelText(panel){
    return [...new Set(['purpose','experiment','readout','expectedResult','result']
      .map(k=>String(panel[k]||'').trim()).filter(Boolean))].join('\n');
  }
  function tableRows(table){
    const names=table.showRowNames;
    return [
      ...(table.showColumnNames?[[...(names?['']:[]),...table.columns.map(c=>c.name)]]:[]),
      ...table.rows.map(r=>[...(names?[r.name]:[]),...table.columns.map(c=>table.cells[r.id]?.[c.id]||'')])
    ];
  }
  function panelMetrics(p,width,letter,aspect){
    const inner=Math.max(16,width-24),title=String(p.title||'Panel').replace(new RegExp('^'+letter+'\\s*[｜|]\\s*','i'),'');
    const heading=panelLines(letter+'  '+title,inner,'node-title',32);
    const body=panelText(p),lines=body?panelLines(body,inner):[];
    const top=heading.length*20+18;
    const table=p.groupTable;
    let tableHeight=0;
    if(table){
      const cols=table.columns.length+Number(!!table.showRowNames),cell=Math.max(12,(width-18)/cols-12);
      for(const row of tableRows(table)){
        tableHeight+=11+19*Math.max(1,...row.map(s=>panelLines(String(s).slice(0,800),cell,'node-title',20).length));
        if(tableHeight>1000)break;
      }
      tableHeight=Math.min(1000,tableHeight+5);
    }
    const imageHeight=aspect?clamp(Math.round(inner/aspect),95,590)+(p.references?.length&&!p.ownAssetId?20:0):0;
    const textHeight=lines.length?lines.length*20+8:0;
    const height=clamp(top+textHeight+imageHeight+tableHeight+12,aspect||table?155:138,1480);
    return {heading,lines,top,tableHeight,textHeight,imageHeight,height};
  }

  // Partition consecutive panels into justified rows. Every row has exactly
  // the same outer width. The cost accounts for unused areas, narrow images
  // and broken column alignment; the order of the stored panels never changes.
  function panelLayouts(panels,{aspects={},ratio=1.45}={}){
    const fixed=[],rows=[];
    for(const p of panels){
      if(p.locked||p.manual||(p.kind&&p.kind!=='panel'))fixed.push(p);
      else rows.push(p);
    }
    if(!rows.length)return [];
    const letters=new Map();
    let index=0;
    for(const p of panels)if(!p.kind||p.kind==='panel'){
      let letter='',v=++index;
      while(v){letter=String.fromCharCode(65+(v-1)%26)+letter;v=Math.floor((v-1)/26);}
      letters.set(p.id,letter);
    }
    const n=rows.length,cache=new Map();
    const meta=rows.map((p,i)=>{
      const aspect=clamp(Number(aspects[p.id])||0,0,8);
      const table=p.groupTable;
      const cols=table?table.columns.length+Number(!!table.showRowNames):0;
      const min=Math.max(202,cols*68+18,aspect?Math.min(380,Math.round(172*Math.sqrt(aspect)+24)):0);
      const text=panelText(p);
      const ideal=Math.round(Math.max(min,cols*97+18,aspect?clamp(285*Math.sqrt(aspect),230,510):0,
        242+Math.min(148,Math.sqrt(text.length+String(p.title||'').length)*9)));
      return {min,ideal,aspect,at(w){
        const key=i+':'+w;
        if(!cache.has(key))cache.set(key,panelMetrics(p,w,letters.get(p.id),aspect).height);
        return cache.get(key);
      }};
    });
    const widths=new Set();
    const minWidth=Math.max(...meta.map(m=>m.min));
    const typical=meta.reduce((sum,m)=>sum+m.ideal,0)/n;
    for(let k=1;k<=Math.min(n,6);k++){
      for(const factor of [0.88,1,1.16])widths.add(Math.max(minWidth,Math.round(typical*k*factor)+(k-1)*gap));
    }
    const candidates=[];
    for(const width of widths){
      const best=[{cost:0,height:0}];
      for(let end=1;end<=n;end++){
        let minimum=-gap;
        for(let i=end-1;i>=Math.max(0,end-6);i--){
          minimum+=gap+meta[i].min;
          if(minimum>width)break;
          const part=meta.slice(i,end),count=part.length;
          const room=m=>m.aspect ? Math.max(50,235*m.aspect-m.min) : Math.max(45,m.ideal-m.min);
          const weight=part.reduce((s,m)=>s+room(m),0);
          const column=Math.floor((width-(count-1)*gap)/count);
          const align=part.every(m=>!m.aspect&&m.min<=column)&&
            Math.max(...part.map(m=>m.ideal))<1.38*Math.min(...part.map(m=>m.ideal));
          let used=0,height=0,penalty=0;
          const cells=part.map((m,j)=>{
            const w=j===count-1?width-used:align?column:m.min+Math.floor((width-minimum)*room(m)/weight);
            const h=m.at(w);
            const x=used;
            used+=w+gap;
            height=Math.max(height,h);
            penalty+=Math.log(w/m.ideal)**2*1.35;
            return {x,w,h};
          });
          const waste=cells.reduce((sum,c)=>sum+(height-c.h)*c.w,0)/(height*width);
          const balance=i?Math.abs(count-best[i].cells.length):0;
          const cost=best[i].cost+height+gap+height*(2.5*waste+penalty/count+.15*balance**2);
          if(!best[end]||cost<best[end].cost)best[end]={cost,previous:i,cells,rowHeight:height,height:best[i].height+height+gap};
        }
      }
      const height=best[n].height-gap;
      const partitions=[];
      for(let i=n;i>0;i=best[i].previous)partitions.push(best[i]);
      partitions.reverse();
      const signature=partitions.map(r=>r.cells.length).join('-');
      const uneven=partitions.slice(1).reduce((s,r,i)=>s+Math.abs(r.cells.length-partitions[i].cells.length),0);
      const score=Math.abs(Math.log(width/height/clamp(ratio,1.12,1.85)))+
        .52*(best[n].cost/(height+gap)-1)+.14*uneven;
      candidates.push({width,height,score,partitions,signature});
    }
    const left=Math.round(Math.min(...panels.map(p=>Number(p.x)||0)));
    const top=Math.round(Math.min(...panels.map(p=>Number(p.y)||0)));
    const seen=new Set(),result=[];
    for(const c of candidates.sort((a,b)=>a.score-b.score)){
      if(seen.has(c.signature)||c.score>candidates[0].score+.72)continue;
      seen.add(c.signature);
      let x=left,y=top;
      if(fixed.length){
        // Fixed panels and annotations retain both size and coordinates.
        const right=Math.max(...fixed.map(p=>p.x+(p.w||p.width||190)))+gap;
        const bottom=Math.max(...fixed.map(p=>p.y+(p.h||p.height||82)))+gap;
        const nearX=Math.min(...fixed.map(p=>p.x)),nearY=Math.min(...fixed.map(p=>p.y));
        const shape=(w,h)=>Math.abs(Math.log(w/h/ratio));
        x=nearX;y=nearY;
        if(shape(right+c.width-x,Math.max(bottom-y,c.height))<shape(Math.max(right-x,c.width),bottom+c.height-y))x=right;
        else y=bottom;
      }
      const geometry=new Map();
      for(const r of c.partitions){
        r.cells.forEach((cell,j)=>geometry.set(rows[r.previous+j].id,{x:x+cell.x,y,w:cell.w,h:r.rowHeight}));
        y+=r.rowHeight+gap;
      }
      result.push({signature:c.signature,score:c.score,panels:panels.map(p=>({...p,...geometry.get(p.id)}))});
      if(result.length>=4)break;
    }
    return result;
  }
  return {panelLayouts,panelLines,panelText,panelMetrics,tableRows};
});
