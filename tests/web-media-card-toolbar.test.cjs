const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { projectFile } = require('../scripts/project-paths.cjs');

const context = {};
runInNewContext(readFileSync(projectFile('core', 'web-media.js'), 'utf8'), context);
const { renderWebMediaCards } = context.SciLLM;

function render(items, onDownload) {
    const doc = { activeElement:null, createElement:tag => new Element(tag),
        createElementNS:(_, tag) => new Element(tag) };
    class Element {
        constructor(tag) { this.tag = tag; }
        children = [];
        style = {};
        dataset = {};
        attributes = {};
        events = {};
        contains() { return false; }
        append(...nodes) { this.children.push(...nodes); }
        replaceChildren() { this.children = []; }
        setAttribute(name, value) { this.attributes[name] = value; }
        addEventListener(name, fn) { this.events[name] = fn; }
        focus() { doc.activeElement = this; }
        click() { return this.events.click(); }
    }
    const mount = doc.createElement('main');
    renderWebMediaCards({ document:doc, mount, figures:items, getNote:() => 'Saved note',
        onDownload, onAnnotate() {}, onLocate() {}, onAsk() {} });
    return mount.children;
}

test('images have five accessible heading buttons, keep actual captions and omit repeated placeholders', async () => {
    const image = {figureId:'image-1', figureLabel:'图片 1', caption:'', webMedia:{kind:'image', title:'图片 1'}};
    const labelled = {...image, figureId:'image-2', figureLabel:'图片 2', caption:'Hero image', webMedia:{kind:'image', title:'Hero image'}};
    const downloads = [];
    const [card, second] = render([image, labelled], async figure => { downloads.push(figure); });
    const [header, preview, note] = card.children;
    const [title, actions] = header.children;
    assert.equal(header.tag, 'header');
    assert.equal(title.textContent, '图片 1');
    assert.equal(actions.attributes.role, 'group');
    assert.deepEqual(actions.children.map(b => b.attributes['aria-label']), ['跳转','笔记','提问','标注','下载图片']);
    assert.ok(actions.children.every(b => b.tag === 'button' && b.title === b.attributes['aria-label'] &&
        b.children[0].attributes['aria-hidden'] === 'true'));
    assert.equal(preview.tag, 'div');
    assert.equal(note.textContent, 'Saved note');
    assert.equal(second.children[2].textContent, 'Hero image');
    await actions.children.at(-1).click();
    assert.deepEqual(downloads, [image]);
});

test('videos keep their three actions after the caption and omit the image download button', () => {
    const video = {figureId:'video-1', figureLabel:'视频 1', webMedia:{kind:'video', title:'Movie'}};
    const [card] = render([video], () => {});
    const [title, preview, caption, actions] = card.children;
    assert.equal(title.tag, 'strong');
    assert.equal(preview.tag, 'div');
    assert.equal(caption.textContent, 'Movie');
    assert.deepEqual(actions.children.map(b => b.title), ['跳转','笔记','提问']);
});
