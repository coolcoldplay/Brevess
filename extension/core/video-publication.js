(function (root, build) {
    'use strict';
    const api = build();
    if (typeof module === 'object' && module.exports) module.exports = api;
    root.BrevessVideoPublication = api;
})(globalThis, function () {
    'use strict';
    const endpoint = 'https://api.bilibili.com/x/web-interface/view';
    const validId = id => typeof id === 'string' && /^(?:BV[a-zA-Z0-9]{10}|av[1-9]\d{0,15})$/.test(id);
    const feed = url => /^https:\/\/(?:t|space|www|m|search)\.bilibili\.com\//i.test(url);

    // Resolve only public video metadata. Never pass the dynamic-page URL,
    // identity of the viewer or other card text to the endpoint.
    async function resolve(message, sender, browser, privacy, request = fetch) {
        const {videoId, tabId, sourceUrl} = message;
        if (sender?.id !== browser.runtime.id ||
            sender.url?.split(/[?#]/)[0] !== browser.runtime.getURL('popup.html') ||
            !Number.isInteger(tabId) || !validId(videoId) || !feed(sourceUrl)) return null;
        const tab = await browser.tabs.get(tabId);
        if (!tab.active || tab.url?.split('#')[0] !== sourceUrl.split('#')[0]) return null;
        await globalThis.BrevessPageAccess?.assertEnabled(tab.url);
        await privacy.assertSources([sourceUrl, endpoint]);
        const bv = videoId.startsWith('BV');
        const response = await request(endpoint + (bv ? '?bvid=' + videoId : '?aid=' + videoId.slice(2)), {
            credentials:'omit', referrerPolicy:'no-referrer', redirect:'error', signal:AbortSignal.timeout(5500)
        });
        if (!response.ok) return null;
        const {code, data} = await response.json();
        if (code !== 0 || !data || (bv ? data.bvid : 'av' + data.aid) !== videoId ||
            !Number.isSafeInteger(data.pubdate) || data.pubdate < 1104537600 || data.pubdate * 1000 > Date.now()) return null;
        return data.pubdate;
    }

    function format(seconds) {
        const date = new Date(seconds * 1000);
        const pad = n => String(n).padStart(2,'0');
        return date.getFullYear() + '-' + pad(date.getMonth()+1) + '-' + pad(date.getDate()) +
            ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
    }

    // Owned by one document. A scroll through a long feed only enqueues
    // missing times near the viewport, and never blocks the outline.
    function createObserver() {
        const jobs = new Map(), visible = new Set(), cache = new Map();
        let active = 0, closed = false;
        const observer = new IntersectionObserver(entries => {
            for (const {target,isIntersecting} of entries) {
                if (isIntersecting && jobs.has(target)) visible.add(target);
                else visible.delete(target);
            }
            drain();
        }, {rootMargin:'160px 0px'});
        function display(el, seconds) {
            if (seconds && el.isConnected) {
                el.textContent = format(seconds);
                el.title = 'Bilibili · ' + new Date(seconds * 1000).toLocaleString();
            }
        }
        function remove(el) {
            observer.unobserve(el);
            visible.delete(el);
            jobs.delete(el);
        }
        function drain() {
            while (!closed && visible.size && active < 2) {
                const el = visible.values().next().value;
                visible.delete(el);
                const job = jobs.get(el);
                if (!job || !el.isConnected) { remove(el); continue; }
                observer.unobserve(el);
                const id = job.videoId;
                if (!cache.has(id)) {
                    const pending = chrome.runtime.sendMessage({type:'BREVESS_VIDEO_PUBLICATION',...job})
                        .then(reply => reply?.published || null, () => null);
                    cache.set(id, pending);
                    if (cache.size > 512) cache.delete(cache.keys().next().value);
                }
                active++;
                cache.get(id).then(seconds => {
                    if (jobs.get(el) === job) {
                        display(el, seconds);
                        remove(el);
                    }
                }).finally(() => { active--; drain(); });
            }
        }
        return {
            track(el, job) {
                if (closed || !validId(job.videoId) || !feed(job.sourceUrl)) return;
                jobs.set(el,job);
                observer.observe(el);
            },
            remove,
            prune() { for (const el of jobs.keys()) if (!el.isConnected) remove(el); },
            disconnect() { closed=true; observer.disconnect(); jobs.clear(); visible.clear(); cache.clear(); }
        };
    }
    return {resolve, createObserver};
});
