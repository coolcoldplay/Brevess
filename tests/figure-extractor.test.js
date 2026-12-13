const { projectFile } = require('../scripts/project-paths.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');

require('../extension/core/article-structure.js');
require('../extension/core/article-extractor.js');

const {
  FIGURE_SELECTOR,
  parseFigureLabel,
  extractFigureTitle,
  extractPanelHints,
  splitFigureCaptionByPanelGroups,
  extractElementPanelHints,
  figureInventoryNeedsRefresh,
  hasOwnedFigureViewerLink,
  extractArticleFigures,
  extractArticleFiguresFromRecords
} = require('../extension/core/figure-extractor.js');

test('a cell type following an unpunctuated Figure label does not add a phantom Panel', () => {
  assert.deepEqual(extractPanelHints('Extended Data Fig. 5 T cell clones shared between tissues. a, Counts. b,c, Frequencies.'), ['A', 'B', 'C']);
  assert.deepEqual(extractPanelHints('Fig. 5 T cells. See Fig. 5t for the final comparison.'), ['T']);
});

test('Figure extraction keeps large MinerU Panel image groups intact', () => {
  const source = require('node:fs').readFileSync(
    projectFile('core', 'figure-extractor.js'),
    'utf8'
  );
  assert.match(source, /return images\.slice\(0, 40\)/);
  assert.doesNotMatch(source, /return images\.slice\(0, 8\)/);
});

test('extracts the translated Figure title before controls and Panel legend text', () => {
  const caption = [
    'Figure 1 Aging-related Nefh is predominantly expressed in Vglut2+ skin-innervating neurons',
    '图 1 与衰老相关的 Nefh 主要在 Vglut2+ 皮肤侵润神经元中表达',
    'Show full caption 显示完整图注',
    '(A) Single-cell analysis of aged skin.'
  ].join(' ');

  assert.deepEqual(extractFigureTitle(caption, 'Figure 1'), {
    title: 'Aging-related Nefh is predominantly expressed in Vglut2+ skin-innervating neurons',
    translatedTitle: '与衰老相关的 Nefh 主要在 Vglut2+ 皮肤侵润神经元中表达'
  });
});

test('falls back to the original Figure title when no translation is present', () => {
  assert.deepEqual(
    extractFigureTitle(
      'Figure 2 Nefh loss accelerates dermal aging (A) Experimental design.',
      'Figure 2'
    ),
    {
      title: 'Nefh loss accelerates dermal aging',
      translatedTitle: ''
    }
  );
});

test('publisher heading boundaries preserve scientific abbreviations, parentheses and multiple sentences', () => {
  const title = 'E. coli challenge (A) at 1.5 h. Response after recovery.';
  assert.equal(extractFigureTitle('Fig. 1: ' + title, 'Figure 1', { heading: true }).title, title);
  assert.equal(extractFigureTitle('Extended Data Fig. 2: ' + title, 'Extended Data Figure 2', { heading: true }).title, title);
});

function image(src, width = 900, height = 600) {
  return {
    currentSrc: src,
    src,
    naturalWidth: width,
    naturalHeight: height,
    width,
    height,
    getAttribute(name) {
      if (name === 'src') return src;
      if (name === 'width') return String(width);
      if (name === 'height') return String(height);
      return '';
    }
  };
}

function figure({
  caption = '', captionLabel = '', captionCandidates = [], elementText = '',
  images = [], panelNodes = [], ariaLabel = '', excluded = false
}) {
  const captionElement = caption ? {
    textContent: caption,
    querySelector(selector) {
      return captionLabel && /fig-label|figure-label/i.test(selector)
        ? { textContent: captionLabel }
        : null;
    }
  } : null;
  const allCaptionCandidates = captionCandidates.length
    ? captionCandidates : captionElement ? [captionElement] : [];
  return {
    textContent: elementText || caption,
    className: '',
    querySelector(selector) {
      return /figcaption|caption|description/i.test(selector)
        ? allCaptionCandidates[0] || null : null;
    },
    querySelectorAll(selector) {
      if (/img/i.test(selector)) return images;
      if (/panel/i.test(selector)) return panelNodes;
      if (/figcaption|caption|description/i.test(selector)) return allCaptionCandidates;
      return [];
    },
    getAttribute(name) {
      return name === 'aria-label' ? ariaLabel : '';
    },
    closest() {
      return excluded ? {} : null;
    },
    captionElement
  };
}

function documentWith(candidates) {
  return {
    querySelectorAll() {
      return candidates;
    }
  };
}

test('split publisher captions carry the exact heading independently of the full evidence caption', () => {
  const heading = { textContent: 'Fig. 1: E. coli at 1.5 h. Recovery (A).' };
  const caption = heading.textContent + ' a, Dosing. b, Quantification, n = 4 animals.';
  const candidate = figure({ caption });
  const previous = globalThis.SciLLM.collectArticleCaptionSources;
  globalThis.SciLLM.collectArticleCaptionSources = () => [{
    element: candidate, titleElement: heading, text: caption,
    parts: [heading, { textContent: 'a, Dosing. b, Quantification, n = 4 animals.' }]
  }];
  try {
    const [result] = extractArticleFiguresFromRecords(documentWith([candidate]), []);
    assert.equal(result.figureTitle, 'E. coli at 1.5 h. Recovery (A).');
    assert.equal(result.caption, caption);
    assert.equal(result.figureId, 'figure-1');
  } finally { globalThis.SciLLM.collectArticleCaptionSources = previous; }
});

