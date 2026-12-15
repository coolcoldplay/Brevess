'use strict';
(() => {
  const story = document.querySelector('.scroll-story');
  if (!story) return;
  const sticky = story.querySelector('.story-sticky');
  const nav = document.querySelector('.staged-nav');
  const brandScene = story.querySelector('.story-brand');
  const positionScene = story.querySelector('.story-position');
  const browser = story.querySelector('.story-browser');
  const sb = story.querySelector('#story-sb');
  const heroOverlay = story.querySelector('.story-hero-overlay');
  const storyFooter = story.querySelector('.story-footer');

  const docViewport = story.querySelector('.story-doc-viewport');
  const docSheet = story.querySelector('.story-doc-sheet');
  const elSetup = story.querySelector('#sd-sec-setup');
  const elManual = story.querySelector('.sd-manual-wrap');
  const elFigure = story.querySelector('#sd-figure-1');
  const elCite = story.querySelector('#sd-cite-target');

  const stepCopies = [...positionScene.querySelectorAll('.stage-step-copy')];
  const modSteps = [...story.querySelectorAll('.story-mod-steps [data-mod-step]')];
  const sbTabs = [...story.querySelectorAll('.sb-tabs [data-mod-tab]')];

  const clamp = v => Math.max(0, Math.min(1, v));
  const smooth = v => { v = clamp(v); return v * v * v * (v * (v * 6 - 15) + 10); };
  const phase = (p, a, b) => smooth((p - a) / (b - a));
  const mix = (a, b, p) => a + (b - a) * p;

  const darkSections = [story, document.querySelector('#install'), document.querySelector('.story-finale')].filter(Boolean);

  function navigation() {
    if (!nav) return;
    const navH = (nav.getBoundingClientRect().height || 72) + 2;
    const onDark = darkSections.some(el => {
      const r = el.getBoundingClientRect();
      return r.top < navH && r.bottom > navH;
    });
    nav.classList.toggle('is-dark', onDark);
  }

  function paperOffset(el, topRatio = .16) {
    if (!el || !docViewport || !docSheet) return 0;
    const vpH = docViewport.clientHeight || 220;
    const sheetH = docSheet.scrollHeight || 420;
    const maxScroll = Math.max(0, sheetH - vpH);
    const target = Math.max(0, Math.min(maxScroll, el.offsetTop - vpH * topRatio));
    return -target;
  }

  let lastMod = 0, switchTimer = 0;

  function applyStageState(step, mod, open) {
    positionScene.dataset.step = String(step);
    positionScene.dataset.mod = String(mod);
    browser.style.setProperty('--active-mod', String(mod));
    stepCopies.forEach(c => c.classList.toggle('is-active', Number(c.dataset.step) === step));
    modSteps.forEach(el => {
      const m = Number(el.dataset.modStep);
      el.classList.toggle('is-active', m === mod);
      el.classList.toggle('is-done', step > 0 && m < mod);
    });
    sbTabs.forEach(el => el.classList.toggle('is-active', Number(el.dataset.modTab) === mod));
    if (sb) {
      sb.inert = !open;
      sb.setAttribute('aria-hidden', String(!open));
      if (!reduced.matches && open && step > 0 && lastMod > 0 && mod !== lastMod) {
        sb.classList.remove('is-switching');
        void sb.offsetWidth;
        sb.classList.add('is-switching');
        clearTimeout(switchTimer);
        switchTimer = setTimeout(() => sb.classList.remove('is-switching'), 520);
      }
    }
    lastMod = step > 0 ? mod : 0;
  }

  function renderBrowserShowcase(p) {
    const opened = phase(p, .195, .235);
    const open = opened > .5;

    let step = 0;
    let mod = 1;
    if (p >= .235 && p < .36) { step = 1; mod = 1; }
    else if (p >= .36 && p < .485) { step = 2; mod = 2; }
    else if (p >= .485 && p < .61) { step = 3; mod = 3; }
    else if (p >= .61 && p < .735) { step = 4; mod = 4; }
    else if (p >= .735) { step = 5; mod = 5; }

    applyStageState(step, mod, open);

    browser.style.setProperty('--panel-open', opened.toFixed(4));
    browser.style.setProperty('--pointer-travel', phase(p, .16, .195));
    browser.style.setProperty('--pointer-visible', (phase(p, .15, .165) * (1 - phase(p, .225, .24))).toFixed(3));
    browser.style.setProperty('--icon-press', (phase(p, .19, .205) * (1 - phase(p, .21, .225))).toFixed(3));
    browser.style.setProperty('--ripple', phase(p, .195, .23).toFixed(3));

    const outlineExpand = phase(p, .245, .28);
    const jumpActive = phase(p, .275, .305);
    const hlAuto = phase(p, .365, .39);
    const hlManual = phase(p, .385, .41);
    const popoverShow = phase(p, .405, .43) * (1 - phase(p, .475, .49));
    const figFocus = phase(p, .50, .53);
    const figReveal = phase(p, .51, .545);
    const qaReveal = phase(p, .62, .65);
    const citeShow = phase(p, .645, .675);
    const noteReveal = phase(p, .745, .78);
    const noteSave = phase(p, .78, .805);

    browser.style.setProperty('--outline-expand', outlineExpand.toFixed(3));
    browser.style.setProperty('--jump-active', jumpActive.toFixed(3));
    browser.style.setProperty('--hl-auto', hlAuto.toFixed(3));
    browser.style.setProperty('--hl-manual', hlManual.toFixed(3));
    browser.style.setProperty('--popover-show', popoverShow.toFixed(3));
    browser.style.setProperty('--fig-focus', figFocus.toFixed(3));
    browser.style.setProperty('--fig-reveal', figReveal.toFixed(3));
    browser.style.setProperty('--qa-reveal', qaReveal.toFixed(3));
    browser.style.setProperty('--cite-show', citeShow.toFixed(3));
    browser.style.setProperty('--note-reveal', noteReveal.toFixed(3));
    browser.style.setProperty('--note-save', noteSave.toFixed(3));

    const isMob = sticky.clientWidth <= 640;
    const ySetup = paperOffset(elSetup, isMob ? .06 : .14);
    const yManual = paperOffset(elManual, isMob ? .06 : .16);
    const yFig = paperOffset(elFigure, isMob ? .04 : .12);
    const yCite = paperOffset(elCite, isMob ? .10 : .20);

    let paperY = 0;
    if (p < .36) {
      paperY = mix(0, ySetup, phase(p, .245, .285));
    } else if (p < .485) {
      paperY = mix(ySetup, yManual, phase(p, .36, .39));
    } else if (p < .61) {
      paperY = mix(yManual, yFig, phase(p, .485, .51));
    } else {
      paperY = mix(yFig, yCite, phase(p, .61, .635));
    }
    browser.style.setProperty('--paper-y', `${paperY.toFixed(1)}px`);
    positionScene.style.pointerEvents = 'none';
    browser.inert = true;
  }

  function renderStatic() {
    lastMod = 5;
    applyStageState(5, 5, true);
    browser.style.setProperty('--active-mod', '5');
    browser.style.setProperty('--panel-open', '1');
    browser.style.setProperty('--pointer-visible', '0');
    browser.style.setProperty('--outline-expand', '1');
    browser.style.setProperty('--jump-active', '1');
    browser.style.setProperty('--hl-auto', '1');
    browser.style.setProperty('--hl-manual', '1');
    browser.style.setProperty('--popover-show', '1');
    browser.style.setProperty('--fig-focus', '1');
    browser.style.setProperty('--fig-reveal', '1');
    browser.style.setProperty('--qa-reveal', '1');
    browser.style.setProperty('--cite-show', '1');
    browser.style.setProperty('--note-reveal', '1');
    browser.style.setProperty('--note-save', '1');
    const isMob = sticky.clientWidth <= 640;
    browser.style.setProperty('--paper-y', `${paperOffset(elFigure, isMob ? .04 : .12).toFixed(1)}px`);
    positionScene.style.pointerEvents = 'none';
    browser.inert = true;
  }

  // Preserve the original five reading steps and their scroll distances.
  const workbench = story.querySelector('.story-workbench');
  const boardSteps = [...workbench.querySelectorAll('[data-board-step]')];
  const boardTitles = [...workbench.querySelectorAll('.stage-step-copy')];
  const boardTabs = workbench.querySelector('.wk-tabs');
  const boardStart = .09;
  const boardSpan = (1 - boardStart) / boardSteps.length;
  const split = () => sticky.clientWidth <= 640 ? 290 / 510 : 320 / 570;
  let boardFrame = '';
  function showBoard(index, part) {
    const key = index + ':' + part.toFixed(4);
    if (boardFrame === key) return;
    boardFrame = key;
    workbench.dataset.board = index;
    boardTabs.style.setProperty('--wk-position', index);
    boardSteps.forEach((button, i) => {
      button.setAttribute('aria-pressed', String(i === index));
      boardTitles[i].classList.toggle('is-active', i === index);
    });
    // Search / match / collect, filter / read, connect / attach, lay out / mark gaps.
    const beats = [
      phase(part, 0, .23), phase(part, .12, .47),
      phase(part, .35, .66), phase(part, .59, .82)
    ];
    beats.forEach((beat, i) => workbench.style.setProperty('--wk-'+'abcd'[i], beat.toFixed(4)));
  }
  boardSteps.forEach((button, i) => button.addEventListener('click', () => {
    if (reduced.matches) { showBoard(i, 1); return; }
    const range = story.offsetHeight - sticky.offsetHeight;
    const target = split() + (1 - split()) * (boardStart + (i + .89) * boardSpan);
    window.scrollBy({ top: story.getBoundingClientRect().top + target * range, behavior: 'instant' });
  }));

  const scenes = [...story.querySelectorAll('.story-scene')];
  const seeds = [...story.querySelectorAll('.story-seed')];
  const extras = [...story.querySelectorAll('.story-extra')];
  const meanings = [...story.querySelectorAll('.story-meaning')];
  const shared = story.querySelector('.story-shared-letter');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const flow = story.querySelector('.story-flow');
  let pending = false;
  let geometry;

  const probe = document.createElement('span');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;line-height:1;font-weight:650;letter-spacing:-.045em;pointer-events:none';
  sticky.append(probe);
  const width = (text, size) => { probe.style.fontSize = `${size}px`; probe.textContent = text; return probe.getBoundingClientRect().width; };

  function measure() {
    const w = sticky.clientWidth, h = sticky.clientHeight, mobile = w <= 640;
    const start = Math.round(Math.max(60, Math.min(184, w * .115)));
    const end = Math.round(mobile ? Math.min(40, w * .095) : Math.min(68, w * .044));
    const startY = Math.round(Math.max(90, (h - start) / 2 - (mobile ? 56 : 64)));
    sticky.style.setProperty('--brand-caption', (startY + start + (mobile ? 16 : 18)) + 'px');
    const ratio = end / start;
    const wholeWidth = width('BREVESS', start), origin = (w - wholeWidth) / 2;
    const xs = mobile ? [w * .5, w * .5, w * .5] : [w * .195, w * .5, w * .805];
    const ys = mobile ? [h * .25, h * .45, h * .65] : [h * .43, h * .43, h * .43];
    const prefixes = ['', 'BR', 'BREV'];
    const whole = ['BREVITY', 'EVIDENCE', 'ESSENCE'];
    geometry = {
      w, h, start, startY, end, ratio, origin, xs, ys,
      starts: prefixes.map(s => origin + width(s, start)),
      ends: whole.map((s, i) => xs[i] - (width(s, start) * ratio) / 2),
      seedStartWidths: ['BRE', 'EV', 'ESS'].map(s => width(s, start)),
      mobile
    };
  }

  function render() {
    pending = false;
    navigation();
    if (reduced.matches) {
      brandScene?.classList.remove('is-animating');
      if (heroOverlay) {
        heroOverlay.style.opacity = '1';
        heroOverlay.inert = false;
        heroOverlay.style.pointerEvents = 'auto';
      }
      if (!boardFrame) showBoard(0, 1);
      renderStatic();
      return;
    }
    if (!geometry) measure();
    const g = geometry;
    const range = Math.max(1, story.offsetHeight - sticky.offsetHeight);
    const distance = Math.max(0, -story.getBoundingClientRect().top);
    const total = clamp(distance / range);
    const p = clamp(total / split());
    const q = clamp((total - split()) / (1 - split()));
    const nextScene = phase(q, .018, boardStart);

    story.style.setProperty('--story-progress', total.toFixed(5));
    story.dataset.progress = total.toFixed(4);

    if (heroOverlay) {
      const heroOpacity = 1 - phase(p, .008, .035);
      heroOverlay.style.opacity = heroOpacity.toFixed(3);
      heroOverlay.style.transform = `translate3d(-50%, ${(-phase(p, .008, .035) * 18).toFixed(2)}px, 0)`;
      heroOverlay.inert = heroOpacity < .35;
      heroOverlay.style.pointerEvents = heroOpacity > .2 ? 'auto' : 'none';
    }
    if (storyFooter) {
      storyFooter.classList.toggle('is-visible', p > .15);
    }

    const spread = phase(p, .025, .105), reveal = phase(p, .065, .115);
    const scale = mix(1, g.ratio, spread);
    const size = mix(g.start, g.end, spread);
    const startY = g.startY;
    brandScene?.classList.toggle('is-animating', spread > 0 && p < .175);

    seeds.forEach((seed, i) => {
      const x = mix(g.starts[i], g.ends[i], spread), y = mix(startY, g.ys[i], spread);
      seed.style.fontSize = `${g.start}px`;
      if (spread === 0) {
        seed.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
      } else {
        seed.style.transform = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0) scale(${scale.toFixed(4)})`;
      }
      extras[i].style.fontSize = `${g.start}px`;
      extras[i].style.left = `${g.seedStartWidths[i]}px`;
      extras[i].style.opacity = reveal;
      meanings[i].style.transform = `translate3d(${g.xs[i]}px,${y + size + (g.mobile ? 17 : 31)}px,0) translateX(-50%)`;
      meanings[i].style.opacity = phase(p, .08, .125);
    });
    shared.style.opacity = phase(p, .03, .07);

    if (p < .9) renderBrowserShowcase(p);
    if (q > 0) {
      const step = Math.max(0, (q - boardStart) / boardSpan);
      const index = Math.min(Math.floor(step), boardSteps.length - 1);
      showBoard(index, clamp(step - index));
    }

    const opacities = [
      1 - phase(p, .135, .165),
      phase(p, .145, .175) * (1 - phase(p, .85, .88)),
      phase(p, .86, .89) * (1 - nextScene),
      nextScene
    ];
    scenes.forEach((scene, i) => {
      scene.style.opacity = opacities[i];
      scene.inert = opacities[i] < .5;
      scene.setAttribute('aria-hidden', opacities[i] < .5 ? 'true' : 'false');
      if (i) scene.style.transform = `translateY(${((1 - opacities[i]) * 18).toFixed(2)}px)`;
    });

    const progress = phase(p, .88, .96);
    flow.style.setProperty('--flow-progress', progress);
    [...flow.children].forEach((li, i) => li.classList.toggle('is-active', progress >= i / 4));
  }

  const finale = document.querySelector('.story-finale');
  const equation = finale?.querySelector('.story-equation');
  const glyphs = [...(finale?.querySelectorAll('.equation-glyph') || [])];
  const orbitLogos = [...(finale?.querySelectorAll('.orbit-logo') || [])];
  let finaleFrame = '', finaleInView = false, ambientAngle = 0, ambientLast = 0, ambientRaf = 0;

  function renderFinale(now = performance.now()) {
    if (!finale || !equation) return;
    const still = reduced.matches;
    const rect = finale.getBoundingClientRect();
    const vh = innerHeight || 800;
    const range = Math.max(1, finale.offsetHeight - vh);
    const eqProgress = still ? 1 : clamp((vh * .25 - rect.top) / Math.max(1, range * .58 + vh * .25));
    const scrollOrbit = still ? 0 : clamp((vh * .45 - rect.top) / (range + vh * .45)) * Math.PI * 3.5;

    if (!still && finaleInView) {
      if (ambientLast) ambientAngle += ((now - ambientLast) / 1000) * .22;
      ambientLast = now;
    } else {
      ambientLast = 0;
    }

    const orbitTurn = still ? .2 : scrollOrbit + ambientAngle;
    const key = still ? 'static' : `${eqProgress.toFixed(4)}:${orbitTurn.toFixed(4)}`;
    if (finaleFrame !== key) {
      finaleFrame = key;
      const alphabet = ['能', '工', '智', '人'];
      equation.style.setProperty('--equation-reveal', still ? 1 : smooth(clamp(eqProgress / .28)));
      equation.style.setProperty('--equation-settled', still ? 1 : smooth(clamp((eqProgress - .78) / .22)));
      finale.style.setProperty('--equation-caption', still ? 1 : smooth(clamp((eqProgress - .55) / .4)));
      equation.dataset.settled = String(eqProgress >= 1);

      orbitLogos.forEach((logo, i) => {
        const angle = orbitTurn + i * Math.PI * 2 / orbitLogos.length, depth = Math.sin(angle);
        logo.style.setProperty('--orbit-x', Math.cos(angle).toFixed(4));
        logo.style.setProperty('--orbit-y', depth.toFixed(4));
        logo.style.opacity = (.5 + (depth + 1) * .25).toFixed(3);
        logo.style.zIndex = depth > 0 ? '4' : '1';
        logo.style.setProperty('--orbit-scale', (.76 + (depth + 1) * .15).toFixed(3));
      });

      glyphs.forEach((glyph, i) => {
        const delay = ((i * 7 + 3) % 12) / 100, local = still ? 1 : clamp((eqProgress - delay) / (1 - delay));
        const count = 3 + (i * 5 + 1) % 4, position = local * count, step = Math.floor(position), fraction = position - step;
        const angle = local === 1 ? 0 : (fraction < .5 ? fraction * 180 : fraction * 180 - 180);
        const frame = step + (fraction >= .5 ? 1 : 0), final = local === 1 || frame >= count;
        const letter = final ? glyph.dataset.final : alphabet[(frame * 3 + i * 7 + (frame * i) % 3) % 4];
        if (glyph.textContent !== letter) glyph.textContent = letter;
        const drift = 1 - smooth(local), x = ((i * 13) % 7 - 3) * 12 * drift, z = ((i * 11) % 5 - 2) * 32 * drift;
        glyph.style.transform = `translate3d(${x.toFixed(2)}px,${((i % 3 - 1) * 10 * drift).toFixed(2)}px,${z.toFixed(2)}px) rotateX(${angle.toFixed(2)}deg)`;
        glyph.style.opacity = (.42 + .58 * smooth(local)).toFixed(3);
        glyph.style.setProperty('--glyph-echo', (Math.sin(Math.PI * local) * .12).toFixed(3));
        glyph.dataset.ghost = alphabet[(frame + i + 2) % 4];
      });
    }

    if (finaleInView && !still) startAmbientOrbit();
  }

  function startAmbientOrbit() {
    if (!finale || !finaleInView || reduced.matches || ambientRaf) return;
    if (!ambientLast) ambientLast = performance.now();
    ambientRaf = requestAnimationFrame(now => { ambientRaf = 0; renderFinale(now); });
  }

  function stopAmbientOrbit() {
    if (ambientRaf) { cancelAnimationFrame(ambientRaf); ambientRaf = 0; }
    ambientLast = 0;
  }

  if (finale && 'IntersectionObserver' in globalThis) {
    new IntersectionObserver(entries => {
      finaleInView = entries.some(e => e.isIntersecting);
      if (finaleInView) {
        renderFinale();
        startAmbientOrbit();
      } else {
        stopAmbientOrbit();
      }
    }, { threshold: .02 }).observe(finale);
  }

  function schedule() { if (!pending) { pending = true; requestAnimationFrame(render); } }
  function mode() {
    story.classList.toggle('is-static', reduced.matches);
    scenes.forEach(s => { s.inert = false; s.setAttribute('aria-hidden', 'false'); });
    boardFrame = '';
    geometry = null;
    if (reduced.matches) stopAmbientOrbit(); else startAmbientOrbit();
    finaleFrame = '';
    renderFinale();
    schedule();
  }
  addEventListener('scroll', () => { schedule(); renderFinale(); }, { passive: true });
  addEventListener('resize', () => { geometry = null; finaleFrame = ''; schedule(); renderFinale(); }, { passive: true });
  document.addEventListener('brevess-languagechange', () => { geometry = null; finaleFrame = ''; schedule(); renderFinale(); });
  reduced.addEventListener('change', mode);
  document.fonts?.ready.then(() => { geometry = null; schedule(); });
  mode();
})();
