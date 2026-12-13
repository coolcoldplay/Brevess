const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {projectFile} = require('../scripts/project-paths.cjs');

test('a lazy article can change its text hash while the exact paper and legend stay bound', async () => {
    const url='https://example.org/paper';
    const figure={figureId:'one',caption:'Figure 1: Legend',panelHints:[]};
    const globals={location:{href:url},contentNavigationIdentity:()=>url,articleWorkspaceLifecycleGeneration:1,
        setTimeout:()=>0,clearTimeout(){},findFigureAnalysisTarget:()=>figure,
        buildArticleWorkspaceSnapshot:()=>({documentHash:'hydrated',url,displayTitle:'Paper'}),
        SciLLM:{webPanelReader:{journalSources:async()=>({sources:[]})}}};
    vm.runInNewContext(fs.readFileSync(projectFile('core','journal-club-images.js'),'utf8'),globals);
    const request={action:'journalClubFigureOpen',operationId:'test',figureId:'one',documentHash:'early',
        sourceUrl:url,sourceTitle:'Paper',caption:figure.caption};
    const read=globals.SciLLM.journalClubImageRequest;
    assert.equal((await read(request)).pictures.length,0);
    for (const change of [{sourceTitle:'Different'},{caption:'Different'},{sourceUrl:url+'2'},{documentHash:''}])
        await assert.rejects(read({...request,...change}),{code:'JOURNAL_CLUB_DOCUMENT_CHANGED'});
    figure.sourceKind='pdf-page-caption';
    await assert.rejects(read(request),{code:'JOURNAL_CLUB_DOCUMENT_CHANGED'});
});

test('Journal Club uses live note fields, panel pictures and figure-specific notes', async () => {
    const slides = [], messages = [], actions = [], phases = [];
    let cancelAtCompression = false;
    let clicked, noteReloads = 0, download;
    const button = {addEventListener(_, fn) { clicked = fn; }, setAttribute() {}, removeAttribute() {}};
    const anchor = {click() { download = this.download; }, remove() {}};
    class Writer {
        ShapeType = {rect: 'rect', line: 'line'};
        addSlide() {
            const slide = {texts: [], pictures: [], formats:[], tables:[], addShape() {}, addText(s,opts) { this.texts.push(s); this.formats.push(opts); },
                addTable(rows,opts){this.tables.push({rows,opts});},
                addImage(p) { this.pictures.push(p); }, addNotes(s) { this.notes = s; }};
            slides.push(slide);
            return slide;
        }
        async write() { return new Blob(['deck']); }
    }
    const figures = [{figureId:'one', figureLabel:'Figure 1', standard:{overview:'综述一'}},
        {figureId:'two', figureLabel:'Figure S1'}];
    const data = 'data:image/png;base64,YQ==';
    const context = {
        document:{getElementById:()=>button, createElement:el=>el==='a'?anchor:el==='canvas'?{getContext:()=>({measureText:s=>({width:s.length*9})})}:{},
            head:{append:s=>s.onload()}, body:{append(){}}},
        chrome:{runtime:{getURL:s=>s}}, crypto: require('node:crypto').webcrypto,
        URL, Blob, setTimeout(){}, PptxGenJS:Writer,
        currentWorkspaceSnapshot:{documentHash:'hash', title:'论文 α | 出版社', displayTitle:'论文 α', figures:{figures}},
        capturePanelContext:()=>({tabId:1}), isCurrentPanelContext:()=>true,
        captureLiteratureNoteContext:()=>({id:'doc'}), isCurrentLiteratureNoteContext:()=>true,
        literatureNoteLoadedContextId:'doc', literatureNoteDocumentState:{valuesByTemplate:{custom:{a:'**编辑中的 β** (paragraphId=p-88248d27fa26b810)。\n\n- 一项\n  1. *编号*\n\n|分组|数据|\n|---|---|\n|对照|12%|'}}},
        loadLiteratureNoteDocumentState:async()=>{ noteReloads++; }, loadResearcherNoteView:async()=>{},
        literatureNoteTemplates:()=>[{id:'custom', fields:[{id:'a',label:'背景'},{id:'b',label:'结论'}]}],
        researcherNoteChoice:ts=>ts[0], projectFigureOverviewField:x=>x,
        figureWorkspaceViewState:{resolve:({modelResult})=>({overview:modelResult?[{value:modelResult.overview}]:[]})},
        figureSummaryPresentation:(_,f)=>({fullText:f.figureId==='one'?'中文图名':'补图名'}),
        figureBadgeNumber:f=>f.figureId==='one'?'1':'S1',
        SciLLM:{sanitizeExportFilename:s=>s,orderFigureWorkspaceItems:fs=>fs},
        startArticleContentExportUi:async()=>({}),finishArticleContentExportUi(){},
        renderArticleContentExportProgress(record) {
            phases.push(record.progress.detail);
            if (cancelAtCompression && record.progress.detail.includes('压缩')) record.cancelling=true;
        },
        showStatus:(m,k)=>messages.push([k,m]),
        sendTabMessage:async(_,r)=>{
            actions.push([r.figureId,r.action]);
            if (r.action==='journalClubFigurePicture') return {success:true,chunk:data,total:data.length};
            const pictures = r.figureId==='one' ? ['A','B'].map((label,i)=>({
                label,group:0,aspect:2,rect:{x:i/2,y:0,width:0.5,height:1}})) : [];
            return {success:true,pictures,warnings:r.figureId==='two'?['缺少可靠边界']:[]};
        }
    };
    for (const module of ['literature-note-sources','literature-note-format','journal-club-note-slides','journal-club-ppt'])
        vm.runInNewContext(fs.readFileSync(projectFile('core',module+'.js'),'utf8'),context);
    await clicked();
    assert.equal(noteReloads,0);
    assert.equal(download,'论文 α-Journal-Club.pptx');
    assert.deepEqual(slides.map(s=>s.texts[0]),['论文 α','背景','结论','Fig 1 中文图名','Fig S1 补图名']);
    assert.equal(slides[1].texts[1][0].text,'编辑中的 β');
    assert.equal(slides[1].texts[1][0].options.bold,true);
    assert.equal(slides[1].formats[2].bullet.characterCode,'2022');
    assert.equal(slides[1].formats[3].bullet.type,'number');
    assert.equal(slides[1].tables[0].opts.fontSize,slides[1].formats[1].fontSize);
    assert.ok(!JSON.stringify(slides[1]).includes('paragraphId'));
    assert.ok(phases.some(s=>s.includes('写入整图概览备注')));
    assert.ok(phases.some(s=>s.includes('压缩')));
    assert.deepEqual(slides[2].texts,['结论']);
    assert.equal(slides[3].notes,'综述一');
    assert.deepEqual(slides[3].pictures.map(p=>p.objectName),['Fig 1 A','Fig 1 B']);
    assert.ok(slides[3].pictures[0].x < slides[3].pictures[1].x);
    assert.equal(slides[4].pictures.length,0);
    assert.match(slides[4].texts[1],/缺少可靠边界/);
    assert.equal(messages.at(-1)[0],'warning');
    assert.deepEqual(actions.filter(([,a])=>a.endsWith('Close')).map(([id])=>id),['one','two']);
    cancelAtCompression=true;download=null;await clicked();
    assert.equal(download,null);
    assert.match(messages.at(-1)[1],/已取消/);
});