test('a supplement retains its own title and first panel after a reference to a different figure', t => {
  const title = {textContent: 'Optical measurements, Related to Figure 4'};
  const legend = {textContent: '(A) Optical density.\n(B) Background correction.'};
  const caption = {
    textContent: 'Figure S4 ' + title.textContent + '\n' + legend.textContent,
    querySelectorAll: selector => selector.includes('.figure__title__text') ? [title] : []
  };
  legend.closest = selector => selector === 'figcaption' ? caption : null;
  // The article text reader may join adjacent caption blocks with no separator.
  t.mock.method(globalThis.SciLLM, 'articleCaptionSource', node => node === caption ? {
    element: caption, text: caption.textContent.replaceAll('\n', ''),
    displayText: caption.textContent.replaceAll('\n', '')
  } : null);
  const owner = figure({captionCandidates: [caption, legend]});
  const [item] = extractArticleFiguresFromRecords(documentWith([owner]), []);
  assert.equal(item.figureId, 'figure-s4');
  assert.equal(item.figureTitle, title.textContent);
  assert.equal(item.figureTitleSource, 'heading');
  assert.equal(item.captionElement, caption);
  assert.deepEqual(item.panelHints, ['A', 'B']);
  assert.deepEqual(splitFigureCaptionByPanelGroups(item.captionWithBlockBreaks).map(b => b.panels), [[], ['A'], ['B']]);
  assert.equal(figureInventoryNeedsRefresh([item]), false);
  caption.textContent = caption.textContent.replace('Optical measurements', 'Revised measurements');
  assert.equal(figureInventoryNeedsRefresh([item]), true);
});

test('builds Figure context from supplied body records without resolving images', () => {
  const candidate = figure({
    caption: 'Figure 6. (A) Overview. (B) Quantification.',
    images: [image('https://journal.example/f6.jpg')]
  });
  let fetchCalls = 0;
  let imageConstructorCalls = 0;
  const previousFetch = globalThis.fetch;
  const previousImage = globalThis.Image;
  globalThis.fetch = () => { fetchCalls += 1; throw new Error('inventory must not fetch'); };
  globalThis.Image = class ImageProbe {
    constructor() { imageConstructorCalls += 1; }
  };
  try {
    const [result] = extractArticleFiguresFromRecords(documentWith([candidate]), [
      { recordType: 'body', paragraphId: 'body-1', text: 'Figure 6 demonstrates the main effect.' },
      { recordType: 'figure-caption', paragraphId: 'caption-1', text: 'Figure 6 must not enter context.' },
      { paragraphId: 'legacy-1', text: 'Fig. 6 confirms the legacy context projection.' }
    ]);

    assert.deepEqual(result.panelHints, ['A', 'B']);
    assert.deepEqual(result.contextParagraphs.map(item => item.paragraphId), ['body-1', 'legacy-1']);
    assert.strictEqual(result.element, candidate);
    assert.strictEqual(result.captionElement, candidate.captionElement);
    assert.strictEqual(result.imageElements[0], candidate.querySelectorAll('img')[0]);
    assert.equal(fetchCalls, 0);
    assert.equal(imageConstructorCalls, 0);
  } finally {
    globalThis.fetch = previousFetch;
    globalThis.Image = previousImage;
  }
});

test('legacy Figure wrapper extracts only when its paragraph argument is absent', () => {
  const candidate = figure({ caption: 'Figure 7. Inventory fixture.' });
  const previousExtractor = globalThis.SciLLM.extractArticle;
  let extractionCalls = 0;
  globalThis.SciLLM.extractArticle = () => {
    extractionCalls += 1;
    return [{ recordType: 'body', paragraphId: 'body-7', text: 'Figure 7 is cited here.' }];
  };
  try {
    assert.equal(extractArticleFigures(documentWith([candidate]), []).length, 1);
    assert.equal(extractionCalls, 0);
    assert.deepEqual(
      extractArticleFigures(documentWith([candidate]))[0].contextParagraphs.map(item => item.paragraphId),
      ['body-7']
    );
    assert.equal(extractionCalls, 1);
  } finally {
    globalThis.SciLLM.extractArticle = previousExtractor;
  }
});

test('parses English and Chinese main Figure labels but excludes supplementary labels', () => {
  assert.deepEqual(parseFigureLabel('Figure 12. Study workflow'), {
    figureNumber: 12,
    figureCode: '12',
    figureSeries: 'main',
    isSupplemental: false,
    figureId: 'figure-12',
    figureLabel: 'Figure 12'
  });
  assert.equal(parseFigureLabel('图 3｜治疗结果').figureId, 'figure-3');
  assert.deepEqual(parseFigureLabel('Supplementary Figure 2'), {
    figureNumber: 2,
    figureCode: 'S2',
    figureSeries: 'supplemental',
    isSupplemental: true,
    figureId: 'figure-s2',
    figureLabel: 'Figure S2'
  });
  assert.equal(parseFigureLabel('Figure S9. Full gating strategy.')?.figureId, 'figure-s9');
  assert.equal(parseFigureLabel('Graphical abstract'), null);
  assert.equal(
    parseFigureLabel('Open in a separate window Figure 1. See Supplementary Figure 2 and Table 1.')?.figureId,
    'figure-1'
  );
});

