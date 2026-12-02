/* Keep pixel segmentation off the reader's input and painting thread. */
'use strict';
importScripts('engine.js', 'plate.js');
self.onmessage = ({data: {bitmap, letters, words, run, options}}) => {
  try {
    const model = PanelEngine.analyze(bitmap, letters, words, run, options);
    const {w, h, owners, visible, paper, items, candidates, aligned, plate, coverage,
      plotFrames, diagrams, sharedHeadings, frames} = model;
    self.postMessage({w, h, owners, visible, paper, items, candidates, aligned, plate,
      coverage, plotFrames, diagrams, sharedHeadings, frames}, [owners.buffer, visible.buffer]);
  } catch (error) {
    self.postMessage({error: error.message});
  } finally {
    bitmap.close();
  }
};
