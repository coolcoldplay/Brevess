// Runs in the extension sidebar. The local PowerPoint writer is loaded only
// for an explicit export, and every cropped panel remains an editable picture.
(() => {
  const teal = '0C706A',
    ink = '182F44';
  let writer;
  function loadWriter() {
    if (!writer)
      writer = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = chrome.runtime.getURL('vendor/pptxgenjs/pptxgen.bundle.js');
        script.onload = () =>
          typeof PptxGenJS === 'function' ? resolve(PptxGenJS) : reject(Error('PowerPoint 导出组件未就绪'));
        script.onerror = () => reject(Error('无法读取 PowerPoint 导出组件'));
        document.head.append(script);
      }).catch((error) => {
        writer = null;
        throw error;
      });
    return writer;
  }
  let metrics;
  function text(slide, value, options) {
    if (!value) return;
    // Off-line readers do not all implement PowerPoint's shrink-to-fit flag.
    // Preflight editable title, citation and caption boxes in the export font.
    metrics ||= document.createElement('canvas').getContext('2d');
    const { w, h, bold } = options;
    let { fontSize } = options;
    metrics.font = (bold ? 'bold ' : '') + fontSize + 'px Arial';
    const width = metrics.measureText(value).width;
    const min = Math.min(11, fontSize);
    while (fontSize > min) {
      const rows = Math.max(1, Math.ceil((width * fontSize) / options.fontSize / (w * 72 * 0.91)));
      if (rows * fontSize * 1.3 <= h * 72) break;
      fontSize -= 0.5;
    }
    slide.addText(String(value), {
      margin: 0,
      fontFace: 'Arial',
      color: ink,
      breakLine: false,
      valign: 'mid',
      fit: 'shrink',
      ...options,
      fontSize
    });
  }
  const clean = (value) => (typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '');
  const unique = (values) => [...new Set(values.map(clean).filter(Boolean))];

  function publication(snapshot, title) {
    const meta = snapshot.noteMetadata || {};
    const authors = (Array.isArray(meta.authors) ? meta.authors : [meta.authors]).map(clean).filter(Boolean);
    const year = String(meta.year || '').match(/^\d{4}$/)?.[0] || '';
    const journal = clean(meta.journal || meta.conference);
    const doi = clean(meta.doi || snapshot.localWorkspace?.doi).replace(/^https?:\/\/doi\.org\//i, '');
    const id = /^10\.\d{4,9}\/\S+$/iu.test(doi) ? doi : '';
    const citation = [authors.length > 3 ? authors[0] + ' et al.' : authors.join(', '), journal, year]
      .filter(Boolean)
      .join('   ·   ');
    return { title, authors, journal, year, doi: id, citation };
  }

  // Stage note fields by their scientific role, preserving custom headings and the
  // reader's order within each stage. The figure sequence goes between 3 and 4.
  function stage(field) {
    const name = field.id + ' ' + field.label;
    if (/open_questions|future_directions|transferable_ideas|讨论|待验证|展望|借鉴|discussion/i.test(name)) return 7;
    if (/limitation|bias_risk|evidence_gaps|controversies|局限|偏倚|边界|相反证据/i.test(name)) return 6;
    if (/conclusion|innovation|author_view|generalizability|clinical_lesson|结论|总结|创新|启示/i.test(name)) return 5;
    if (
      /main_findings|effect_size|pooled_effect|outcome|validation|safety|heterogeneity|result|发现|结果|效应/i.test(
        name
      )
    )
      return 4;
    if (/question|method_goal|问题|研究目的|假说|假设|objective/i.test(name)) return 1;
    if (
      /method|design|population|comparison|intervention|workflow|controls|picos|eligibility|endpoints?|实验|方法|设计|策略/i.test(
        name
      )
    )
      return 2;
    if (/background|背景|前言|引言/i.test(name)) return 0;
    if (/references|bibliography|参考文献/i.test(name)) return 8;
    return 3;
  }

  const segmenter = new Intl.Segmenter('zh', { granularity: 'sentence' });
  function sentences(value) {
    const input = clean(value);
    if (!input) return [];
    // Intl can split "Fig. 1" and "Fig. S1" just before the identifier.
    const result = [];
    for (const { segment } of segmenter.segment(input)) {
      if (/\bfigs?\.\s*$/iu.test(result.at(-1)) && /^\s*[a-z]?\d/iu.test(segment)) {
        result[result.length - 1] += segment;
      } else result.push(segment);
    }
    return result.map(clean).filter(Boolean);
  }

  function planStory(snapshot, fields, figures, measure) {
    const sections = Array.from({ length: 9 }, () => []);
    for (const field of fields) {
      if (clean(field.value)) sections[stage(field)].push({ ...field, source: '文献笔记' });
    }
    const meta = (snapshot.figures?.draft || snapshot.figureWorkspaceDraft)?.meta || {};
    const texts = (items) =>
      unique(
        (Array.isArray(items) ? items : [items]).map((item) =>
          typeof item === 'object' && item ? (item.value ?? item.text) : item
        )
      );
    function supplement(index, label, values, source) {
      if (sections[index].length) return;
      const excerpts = unique(values);
      if (excerpts.length) sections[index].push({ label, excerpts, source });
    }
    supplement(0, '研究背景', texts(meta.backgroundItems || meta.researchBackground), '图解笔记');
    supplement(1, '科学问题', texts(meta.scientificQuestions || meta.scientificQuestion), '图解笔记');
    supplement(5, '研究创新点', texts(meta.innovationPoints), '图解笔记');
    supplement(6, '研究局限性', texts(meta.limitationPoints), '图解笔记');

    // Use bounded verbatim excerpts only where the corresponding note is absent.
    // Do not turn a partial abstract, caption or a discussion into a conclusion.
    const paragraphs = snapshot.paragraphs || [];
    const abstract = paragraphs.find((p) => p.sectionKind === 'abstract')?.text || snapshot.noteMetadata?.abstract;
    // Structured abstracts often carry their section labels inside one paragraph.
    // Use only explicitly labelled material, keeping estimates and conclusions separate.
    const abstractParts = [];
    for (const raw of unique([abstract, snapshot.noteMetadata?.abstract])) {
      const labels = [...raw.matchAll(/(?:^|\s|(?<=[。！？]))(background|objectives?|aims?|purpose|methods?|results?|findings|limitations?|conclusions?|背景|目的|方法|结果|局限性|结论)\s*[:：]\s*/giu)];
      if (labels.length < 2 || labels[0].index !== 0) continue;
      labels.forEach((match, i) => abstractParts.push({
        sectionTitle: match[1],
        text: raw.slice(match.index + match[0].length, labels[i + 1]?.index).trim()
      }));
      break;
    }
    function extract(index, label, match, count = 2) {
      if (sections[index].length) return;
      const rows = [];
      const explicit = paragraphs.filter((p) => match.test(clean(p.sectionKind)) || match.test(clean(p.sectionTitle)));
      for (const p of explicit.length ? explicit : abstractParts) {
        if (!match.test(clean(p.sectionKind)) && !match.test(clean(p.sectionTitle))) continue;
        for (const s of sentences(p.text)) {
          if (s.length > 360 || s.length < 8 || !/[。！？.!?]["'”’）)\]]?$/u.test(s)) continue;
          if (!rows.includes(s)) rows.push(s);
          if (rows.length >= count) break;
        }
        if (rows.length >= count) break;
      }
      supplement(index, label, rows, explicit.length ? '论文原文节选' : '论文摘要');
    }
    extract(0, '研究背景', /^(introduction|background|引言|研究背景|背景)$/iu);
    if (!sections[0].length && !abstractParts.length) {
      supplement(
        0,
        '摘要选读',
        sentences(abstract)
          .filter((s) => s.length <= 360 && /[。！？.!?]$/u.test(s))
          .slice(0, 2),
        '论文摘要'
      );
    }
    extract(1, '研究目的', /^(objectives?|aims?|purpose|目的|研究目的|科学问题)$/iu);
    supplement(
      1,
      '图中检验的问题',
      figures
        .map((f) => f.question)
        .filter(Boolean)
        .slice(0, 4),
      '图解笔记'
    );
    if (!sections[1].length) {
      const aims = [
        abstract,
        ...paragraphs
          .filter((p) => p.sectionKind === 'introduction')
          .map((p) => p.text)
          .slice(-2)
      ]
        .flatMap(sentences)
        .filter(
          (s) =>
            s.length <= 340 &&
            /^(?:(?:here,? )?we (?:aim(?:ed)? to|ask(?:ed)? whether|investigat(?:e|ed) whether|test(?:ed)? whether)|本研究旨在|我们探究|目的[：:])/iu.test(
              s
            ) &&
            /[。！？.!?]$/u.test(s)
        );
      supplement(1, '研究目的', aims.slice(0, 2), '论文原文节选');
    }
    extract(2, '研究方法', /^(methods?|materials and methods|study design|研究方法|方法|材料与方法|实验设计)$/iu);
    if (!sections[2].length) {
      const methods = figures.flatMap((f) =>
        f.blocks
          .map((b) => clean(b.method))
          .filter(Boolean)
          .map((method) => f.name + '   ' + method)
      );
      supplement(2, '实验设计', methods.slice(0, 3), '图解笔记');
    }
    if (!figures.some((f) => f.conclusion)) extract(4, '主要结果', /^(results?|findings|结果|研究结果)$/iu);
    extract(5, '研究结论', /^(conclusions?|结论|研究结论)$/iu);
    if (!sections[4].length) {
      supplement(
        5,
        '主要发现',
        figures
          .filter((f) => f.conclusion)
          .slice(0, 3)
          .map((f) => f.name + '   ' + f.conclusion),
        '图解笔记'
      );
    }
    extract(6, '研究局限性', /^(limitations?|study limitations|研究局限性?|局限性)$/iu);
    supplement(
      6,
      '证据边界',
      figures
        .filter((f) => f.boundary)
        .slice(0, 3)
        .map((f) => f.name + '   ' + f.boundary),
      '图解笔记'
    );
    supplement(
      7,
      '待验证问题',
      figures
        .map((f) => f.remaining)
        .filter(Boolean)
        .slice(0, 3),
      '图解笔记'
    );
    if (!figures.length && !sections.some((group) => group.length)) {
      throw Error('尚未取得可汇报的正文、图表或笔记，请先打开论文全文。');
    }
    const prompts = [
      figures.length
        ? figures[0].name + ' 中哪一组比较最能支持作者的解释？还有哪些可能的解释？'
        : '哪一项证据最能支持论文的主要结论？还有哪些可能的解释？',
      '如果换一个样本或研究场景，哪些结论仍然成立？',
      '还需要什么证据，才能区分这些解释？'
    ];
    supplement(7, '组会讨论', prompts, '讨论提纲');
    const ordered = sections.flatMap((group, section) => group.map((field) => ({ ...field, section })));
    const plan = SciLLM.planJournalClubNotes(ordered, measure);
    return {
      before: plan.pages.filter((page) => page.section < 4),
      after: plan.pages.filter((page) => page.section >= 4),
      size: plan.size
    };
  }

  function start(Writer, paper) {
    const deck = new Writer();
    deck.layout = 'LAYOUT_WIDE';
    deck.author = 'BREVESS';
    deck.title = paper.title;
    deck.subject = 'Journal Club';
    deck.lang = 'zh-CN';
    deck.theme = { headFontFace: 'Arial', bodyFontFace: 'Arial', lang: 'zh-CN' };
    const cover = deck.addSlide();
    cover.background = { color: '102D40' };
    text(cover, paper.title, { x: 0.78, y: 1.32, w: 11.75, h: 3.42, fontSize: 41, bold: true, color: 'FFFFFF' });
    text(cover, 'Journal Club', { x: 0.8, y: 0.6, w: 10, h: 0.45, fontSize: 19, bold: true, color: '80D7C8' });
    if (paper.citation)
      text(cover, paper.citation, { x: 0.8, y: 5.16, w: 11.78, h: 0.8, fontSize: 21, color: 'E0EDF2' });
    if (paper.doi)
      text(cover, 'DOI  ' + paper.doi, { x: 0.8, y: 6.14, w: 11.78, h: 0.4, fontSize: 14, color: 'B5CDD9' });
    cover.addNotes(
      [paper.title, paper.authors.join(', '), paper.journal, paper.year, paper.doi].filter(Boolean).join('\n')
    );
    let count = 1;
    function page(title, source) {
      const slide = deck.addSlide();
      slide.background = { color: 'FFFFFF' };
      text(slide, title, { x: 0.63, y: 0.12, w: 12.06, h: 1.04, fontSize: 30, bold: true });
      slide.addShape(deck.ShapeType.line, { x: 0.65, y: 1.21, w: 12.03, h: 0, line: { color: 'B6D6D1', width: 1 } });
      text(slide, source, { x: 0.65, y: 6.96, w: 3.05, h: 0.3, fontSize: 12, bold: true, color: teal });
      text(slide, [paper.citation, paper.doi].filter(Boolean).join('   ·   ') || 'Journal Club', {
        x: 3.78,
        y: 6.96,
        w: 8.1,
        h: 0.3,
        fontSize: 11,
        align: 'right',
        color: '466174'
      });
      text(slide, String(++count), { x: 12.02, y: 6.96, w: 0.66, h: 0.3, fontSize: 12, bold: true, align: 'right' });
      return slide;
    }
    function reference() {
      if (!paper.authors.length && !paper.doi && !paper.journal) return;
      const slide = page('原始文献', 'Journal Club');
      text(slide, paper.title, { x: 0.65, y: 1.72, w: 11.85, h: 1.85, fontSize: 27, bold: true });
      const brief = paper.authors.length > 10 ? [...paper.authors.slice(0, 10), 'et al.'] : paper.authors;
      if (brief.length) text(slide, brief.join(', '), { x: 0.65, y: 3.76, w: 12, h: 1.13, fontSize: 19 });
      text(slide, [paper.journal, paper.year].filter(Boolean).join('   ·   '), {
        x: 0.65,
        y: 5.06,
        w: 12,
        h: 0.5,
        fontSize: 20,
        bold: true
      });
      if (paper.doi) {
        const url = 'https://doi.org/' + paper.doi;
        text(slide, url, { x: 0.65, y: 5.9, w: 12, h: 0.48, fontSize: 17, color: teal, hyperlink: { url } });
      }
      slide.addNotes(
        [paper.title, paper.authors.join(', '), paper.journal, paper.year, paper.doi].filter(Boolean).join('\n')
      );
    }
    return {
      deck,
      page,
      reference,
      get count() {
        return count;
      }
    };
  }
  function fieldText(field) {
    const values = Array.isArray(field.value) ? field.value : [field.value];
    return values.filter((v) => typeof v === 'string' && v.trim()).join('\n');
  }

  // Keep the reader's original figure binding and verify the sentence itself.
  // A paragraph can cite both the main figure and a different supplement.
  function citedSentences(figure, ref, byId) {
    if (!ref || !Array.isArray(figure.contextParagraphIds)) return [];
    const matches = [];
    for (const id of figure.contextParagraphIds) {
      const p = byId.get(id);
      if (!p || /^(references?|bibliography|caption|参考文献)$/iu.test(p.sectionKind)) continue;
      for (const line of sentences(p.text)) {
        if (line.length < 12 || line.length > 420 || !/[。！？.!?]["'”’）)\]]?$/u.test(line)) continue;
        if (!SciLLM.paragraphReferencesFigure(line, ref) || matches.includes(line)) continue;
        matches.push(line);
        if (matches.length === 2) return matches;
      }
    }
    return matches;
  }

  function figureInfo(figure, snapshot, byId) {
    const standard = figure.activeDepth === 'standard';
    const result = standard ? figure.standard || figure.deep : figure.deep || figure.standard;
    const view = figureWorkspaceViewState.resolve({
      figure,
      modelResult: result,
      draft: snapshot.figures?.draft || snapshot.figureWorkspaceDraft
    });
    const title = figureSummaryPresentation(result, figure, view);
    const ref = SciLLM.parseFigureLabel?.(figure.figureLabel);
    const name = ref?.supplementNumber || ref?.figureSeries === 'extended-data'
      ? ref.figureLabel
      : 'Fig ' + (ref?.figureCode || figureBadgeNumber(figure) || figure.figureLabel?.replace(/^fig(?:ure)?\.?\s*/i, '') || figure.figureId);
    const rows = (view.overview || []).map(projectFigureOverviewField);
    const get = (key) => fieldText(rows.find((f) => f.key === key) || {});
    const overview = rows
      .map((f) => (fieldText(f) ? [f.label, fieldText(f)].filter(Boolean).join('\n') : ''))
      .filter(Boolean)
      .join('\n\n');
    return {
      id: figure.figureId,
      name,
      title: clean(title.fullText),
      overview,
      caption: String(figure.caption || ''),
      citations: citedSentences(figure, ref, byId),
      question: get('figureQuestion'),
      conclusion: get('coreConclusion'),
      boundary: get('claimBoundary'),
      remaining: get('remainingQuestion'),
      assembly: get('authorAssembly'),
      panels: view.panels || [],
      blocks: view.evidenceBlocks || [],
      captionBlocks: figure.captionBlocks || []
    };
  }

  // A split must be supported by an explicit, disjoint assignment covering the
  // actual retrieved panels. Guessing a split by position can orphan controls.
  function figureParts(f, pictures) {
    const all = pictures.map((p, index) => ({ ...p, index }));
    if (all.length && all.every((p) => p.label)) {
      const byLabel = new Map(all.map((p) => [p.label.toUpperCase(), p]));
      const evidence = f.blocks.filter((b) => b.kind === 'evidence' && b.panelIds?.length);
      const captions = f.captionBlocks.filter((b) => b.kind === 'panels' && b.panels?.length);
      for (const blocks of [evidence, captions]) {
        if (!blocks.length || (blocks === captions && all.length <= 4)) continue;
        const parts = blocks.map((block) => ({
          block,
          pictures: (block.panelIds || block.panels).map((id) => byLabel.get(String(id).toUpperCase()))
        }));
        const selected = parts.flatMap((part) => part.pictures);
        if (selected.every(Boolean) && selected.length === all.length && new Set(selected).size === all.length)
          return parts;
      }
    }
    return [{ pictures: all, block: {} }];
  }

  // Preserve relative positions in each original source. Remove unused outer
  // whitespace on a split page without recropping any verified panel pixels.
  function layout(pictures, maxWidth) {
    const groups = [...new Set(pictures.map((p) => p.group))];
    const frames = groups.map((group) => {
      const members = pictures.filter((p) => p.group === group);
      const x = Math.min(...members.map((p) => p.rect.x));
      const y = Math.min(...members.map((p) => p.rect.y));
      const w = Math.max(...members.map((p) => p.rect.x + p.rect.width)) - x;
      const h = Math.max(...members.map((p) => p.rect.y + p.rect.height)) - y;
      return { x, y, w, h, aspect: ((members[0].aspect || 1) * w) / h };
    });
    const gap = 0.14;
    let best;
    for (let cols = 1; cols <= groups.length; cols++) {
      const rows = Math.ceil(groups.length / cols);
      const cw = (maxWidth - gap * (cols - 1)) / cols,
        ch = (5.16 - gap * (rows - 1)) / rows;
      if (cw <= 0 || ch <= 0) continue;
      const score = frames.reduce((area, f) => area + Math.min(cw / f.aspect, ch) ** 2 * f.aspect, 0);
      if (!best || score > best.score) best = { cols, cw, ch, score };
    }
    return pictures.map((p) => {
      const i = groups.indexOf(p.group),
        frame = frames[i],
        { cols, cw, ch } = best;
      const h = Math.min(ch, cw / frame.aspect),
        w = h * frame.aspect;
      return {
        x: 0.65 + (i % cols) * (cw + gap) + (cw - w) / 2 + ((p.rect.x - frame.x) * w) / frame.w,
        y: 1.4 + Math.floor(i / cols) * (ch + gap) + (ch - h) / 2 + ((p.rect.y - frame.y) * h) / frame.h,
        w: (p.rect.width * w) / frame.w,
        h: (p.rect.height * h) / frame.h
      };
    });
  }

  function fitPicture(box, { width, height }) {
    if (!(width > 0 && height > 0)) return box;
    const scale = Math.min(box.w / width, box.h / height);
    const w = width * scale,
      h = height * scale;
    return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
  }

  function figurePage(presentation, f, part, measure) {
    const { pictures, block } = part;
    const labels = pictures.map((p) => p.label).filter(Boolean);
    const panels = f.panels.filter((p) => labels.includes(p.panelId));
    const label = f.name + (labels.length && labels.length <= 4 ? ' ' + labels.join(', ') : '');
    const blockTitle = clean(block.displayName?.value) || clean(block.title);
    const heading = blockTitle || clean(block.groupGoal) || f.title;
    const fits = (s, pt, width, lines) => {
      measure.font = 'bold ' + pt + 'px Arial';
      return measure.measureText(s).width <= width * 72 * lines * 0.88;
    };
    const showHeading = heading && fits(label + '   ' + heading, 25, 12, 2);
    const title = showHeading ? label + '   ' + heading : label;
    const highlights = [
      ['图解要点', showHeading ? '' : heading],
      ['图解观察', block.observation],
      ['图解结论', block.conclusion || block.groupConclusion || block.established],
      ['图注节选', block.text],
      ...panels.map((p) => ['Panel ' + p.panelId + ' 观察', p.directObservation]),
      ['图解结论', f.conclusion],
      ['图解要点', f.assembly],
      ['证据边界', f.boundary],
      ['研究问题', f.question],
      // On a split page the cited panel may belong to a different evidence block.
      ...(!block.kind ? f.citations.map((line) => ['正文节选', line]) : []),
      ['图注节选', f.caption.replace(/^\s*(?:fig(?:ure)?\.?|图)\s*S?\d+[.:|：\s]*/iu, '')]
    ];
    const highlightsSeen = new Set([showHeading ? heading : '']);
    const visible = [];
    for (const [label, value] of highlights) {
      const candidate = clean(value);
      if (!candidate || highlightsSeen.has(candidate)) continue;
      const phrase = [candidate, ...sentences(candidate)].find(
        (s) => !highlightsSeen.has(s) && fits(s, 17, 3.8, visible.length ? 4 : 6)
      );
      if (!phrase) continue;
      highlightsSeen.add(phrase);
      visible.push({ label, phrase });
      if (visible.length === 2) break;
    }
    const slide = presentation.page(title, f.overview || block.kind === 'evidence' ? '论文图表与图解笔记' : '论文图表');
    const positions = layout(pictures, visible.length ? 7.84 : 12.03);
    const notes = [
      f.name + '   ' + heading,
      ...unique([
        block.method,
        block.observation,
        block.conclusion,
        block.groupGoal,
        block.groupConclusion,
        block.established
      ]),
      ...panels.map((p) =>
        ['Panel ' + p.panelId, ...unique([p.comparison, p.directObservation, p.localInference])].join('\n')
      ),
      f.overview && '图解笔记\n' + f.overview,
      f.caption && '论文图注\n' + f.caption,
      f.citations.length && '正文对整图的引用\n' + f.citations.join('\n')
    ].filter(Boolean);
    function finish(loaded, issues) {
      if (!loaded && !issues.length) issues.push('未取得可核验的原图');
      if (loaded) {
        let y = visible.length === 1 ? 2.45 : 1.65;
        for (const { label, phrase } of visible) {
          const h = 0.1 + 0.34 * (1 + [1, 2, 3, 4, 5].filter((n) => !fits(phrase, 17, 3.8, n)).length);
          text(slide, label, { x: 8.85, y, w: 3.8, h: 0.31, fontSize: 14, bold: true, color: teal });
          text(slide, phrase, { x: 8.85, y: y + 0.41, w: 3.8, h, fontSize: 17, valign: 'top' });
          y += 0.72 + h;
        }
      } else {
        const description = unique([block.text, ...visible.map((v) => v.phrase), ...sentences(f.caption)])
          .filter((s) => s !== heading && fits(s, 19, 11.75, 3))
          .slice(0, 2);
        description.forEach((s, i) =>
          text(slide, s, { x: 0.66, y: 1.8 + i * 1.72, w: 11.75, h: 1.54, fontSize: 19, valign: 'top' })
        );
      }
      if (issues.length) {
        const warning = unique(issues).join('、');
        const summary = fits(warning, loaded ? 11 : 17, 11.0, 1) ? warning : '原图或分图不完整，详情见演讲者备注';
        text(slide, '待核对　' + summary, {
          x: 0.65,
          y: loaded ? 6.61 : 5.67,
          w: 12.03,
          h: loaded ? 0.28 : 0.78,
          fontSize: loaded ? 11 : 17,
          color: '994717'
        });
        notes.push('待核对\n' + warning);
      }
      slide.addNotes(notes.join('\n\n'));
    }
    return { slide, positions, finish };
  }
  async function exportDeck() {
    const button = document.getElementById('exportJournalClubPpt');
    if (button.disabled) return;
    const context = capturePanelContext();
    let noteContext, progressUi;
    let total = 0,
      completed = 0,
      activeFigure = '';
    const update = (detail, finalizing = false) => {
      progressUi.progress = { detail, total, completed, finalizing, figureId: activeFigure };
      renderArticleContentExportProgress(progressUi);
    };
    const current = () => {
      if (progressUi?.cancelling) throw Object.assign(Error('导出已取消'), { code: 'CANCELLED' });
      if (!isCurrentPanelContext(context) || (noteContext && !isCurrentLiteratureNoteContext(noteContext)))
        throw Error('论文已切换，请重新导出');
    };
    const op = 'journal-' + crypto.randomUUID();

    const send = async (action, extra = {}) => {
      current();
      const reply = await sendTabMessage(context.tabId, {
        action,
        operationId: op,
        figureId: activeFigure,
        ...extra
      });
      current();
      if (!reply?.success) throw Object.assign(Error(reply?.error || '读取原图失败'), { code: reply?.code });
      return reply;
    };
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    showStatus('正在准备 Journal Club PPT…', 'info');
    try {
      progressUi = await startArticleContentExportUi('journal', op, context, '正在读取论文与 Figure 目录');
      const releaseFigure = () =>
        activeFigure &&
        sendTabMessage(context.tabId, {
          action: 'journalClubFigureClose',
          operationId: op,
          figureId: activeFigure
        }).catch(() => {});
      progressUi.onCancel = releaseFigure;
      if (!currentWorkspaceSnapshot?.figures?.figures?.length)
        await refreshArticleWorkspace({ forceRefresh: true, panelContext: context, throwOnError: true });
      current();
      const snapshot = currentWorkspaceSnapshot;
      if (!snapshot?.documentHash) throw Error('请先激活当前论文');
      update('读取当前笔记模板和字段');
      noteContext = captureLiteratureNoteContext();
      if (!literatureNoteDocumentState || literatureNoteLoadedContextId !== noteContext.id)
        await loadLiteratureNoteDocumentState();
      if (literatureNoteLoadedContextId !== noteContext.id) throw Error('笔记正在切换论文，请稍后导出。');
      current();
      await loadResearcherNoteView();
      current();
      const template = researcherNoteChoice(literatureNoteTemplates());
      const values = literatureNoteDocumentState?.valuesByTemplate?.[template?.id] || {};
      const fields = (template?.fields || []).map((f) => ({ id: f.id, label: f.label, value: values[f.id] }));
      const draft = snapshot.figures?.draft || snapshot.figureWorkspaceDraft;
      // Web figures retain the section-local sourceKey after canonical paragraph
      // IDs have been assigned. Exclude ambiguous aliases, never guess by order.
      const byId = new Map();
      for (const p of snapshot.paragraphs || []) {
        for (const key of [p.paragraphId, p.sourceKey]) {
          if (key) byId.set(key, byId.has(key) && byId.get(key) !== p ? null : p);
        }
      }
      const figures = SciLLM.orderFigureWorkspaceItems(
        snapshot.figures?.figures || [],
        draft?.supplementalPlacements,
        draft?.figureDisplayOrder
      ).map((f) => figureInfo(f, snapshot, byId));
      // The PDF reader's tab title uses the extracted paper metadata. Its
      // display heading can still be the bibliography manager's file name.
      const sourceTitle =
        context.pdfMode || snapshot.documentGeneration != null
          ? snapshot.title || snapshot.displayTitle
          : snapshot.displayTitle || snapshot.title;
      const paperTitle = clean(snapshot.noteMetadata?.title) || clean(sourceTitle) || 'Journal Club';
      const paper = publication(snapshot, paperTitle);
      const measure = document.createElement('canvas').getContext('2d');
      const plan = planStory(snapshot, fields, figures, measure);
      total =
        1 +
        plan.before.length +
        plan.after.length +
        figures.length +
        Number(!!(paper.authors.length || paper.doi || paper.journal));
      update('准备 PowerPoint 封面与笔记版式');
      const presentation = start(await loadWriter(), paper);
      const warnings = [];
      current();
      completed++;
      async function writePages(pages) {
        for (const page of pages) {
          current();
          update('排版第 ' + (completed + 1) + ' 页 · ' + page.label);
          await globalThis.scheduler?.yield?.();
          await SciLLM.writeJournalClubNote(
            presentation.page(page.label, page.source),
            page,
            plan.size,
            (id) => BrevessNoteInserts.readImage(noteContext, id),
            () => warnings.push(page.label + ' 中的笔记图片未能读取')
          );
          completed++;
        }
      }
      await writePages(plan.before);
      for (const [index, f] of figures.entries()) {
        current();
        activeFigure = f.id;
        const label = f.name + '（图 ' + (index + 1) + '/' + figures.length + '）';
        update(label + ' · 定位高清原图');
        try {
          let source;
          try {
            source = await send('journalClubFigureOpen', {
              documentHash: snapshot.documentHash,
              sourceUrl: snapshot.url,
              sourceTitle,
              caption: f.caption
            });
          } catch (error) {
            current();
            if (['JOURNAL_CLUB_READER_UNAVAILABLE', 'JOURNAL_CLUB_DOCUMENT_CHANGED'].includes(error.code)) throw error;
            source = { pictures: [], warnings: [error.message] };
          }
          const parts = figureParts(f, source.pictures);
          total += parts.length - 1;
          for (const part of parts) {
            const issues = [...(source.warnings || [])];
            const { slide, positions, finish } = figurePage(presentation, f, part, measure);
            let loaded = 0;
            for (const [position, p] of part.pictures.entries()) {
              const n = p.index;
              try {
                const target =
                  label +
                  ' · ' +
                  (p.label ? 'Panel ' + p.label : '整图') +
                  '（' +
                  (n + 1) +
                  '/' +
                  source.pictures.length +
                  '）';
                update(target + ' · 裁取并读取高清图像');
                let data = '',
                  reply;
                do {
                  reply = await send('journalClubFigurePicture', { index: n, offset: data.length });
                  if (!reply.chunk || !Number.isSafeInteger(reply.total)) throw Error('分图数据不完整');
                  data += reply.chunk;
                  if (data.length < reply.total)
                    update(target + ' · 已传输 ' + Math.floor((data.length / reply.total) * 100) + '%');
                } while (data.length < reply.total);
                if (data.length !== reply.total || !/^data:image\/png;base64,/.test(data))
                  throw Error('无法读取高清 PNG');
                update(target + ' · 写入幻灯片');
                slide.addImage({
                  data,
                  ...fitPicture(positions[position], reply),
                  objectName: [f.name, p.label].filter(Boolean).join(' '),
                  altText: [f.name, p.label].filter(Boolean).join(' ')
                });
                loaded++;
              } catch (error) {
                current();
                issues.push((p.label ? 'Panel ' + p.label + '：' : '') + error.message);
              }
            }
            current();
            if (f.overview) update(label + ' · 写入整图概览备注');
            finish(loaded, issues);
            if (issues.length) warnings.push(f.name + '：' + unique(issues).join('、'));
            completed++;
          }
        } finally {
          await releaseFigure();
        }
        activeFigure = '';
      }
      await writePages(plan.after);
      presentation.reference();
      completed = presentation.count;
      current();
      update('压缩并生成 .pptx 文件', true);
      const blob = await presentation.deck.write({ outputType: 'blob', compression: true });
      current();
      const url = URL.createObjectURL(blob),
        a = document.createElement('a');
      a.href = url;
      a.download = SciLLM.sanitizeExportFilename(paperTitle, 'Article') + '-Journal-Club.pptx';
      document.body.append(a);
      update('提交到浏览器下载', true);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      showStatus(
        '组会 PPT 已交给浏览器下载，共 ' +
          presentation.count +
          ' 页。' +
          (warnings.length ? '以下图像需要核对：' + unique(warnings).join(' / ') : ''),
        warnings.length ? 'warning' : 'success'
      );
    } catch (error) {
      if (isCurrentPanelContext(context))
        showStatus(
          error.code === 'CANCELLED' ? '组会 PPT 导出已取消' : '组会 PPT 导出失败：' + error.message,
          error.code === 'CANCELLED' ? 'info' : 'error'
        );
    } finally {
      finishArticleContentExportUi(progressUi);
      button.disabled = false;
      button.removeAttribute('aria-busy');
      button.removeAttribute('title');
    }
  }
  document.getElementById('exportJournalClubPpt').addEventListener('click', exportDeck);
})();