test('extracts, deduplicates and numerically sorts main article Figures', () => {
  const weakFigure1 = figure({
    caption: 'Figure 1. Short.',
    images: [image('https://journal.example/f1-thumb.jpg', 120, 90)]
  });
  const richFigure1 = figure({
    caption: 'Figure 1. Experimental design and quantified treatment response.',
    images: [
      image('https://journal.example/f1.jpg'),
      image('https://journal.example/f1-panel.jpg', 700, 500)
    ]
  });
  const supplementary = figure({
    caption: 'Supplementary Figure 2. Extra analysis.',
    images: [image('https://journal.example/s2.jpg')]
  });
  const figure10 = figure({
    caption: 'Fig. 10. Final validation.',
    images: [image('https://journal.example/f10.jpg')]
  });
  const figure3 = figure({
    caption: 'Figure 3. Rescue experiment.',
    images: [image('https://journal.example/f3.jpg')]
  });

  const results = extractArticleFigures(
    documentWith([weakFigure1, figure10, supplementary, richFigure1, figure3]),
    [
      { paragraphId: 'p1', text: 'As shown in Fig. 1, treatment reduced tumor volume.' },
      { paragraphId: 'p2', text: 'Figure 3 demonstrates restoration after rescue.' }
    ]
  );

  assert.deepEqual(results.map(item => item.figureId), ['figure-10', 'figure-s2', 'figure-1', 'figure-3']);
  assert.equal(results[2].element, richFigure1);
  assert.equal(results[2].imageElements.length, 2);
  assert.deepEqual(results[2].contextParagraphs.map(item => item.paragraphId), ['p1']);
  assert.deepEqual(results[3].contextParagraphs.map(item => item.paragraphId), ['p2']);
});

test('filters icon-sized images and leaves full matching paragraphs for the prompt budget', () => {
  const candidate = figure({
    caption: 'Figure 4. Multi-panel assay.',
    images: [
      image('https://journal.example/icon.png', 24, 24),
      image('https://journal.example/full.jpg', 1200, 800)
    ]
  });
  const paragraphs = Array.from({ length: 9 }, (_, index) => ({
    paragraphId: 'p' + (index + 1),
    text: 'Figure 4 shows result ' + (index + 1) + '. ' + 'x'.repeat(1400)
  }));

  const [result] = extractArticleFigures(documentWith([candidate]), paragraphs);

  assert.equal(result.imageElements.length, 1);
  assert.equal(result.contextParagraphs.length, 9);
  assert.deepEqual(result.contextParagraphs.map(item => item.text), paragraphs.map(item => item.text));
});

test('collects individual, paired, and ranged panel hints from a Figure caption', () => {
  const candidate = figure({
    caption: 'Figure S1. (A and B) paired assays. (C–E) quantitative validation. (F) control. (G, I, and J) statistics.',
    images: [image('https://journal.example/fs1.jpg')]
  });
  const [result] = extractArticleFigures(documentWith([candidate]), []);

  assert.equal(result.figureId, 'figure-s1');
  assert.deepEqual(result.panelHints, ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'I', 'J']);
});

test('recognizes common unparenthesized caption and DOM panel labels without an LLM', () => {
  assert.deepEqual(
    extractPanelHints('Figure 2. Panels A–C show the screen. D: rescue assay. E, validation.'),
    ['A', 'B', 'C', 'D', 'E']
  );
  const panelNode = {
    textContent: 'Panel F',
    getAttribute(name) { return name === 'data-panel' ? 'F' : ''; }
  };
  const candidate = figure({
    caption: 'Figure 2. A: screen. B, quantification.',
    panelNodes: [panelNode],
    images: [image('https://journal.example/f2.jpg')]
  });
  const [result] = extractArticleFigures(documentWith([candidate]), []);
  assert.deepEqual(result.panelHints, ['A', 'B', 'F']);
});

test('recognizes lowercase Nature legend markers and ranges without an LLM', () => {
  assert.deepEqual(
    extractPanelHints('Fig. 1 | Study overview. a, cohort design. b–d, UMAP and quantification. e: validation.'),
    ['A', 'B', 'C', 'D', 'E']
  );
});

test('keeps Extended Data Figures in a collision-safe supplemental series', () => {
  assert.deepEqual(parseFigureLabel('Extended Data Figure 4. Validation cohort.'), {
    figureNumber: 4,
    figureCode: 'ED4',
    figureSeries: 'extended-data',
    isSupplemental: true,
    figureId: 'figure-ed4',
    figureLabel: 'Extended Data Figure 4'
  });

  const main = figure({
    caption: 'Figure 4. Main causal experiment.',
    images: [image('https://journal.example/f4.jpg')]
  });
  const extended = figure({
    caption: 'Extended Data Figure 4. Orthogonal validation. (A-C) Replication panels.',
    images: [image('https://journal.example/ed4.jpg')]
  });
  const results = extractArticleFigures(documentWith([main, extended]), [
    { paragraphId: 'main-ref', text: 'Figure 4 establishes the causal effect.' },
    { paragraphId: 'ed-ref', text: 'Extended Data Figure 4B confirms the result.' }
  ]);

  assert.deepEqual(results.map(item => item.figureId), ['figure-4', 'figure-ed4']);
  assert.deepEqual(results[0].contextParagraphs.map(item => item.paragraphId), ['main-ref']);
  assert.deepEqual(results[1].contextParagraphs.map(item => item.paragraphId), ['ed-ref']);
  assert.deepEqual(results[1].panelHints, ['A', 'B', 'C']);
});

test('recognizes publisher legends that use bold-style bare letters after sentence boundaries', () => {
  assert.deepEqual(
    extractPanelHints(
      'Fig. 6 | Systemic signaling. A Healthy-normalized CD69 intensity. ' +
      'B Representative histograms. C Splenic T-cell counts. ' +
      'D S1P1-positive cells. E Bone-marrow flow cytometry. F Cervical-node counts.'
    ),
    ['A', 'B', 'C', 'D', 'E', 'F']
  );
  assert.deepEqual(
    extractPanelHints('Figure 1. A total of 20 animals were analyzed. A significant effect was observed.'),
    []
  );
});

