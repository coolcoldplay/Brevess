# Website demonstration media

## Research film

[Watch the film](https://coolcoldplay.github.io/Brevess/#film) · [MP4](brevess-research.mp4) · 02:50 · 1080p at 60 fps · Chinese on screen, music and effects only.

The film follows one research question through literature tracking, figure analysis, evidence mapping and figure planning. It combines an animated introduction and transitions with captures of BREVESS 1.0.4 in an isolated browser. Pointer movements follow recorded actions. The reader shows an abridged article. The radar results, translations, AI responses and initial workspaces use prepared examples. The public download and the interactive demo have their own release versions.

Figure 3 © The Author(s) 2024, Miao A., Luo T., Hsieh B. et al. [Brain clearance is reduced during sleep and anesthesia](https://doi.org/10.1038/s41593-024-01638-y), *Nature Neuroscience* 27, 1046–1050. [Original figure and caption](https://pmc.ncbi.nlm.nih.gov/articles/PMC11156584/#Fig3) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The film scales and crops the figure and adds Chinese commentary. The curves and tissue images retain the published data.

The hypothesis board compares this work with [Xie et al., Science, 2013](https://doi.org/10.1126/science.1241224) and [Hauglund et al., Cell, 2025](https://doi.org/10.1016/j.cell.2024.11.027). The discussion of clearance estimates draws on [Plá et al., 2025](https://doi.org/10.1038/s41593-025-01897-3) and the [reply by Franks and Wisden](https://doi.org/10.1038/s41593-025-01898-2).

## Interactive workbench · RC91

The five reading steps lead into a workflow timeline and a four-step workbench sequence. The scenes in `docs/index.html` share the sticky stage, scroll controller and reduced-motion navigation in `scroll-story.js`. The workbench artwork is styled by `workbench-story.css`. Each step opens the corresponding module through `demo-loader.js`, including when the demo has yet to load.

See [the interactive demo](../../media/interactive-website.md) for the production UI, in-memory adapters and source attribution. From the repository root, run `node scripts/build-website-demo.mjs`, `node scripts/build-website-runtime.mjs`, then `node scripts/verify-website-demo.mjs`. Run `node --test tests/website-web-demo.test.cjs tests/diagram-supply-chain.test.cjs` to check the version, web examples and bundled diagram library.

## RC88 captures · 14 December 2026

The [gallery](https://coolcoldplay.github.io/Brevess/#installed) and the repository overview use the 16 files in `rc88-alphafold/`. The public 1.0.3.88 RC88 build and its 1.0.3 store build come from revision `7f113108`. Both ran in isolated macOS profiles with no reader credentials or live model calls.

| View | Browser | Material |
| --- | --- | --- |
| Outline, Figures, Q&A | Chrome for Testing 151 | Public RC88, cached publisher article |
| Notes, Hypotheses | Chrome for Testing 151 | Store build, typed notes and example project |
| Highlights, PDF, Figure planning | Microsoft Edge 159 | Store build, manual selections, local PDF and reference panels |

Article and extension surfaces were captured separately in the same state and placed side by side. Workbench images are full-window captures. Chinese analysis and Q&A display previously saved outputs for the same paper. English uses editorial examples. We checked both citations against the article text and followed the first reference in the sidebar. No new model response was measured. The interactive sandbox on the homepage uses preloaded examples.

Jumper, J., Evans, R., Pritzel, A. et al. [Highly accurate protein structure prediction with AlphaFold](https://doi.org/10.1038/s41586-021-03819-2). Nature 596, 583–589 (2021), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Figures appear within the article, as scaled images and as cropped references in the example project. Reader annotations and hypotheses are illustrative.

## Earlier media retained for historical links

The `r27-*` captures are from Chrome / BREVESS 1.0.2 r27 on 17 Nov 2026. See [the capture record](../../media/alphafold-r27.md). The `real-*` and `wb-*` recordings described below show earlier versions.

Paper: Jumper, J., Evans, R., Pritzel, A. et al. **Highly accurate protein structure prediction with AlphaFold.** Nature 596, 583–589 (2021). [Original article](https://www.nature.com/articles/s41586-021-03819-2), DOI: 10.1038/s41586-021-03819-2. Reused under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

The five reading-module demonstrations show the actual publisher page and BREVESS native Edge sidebar. They were captured separately and combined synchronously; static waiting was shortened. Full views add white padding below the shorter sidebar, and detail views crop the sidebar. AI annotations are separate from the published article and are not manually filled demonstration results.

The model was DeepSeek Flash. Navigation, highlights, Figure analysis and notes were generated in public r4. Q&A was generated in a separate development candidate with a bounded Harness stream compatibility fix; that fix is not included in the linked public r4 package. The notes retain an incomplete evidence-check warning. These recordings do not establish scientific validation of all generated output.

## Research workbench

The four workbench recordings use synthetic literature metadata and the built-in demonstration project. They show actual interface operations, without live PubMed search or AI calls. Metadata entries do not imply downloaded full texts.

The approved logo and support QR assets are unchanged. This folder contains only public website assets, with no server configuration, credentials or browser profiles.