test('recognizes the compact no-space Nature caption used by the glioblastoma article', () => {
  assert.deepEqual(extractPanelHints(
    'a,Schematic overview of the 10x chromium setup. Mice were analyzed (n = 3).' +
    'b–d,Top: Harmony-corrected UMAP plots for human tumors (b), recurrent tumors (c)' +
    ' and mouse tumors (d).e,f,Heatmaps representing subset-specific genes.'
  ), ['A', 'B', 'C', 'D', 'E', 'F']);
});

test('does not turn Nature Figure glossary abbreviations into Panels', () => {
  assert.deepEqual(extractPanelHints('Figure 2. The coding chart. Key: X: unknown; V: valid; P: pending.'),[]);
  assert.deepEqual(extractPanelHints(
    'a,Schematic overview of the 10x chromium setup. Tumors were resected from seven ND ' +
    'and four recurrent tumor samples. Mouse data contained GL261 tumors microdissected ' +
    'from WT C57BL/6J (n = 3) or Ccr2-KO mice (n = 3). b-d,Top: Harmony-corrected UMAP ' +
    'plots for human ND GBM tumors (b), human recurrent GBM tumors (c) and mouse tumors ' +
    '(d). Bottom: pie charts for each individual human ND tumor (b), recurrent tumor (c) ' +
    'and mouse tumor (d). e,f,Heatmaps representing relevant subset-specific genes. ' +
    'Colors and numbers match that of the clusters shown in b-d. B, B cells; Mast, mast ' +
    'cells; Mo, monocytes; n.c., necrotic core; PI B, plasma B cells; prol. TAM, ' +
    'proliferating TAMs; T, T cells; Treg, regulatory T cells.'
  ), ['A', 'B', 'C', 'D', 'E', 'F']);
});

test('does not turn units, injection abbreviations, orientation keys, or prose after panels into Panels', () => {
  assert.deepEqual(extractPanelHints(
    'Figure S12. (A) Sequence of i.p. injection. (B-F) Images and quantification. ' +
    'Scale bars are shown in the right panels. Values are mean ± s.d. and reported ' +
    'in a.u., arbitrary units; V, ventral. P values used a Mann-Whitney U test.'
  ), ['A', 'B', 'C', 'D', 'E', 'F']);
  assert.deepEqual(extractPanelHints(
    'Figure S14. (A) Workflow with (i) staining and (ii) outflow measurement. ' +
    '(B-E) Adult results. (F) Aged workflow. (G-I) Aged results.'
  ), ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I']);
});

test('prefers Nature structured bold markers over prose-like statistical initials', () => {
  const structuredCaption = {
    querySelectorAll(selector) {
      return selector === 'b,strong'
        ? ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(text => ({ textContent: text }))
        : [];
    }
  };
  const element = {
    querySelectorAll(selector) {
      if (/bottom-caption|figure-description/.test(selector)) return [structuredCaption];
      return [];
    }
  };

  assert.deepEqual(extractElementPanelHints(
    element,
    'a, Experiment. b-h, Results. I, interaction term; M, mean; T, T cells.'
  ), ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
});

test('recognizes every Panel in the exact grouped Nature legend style from the live article', () => {
  assert.deepEqual(extractPanelHints(
    'Figure 8. CCR2 deficiency changes TAM ontogeny. ' +
    'a-c,Monocytes and macrophages were selected and reclustered. ' +
    'd-f.UMAP plots show selected genes in ND, recurrent and mouse tumors. ' +
    'g,h.Volcano plots compare Mg-TAMs and Mo-TAMs. ' +
    'i,j.Scatter plots and TAM percentages are shown.'
  ), ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']);
});

test('prefers a detailed Nature description when the first caption node is title-only', () => {
  const title = {
    textContent: 'Figure 8. CCR2 deficiency changes TAM ontogeny.',
    querySelector() { return { textContent: 'Figure 8' }; }
  };
  const description = {
    textContent: 'a-c,Selection and reclustering. d-f.Expression plots. g,h.Volcano plots. i,j.Validation.',
    querySelector() { return null; }
  };
  const candidate = figure({
    captionCandidates: [title, description],
    elementText: `${title.textContent} ${description.textContent}`,
    images: [image('https://journal.example/f8.jpg')]
  });

  const [result] = extractArticleFigures(documentWith([candidate]), []);

  assert.equal(result.figureId, 'figure-8');
  assert.deepEqual(result.panelHints, ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']);
  assert.equal(result.captionElement, candidate);
});

test('rejects an aggregate wrapper so Figure identity, image, and Panels cannot cross', () => {
  const figure1 = figure({
    caption: 'Figure 1. Study overview. a-c,Workflow and cohorts.',
    captionLabel: 'Figure 1',
    images: [image('https://journal.example/figure-1.jpg')]
  });
  const figure2 = figure({
    caption: 'Figure 2. Dendritic-cell atlas. a-m,UMAP, heatmaps, and validation.',
    captionLabel: 'Figure 2',
    images: [image('https://journal.example/figure-2.jpg')]
  });
  const children = [figure1, figure2];
  const captions = children.map(child => child.captionElement);
  const labels = captions.map(caption => caption.querySelector('.figure-label'));
  const aggregate = {
    textContent: children.map(child => child.textContent).join(' '),
    querySelector(selector) {
      if (/fig-label|figure-label/i.test(selector)) return labels[0];
      if (/figcaption|caption|description/i.test(selector)) return captions[0];
      return null;
    },
    querySelectorAll(selector) {
      if (/img/i.test(selector)) {
        return children.flatMap(child => child.querySelectorAll('img'));
      }
      if (/fig-label|figure-label/i.test(selector)) return labels;
      if (/panel/i.test(selector)) return [];
      if (/figcaption|caption|description/i.test(selector)) return captions;
      return [];
    },
    getAttribute() { return ''; },
    closest() { return null; }
  };

  const results = extractArticleFigures(documentWith([aggregate, figure1, figure2]), []);
  const extractedFigure1 = results.find(item => item.figureId === 'figure-1');
  const extractedFigure2 = results.find(item => item.figureId === 'figure-2');

  assert.equal(extractedFigure1.element, figure1);
  assert.equal(extractedFigure1.imageElements[0].src, 'https://journal.example/figure-1.jpg');
  assert.deepEqual(extractedFigure1.panelHints, ['A', 'B', 'C']);
  assert.equal(extractedFigure2.element, figure2);
  assert.equal(extractedFigure2.imageElements[0].src, 'https://journal.example/figure-2.jpg');
  assert.deepEqual(
    extractedFigure2.panelHints,
    ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M']
  );
});

test('invalidates an early Figure inventory after a dynamic caption finishes rendering', () => {
  const candidate = figure({
    caption: 'Figure 1. Loading figure…',
    images: [image('https://journal.example/f1.jpg')]
  });
  const inventory = extractArticleFigures(documentWith([candidate]), []);
  assert.equal(figureInventoryNeedsRefresh(inventory), false);
  candidate.captionElement.textContent =
    'Figure 1. scRNA-seq overview. a, setup. b–d, UMAP plots. e,f, heatmaps.';
  assert.equal(figureInventoryNeedsRefresh(inventory), true);
});

test('cached Figure freshness checks do not rescan Panel descendants', () => {
  const candidate = figure({
    caption: 'Figure 3. a-c,Screen. d-f.Validation.',
    images: [image('https://journal.example/f3.jpg')]
  });
  const inventory = extractArticleFigures(documentWith([candidate]), []);
  let descendantQueries = 0;
  candidate.querySelectorAll = () => {
    descendantQueries += 1;
    return [];
  };

  for (let index = 0; index < 100; index += 1) {
    assert.equal(figureInventoryNeedsRefresh(inventory), false);
  }

  assert.equal(descendantQueries, 0);
});

test('keeps caption-only Figures so protected or canvas images can use text evidence fallback', () => {
  const candidate = figure({
    caption: 'Figure 6. Caption-only mechanistic summary.',
    images: []
  });
  const [result] = extractArticleFigures(documentWith([candidate]), []);

  assert.equal(result.figureId, 'figure-6');
  assert.deepEqual(result.imageElements, []);
  assert.equal(result.caption, 'Figure 6. Caption-only mechanistic summary.');
});

test('JCI small thumbnails must link to their own article and figure number', () => {
  const page = 'https://www.jci.org/articles/view/165523';
  const owned = image('https://images.example/JCI165523.f1.gif', 99, 71);
  const mismatched = image('https://images.example/unrelated.gif', 99, 58);
  const pixel = image('https://images.example/small.gif', 12, 12);
  const candidate = figure({caption: 'Figure 1. Study results.', images: [owned, mismatched, pixel]});
  const targets = new Set();
  candidate.contains = el => targets.has(el);
  for (const [thumbnail, number] of [[owned, 1], [mismatched, 2], [pixel, 1]]) {
    const anchor = {getAttribute: name => name === 'href' ? page + '/figure/' + number : ''};
    targets.add(thumbnail);
    targets.add(anchor);
    thumbnail.ownerDocument = {location: {href: page}};
    thumbnail.closest = selector => selector === FIGURE_SELECTOR ? candidate : selector === 'a[href]' ? anchor : null;
  }
  const [result] = extractArticleFiguresFromRecords(documentWith([candidate]), []);
  assert.deepEqual(result.imageElements, [owned]);
  // Analysis can follow an already catalogued image's numbered viewer before
  // its thumbnail decodes. An unrelated or decorative image still fails.
  const pending = image(owned.src, 0, 0);
  pending.ownerDocument = owned.ownerDocument;
  pending.closest = owned.closest;
  targets.add(pending);
  const admitted = {...result, imageElements: [pending]};
  assert.equal(hasOwnedFigureViewerLink(pending, candidate, admitted, admitted.caption, true), true);
  assert.equal(hasOwnedFigureViewerLink(pending, candidate, result, result.caption, true), false);
  assert.equal(hasOwnedFigureViewerLink(mismatched, candidate, admitted, admitted.caption, true), false);
});

test('discovers a caption-only Extended Data Figure inside an accordion', () => {
  const captionElement = {
    textContent: 'Extended Data Figure 7',
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getAttribute() { return ''; },
    closest(selector) {
      return /details|accordion/i.test(selector) ? accordion : null;
    }
  };
  const expandedLegend = {
    textContent: 'Extended Data Figure 7. (A) Cohort design. (B-D) Replication results.',
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getAttribute() { return ''; }
  };
  const accordion = {
    textContent: `${captionElement.textContent} ${expandedLegend.textContent}`,
    querySelector(selector) {
      return /figcaption|caption|description/i.test(selector) ? expandedLegend : null;
    },
    querySelectorAll(selector) {
      if (/figcaption|caption|description/i.test(selector)) return [expandedLegend];
      return [];
    },
    getAttribute() { return ''; },
    closest() { return null; }
  };
  const documentLike = {
    querySelectorAll(selector) {
      if (selector === FIGURE_SELECTOR) return [];
      return /figcaption|caption|description|summary/i.test(selector)
        ? [captionElement] : [];
    }
  };

  const [result] = extractArticleFigures(documentLike, [{
    paragraphId: 'ed-7-ref',
    sectionTitle: 'Validation',
    text: 'Extended Data Figure 7C provides the independent replication.'
  }]);

  assert.equal(result.figureId, 'figure-ed7');
  assert.equal(result.figureSeries, 'extended-data');
  assert.equal(result.isSupplemental, true);
  assert.equal(result.element, accordion);
  assert.equal(result.caption, expandedLegend.textContent);
  assert.deepEqual(result.imageElements, []);
  assert.deepEqual(result.panelHints, ['A', 'B', 'C', 'D']);
  assert.deepEqual(result.contextParagraphs.map(item => item.paragraphId), ['ed-7-ref']);
});

test('discovers Nature title-plus-content Extended Data sections with dotted Fig labels', () => {
  const title = { textContent: 'Extended Data Fig. 1.' };
  const content = {
    textContent: 'a, Quality control data. b–d, Independent validation assays. e, Rescue result.',
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getAttribute() { return ''; }
  };
  const section = {
    textContent: `${title.textContent} ${content.textContent}`,
    querySelector(selector) {
      if (/__title|section-title|h2|h3|h4/.test(selector)) return title;
      if (/__content|section-content/.test(selector)) return content;
      return null;
    },
    querySelectorAll(selector) {
      if (/img|panel/.test(selector)) return [];
      return [];
    },
    getAttribute() { return ''; },
    closest() { return null; }
  };
  const documentLike = {
    querySelectorAll(selector) {
      if (selector === FIGURE_SELECTOR) return [];
      if (selector === '.c-article-section') return [section];
      return [];
    }
  };

  const [result] = extractArticleFigures(documentLike, [{
    paragraphId: 'ed-1-ref',
    sectionTitle: 'Results',
    text: 'Extended Data Fig. 1c confirms the result.'
  }]);

  assert.equal(result.figureId, 'figure-ed1');
  assert.equal(result.figureLabel, 'Extended Data Figure 1');
  assert.equal(result.caption, `${title.textContent} ${content.textContent}`);
  assert.equal(result.captionElement, content);
  assert.equal(figureInventoryNeedsRefresh([result]), false);
  content.textContent += ' Updated.';
  assert.equal(figureInventoryNeedsRefresh([result]), true);
  assert.deepEqual(result.panelHints, ['A', 'B', 'C', 'D', 'E']);
  assert.deepEqual(result.contextParagraphs.map(item => item.paragraphId), ['ed-1-ref']);
});

test('discovers every nested Nature supplementary item and its data-supp-info image', () => {
  const outerTitle = { textContent: 'Extended data figures and tables' };
  const nestedItem = number => {
    const title = {
      textContent: `Extended Data Fig. ${number} Supporting validation.`,
      getAttribute(name) {
        if (name === 'data-supp-info-image') {
          return `//media.springernature.com/full/s41586-026-10907-8_Fig${number + 5}_ESM.jpg`;
        }
        return '';
      }
    };
    const description = {
      textContent: 'a, Cohort design. b, Independent validation mice c, Rescue result.',
      querySelector() { return null; },
      querySelectorAll(selector) {
        return selector === 'b,strong'
          ? ['a', 'b', 'c'].map(textContent => ({ textContent })) : [];
      },
      getAttribute() { return ''; }
    };
    const item = {
      textContent: `${title.textContent} ${description.textContent}`,
      querySelector(selector) {
        if (/supplementary__title|supp-info-link|__title|section-title|h2|h3|h4/.test(selector)) {
          return title;
        }
        if (/supplementary__description|__content|section-content/.test(selector)) {
          return description;
        }
        return null;
      },
      querySelectorAll(selector) {
        if (/data-supp-info-image/.test(selector)) return [title];
        if (/supplementary__description/.test(selector)) return [description];
        return [];
      },
      getAttribute() { return ''; },
      closest() { return null; }
    };
    return item;
  };
  const items = [nestedItem(1), nestedItem(2)];
  const outerSection = {
    querySelector(selector) {
      return /__title|section-title|h2|h3|h4/.test(selector) ? outerTitle : null;
    },
    querySelectorAll(selector) {
      return /supplementary__item/.test(selector) ? items : [];
    }
  };
  const documentLike = {
    querySelectorAll(selector) {
      if (selector === FIGURE_SELECTOR) return [];
      if (selector === '.c-article-section') return [outerSection];
      return [];
    }
  };

  const results = extractArticleFigures(documentLike, []);

  assert.deepEqual(results.map(item => item.figureId), ['figure-ed1', 'figure-ed2']);
  assert.deepEqual(results[0].panelHints, ['A', 'B', 'C']);
  assert.equal(results[0].imageElements.length, 1);
  assert.match(
    results[0].imageElements[0].getAttribute('data-supp-info-image'),
    /_Fig6_ESM\.jpg$/
  );
});

test('keeps lazy-loaded publisher images from data-src attributes', () => {
  const lazyImage = {
    currentSrc: '',
    src: '',
    naturalWidth: 1100,
    naturalHeight: 700,
    width: 1100,
    height: 700,
    getAttribute(name) {
      return name === 'data-src'
        ? 'https://journal.example/cms/asset/figure-5.jpg'
        : '';
    }
  };
  const candidate = figure({
    caption: 'Figure 5. Publisher lazy image.',
    images: [lazyImage]
  });

  const [result] = extractArticleFigures(documentWith([candidate]), []);

  assert.equal(result.figureId, 'figure-5');
  assert.equal(result.imageElements[0], lazyImage);
});

test('a lazy figure resolves past its placeholder without admitting a tracking pixel', () => {
  const lazy = image('https://journal.example/placeholder.gif', 1, 1);
  const pixel = image('https://journal.example/pixel.gif', 12, 12);
  const attr = lazy.getAttribute.bind(lazy);
  lazy.getAttribute = name => {
    if (name === 'data-src') return '/assets/figure-5.png';
    if (name === 'width' || name === 'height') return null;
    return attr(name);
  };
  lazy.ownerDocument = { baseURI: 'https://journal.example/papers/study' };
  const candidate = figure({ caption: 'Figure 5. Results.', images: [lazy, pixel] });
  const [result] = extractArticleFigures(documentWith([candidate]), []);
  assert.deepEqual(result.imageElements, [lazy]);
});

test('links plural and compound Figure citations to every referenced Figure', () => {
  const figure2 = figure({
    caption: 'Figure 2. First experiment.',
    images: [image('https://journal.example/f2.jpg')]
  });
  const figure3 = figure({
    caption: 'Figure 3. Follow-up experiment.',
    images: [image('https://journal.example/f3.jpg')]
  });
  const paragraph = {
    paragraphId: 'p-results',
    text: 'Figs. 2A, B, and 3 show the sequential validation experiments.'
  };

  const results = extractArticleFigures(
    documentWith([figure2, figure3]),
    [paragraph]
  );

  assert.deepEqual(
    results.map(item => item.contextParagraphs.map(context => context.paragraphId)),
    [['p-results'], ['p-results']]
  );
});

test('registers the Europe PMC full-text Figure container', () => {
  assert.match(FIGURE_SELECTOR, /\.fig-inline-img-set/);
});

test('does not attach Figure S5 citations to main Figure 5', () => {
  const figure5 = figure({
    caption: 'Figure 5. Main-text experiment.',
    images: [image('https://journal.example/f5.jpg')]
  });
  const figureS5 = figure({
    caption: 'Figure S5. Supporting validation.',
    images: [image('https://journal.example/fs5.jpg')]
  });
  const results = extractArticleFigures(documentWith([figure5, figureS5]), [
    { paragraphId: 'main', text: 'Figure 5 shows the causal intervention.' },
    { paragraphId: 'supplement', text: 'Supplementary Figure 5F shows the supporting control.' }
  ]);

  assert.deepEqual(results[0].contextParagraphs.map(item => item.paragraphId), ['main']);
  assert.deepEqual(results[1].contextParagraphs.map(item => item.paragraphId), ['supplement']);
});

test('uses a publisher Figure label element when accessibility text is concatenated', () => {
  const candidate = figure({
    caption: 'Open in a separate windowFigure 6 Main result. See Supplementary Table 2.',
    captionLabel: 'Figure 6',
    images: [image('https://europepmc.org/api/fulltextRepo?fileName=figure6.jpg')]
  });

  const [result] = extractArticleFigures(documentWith([candidate]), []);

  assert.equal(result.figureId, 'figure-6');
  assert.match(result.caption, /Open in a separate windowFigure 6/);
});

test('detects ScienceDirect plural captions beside concatenated download controls', () => {
  const captionElement = {
    textContent: 'Figure 1. Overview of lactate metabolism and L-lactylation.',
    querySelector() { return null; },
    getAttribute() { return ''; }
  };
  const figureImage = image(
    'https://ars.els-cdn.com/content/image/1-s2.0-S2352304225004246-gr1.jpg',
    713,
    480
  );
  const candidate = {
    textContent:
      'Download: Download high-res imageDownload: Download full-size imageFigure 1. ' +
      'Overview of lactate metabolism and L-lactylation.',
    querySelector(selector) {
      return selector.split(',').some(part => part.trim() === '.captions')
        ? captionElement : null;
    },
    querySelectorAll(selector) {
      if (/img/i.test(selector)) return [figureImage];
      if (selector.split(',').some(part => part.trim() === '.captions')) {
        return [captionElement];
      }
      return [];
    },
    getAttribute() { return ''; },
    closest() { return null; }
  };

  const [result] = extractArticleFigures(documentWith([candidate]), []);

  assert.equal(result.figureId, 'figure-1');
  assert.equal(result.captionElement, captionElement);
  assert.match(result.caption, /^Figure 1\./);
  assert.equal(result.imageElements[0], figureImage);
});

test('repairs a lost DOM text boundary before a Figure label', () => {
  assert.equal(
    parseFigureLabel('Download full-size imageFigure 3. Therapeutic opportunities.')?.figureId,
    'figure-3'
  );
});

test('ignores Cell Figure360 branding and keeps Figures 1–3 in the inventory', () => {
  assert.equal(
    parseFigureLabel(
      'For a Figure360 author presentation of Figure 1, see https://doi.org/example'
    )?.figureId,
    'figure-1'
  );

  const candidates = [1, 2, 3].map(number => {
    const mainCaption = {
      textContent: `Figure ${number}. Main experimental result.`,
      querySelector() { return null; }
    };
    const figure360Caption = {
      textContent:
        `For a Figure360 author presentation of Figure ${number}, ` +
        'see https://doi.org/example',
      querySelector() { return null; }
    };
    return figure({
      captionCandidates: [mainCaption, figure360Caption],
      elementText: `${mainCaption.textContent} ${figure360Caption.textContent}`,
      images: [image(`https://journal.example/figure-${number}.jpg`)]
    });
  });

  assert.deepEqual(
    extractArticleFigures(documentWith(candidates), []).map(item => item.figureId),
    ['figure-1', 'figure-2', 'figure-3']
  );
});

test('splits Nature-style captions while preserving merged Panel groups', () => {
  assert.deepEqual(
    splitFigureCaptionByPanelGroups(
      'Figure 2. Tumour response. a–c, Imaging and quantification. ' +
      'd, Rescue assay. e,f, Orthogonal validation.'
    ),
    [
      {
        kind: 'overview',
        panels: [],
        text: 'Figure 2. Tumour response.'
      },
      {
        kind: 'panels',
        panels: ['A', 'B', 'C'],
        text: 'a–c, Imaging and quantification.'
      },
      {
        kind: 'panels',
        panels: ['D'],
        text: 'd, Rescue assay.'
      },
      {
        kind: 'panels',
        panels: ['E', 'F'],
        text: 'e,f, Orthogonal validation.'
      }
    ]
  );
});

test('keeps parenthesized combined Panels in one caption block', () => {
  const blocks = splitFigureCaptionByPanelGroups(
    'Figure 4. Study design. (A and B) Discovery cohorts. ' +
    '(C–E) Validation cohorts.'
  );
  assert.deepEqual(blocks[1].panels, ['A', 'B']);
  assert.match(blocks[1].text, /^\(A and B\)/);
  assert.deepEqual(blocks[2].panels, ['C', 'D', 'E']);
  assert.equal(blocks.length, 3);
});

test('keeps an inseparable caption as one honest whole-Figure block', () => {
  assert.deepEqual(
    splitFigureCaptionByPanelGroups(
      'Figure 6. Integrated model without explicit Panel legend markers.'
    ),
    [{
      kind: 'overview',
      panels: [],
      text: 'Figure 6. Integrated model without explicit Panel legend markers.'
    }]
  );
});

test('PMC keeps the main plate, legend, and panel labels separate from nested figure supplements', () => {
  const mainImage = image('https://cdn.example/fig1.jpg');
  const childImage = image('https://cdn.example/fig1s1.jpg');
  const child = figure({caption:'Figure 1—figure supplement 1. (Z) Supplement.', images:[childImage]});
  const parent = figure({caption:'(A) Main panel.', images:[mainImage,childImage]});
  const legend = {textContent:'(A) Main panel.', querySelector:() => null, querySelectorAll:() => []};
  const heading = {textContent:'Figure 1. Main plate.'};
  parent.tagName = child.tagName = 'FIGURE';
  parent.matches = selector => selector === 'figure.fig[id]';
  parent.querySelector = selector => ({'figure.fig':child, ':scope > h4.obj_head':heading, ':scope > figcaption':legend})[selector] || null;
  mainImage.closest = selector => selector === 'figure' ? parent : null;
  childImage.closest = selector => selector === 'figure' ? child : null;
  const doc = {location:{hostname:'pmc.ncbi.nlm.nih.gov'},querySelectorAll: selector => selector === FIGURE_SELECTOR ? [parent,child] : []};
  const result = extractArticleFiguresFromRecords(doc, []);
  assert.deepEqual(result.map(f => f.figureId), ['figure-1','figure-1-s1']);
  assert.equal(result[0].caption, heading.textContent+' '+legend.textContent);
  assert.deepEqual(result.map(f => f.imageElements), [[mainImage],[childImage]]);
  assert.deepEqual(result[0].panelHints,['A']);
  let scans = 0;
  parent.querySelectorAll = () => { scans++; return []; };
  for (let check = 0; check < 20; check++) assert.equal(figureInventoryNeedsRefresh(result), false);
  assert.equal(scans, 0);
  heading.textContent = 'Figure 1. Revised heading.';
  assert.equal(figureInventoryNeedsRefresh(result), true);
  heading.textContent = 'Figure 1. Main plate.';
  legend.textContent = '(A) Revised legend.';
  assert.equal(figureInventoryNeedsRefresh(result), true);
});

test('numbered typeset artwork wins over an equally labelled caption and excludes nested or caption media', () => {
  const owner = figure({caption:'Figure 7. Model comparison.'});
  owner.tagName = 'FIGURE';
  const media = (tagName, container, inCaption = false) => ({
    tagName, closest: selector => selector === 'figure' ? container :
      selector === 'figcaption' && inCaption ? owner.captionElement : null
  });
  const table = media('TABLE', owner), object = media('OBJECT', owner);
  const captionTable = media('TABLE', owner, true), nestedObject = media('OBJECT', {});
  const queryAll = owner.querySelectorAll.bind(owner);
  owner.querySelectorAll = selector => selector.startsWith('object[') ?
    [table, captionTable, object, nestedObject] : queryAll(selector);
  const sameCaption = figure({caption:owner.captionElement.textContent});
  const [found] = extractArticleFiguresFromRecords(documentWith([sameCaption, owner]), []);
  assert.equal(found.element, owner);
  assert.deepEqual(found.mediaElements, [table, object]);
  assert.deepEqual(found.imageElements, []);
});

test('a TIFF supplement inventory rechecks each document once and detects a replaced attachment', () => {
  const doc = {}, version = globalThis.SciLLM.FIGURE_PANEL_DIRECTORY_VERSION;
  const figures = [1,2,3].map(n => ({figureId:'figure-s'+n, element:{ownerDocument:doc},
    caption:'Caption '+n, panelDirectoryVersion:version, nativeTiffSource:{sourceUrl:'asset-'+n}}));
  const live = figures.map(f => ({element:f.element, figureId:f.figureId,
    caption:f.caption, sourceUrl:f.nativeTiffSource.sourceUrl}));
  const previous = globalThis.SciLLM.discoverNativeTiffFigures;
  let scans = 0;
  globalThis.SciLLM.discoverNativeTiffFigures = documentRef => {
    assert.equal(documentRef, doc);
    scans++;
    return live;
  };
  try {
    assert.equal(figureInventoryNeedsRefresh(figures), false);
    assert.equal(scans, 1);
    live[2].sourceUrl = 'new-attachment';
    assert.equal(figureInventoryNeedsRefresh(figures), true);
    assert.equal(scans, 2);
  } finally {
    globalThis.SciLLM.discoverNativeTiffFigures = previous;
  }
});
