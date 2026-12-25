const paths = {
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  back: 'M20 12H4m6-6-6 6 6 6',
  next: 'm9 6 6 6-6 6',
  down: 'm6 9 6 6 6-6',
  close: 'M5 5l14 14M5 19 19 5',
  zoom: 'M17 17l4 4M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
  book: 'M12 5C9 3 6 3 2 4v15c4-1 7-1 10 1 3-2 6-2 10-1V4c-4-1-7-1-10 1v15',
  filter: 'M2 4h20l-8 9v8l-4-2v-6Z',
  full: 'M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5',
  fit: 'M9 8V3M9 8H4m11 0V3m0 5h5M9 16v5m0-5H4m11 0v5m0-5h5',
  minus: 'M5 12h14',
  plus: 'M5 12h14m-7-7v14',
  external: 'M13 4h7v7m0-7L10 14m-2-9H4v15h15v-5',
  copy: 'M9 9h12v12H9zM15 5V3H3v12h2',
  reset: 'M4 4v6h6M4 10a8 8 0 1 1 1 7',
  moon: 'M20.7 14.3A9.1 9.1 0 0 1 9.6 3.1a9.1 9.1 0 1 0 11.1 11.2Z',
  drop: 'M12 2C10 5 4.7 10.1 4.7 15a7.3 7.3 0 0 0 14.6 0C19.3 10.1 14 5 12 2Z',
  wave: 'M1 13h2c2 0 3-10 5-10s3.2 17 5 17 3-12 5-12 2 5 3.5 5H23',
  pulse: 'M1 13h3l2-4 3 8 3.5-14L16 21l3-10 2 2h2',
  pill: 'M4 13 13 4a5 5 0 0 1 7 7l-9 9a5 5 0 0 1-7-7Zm4.5-4.5 7 7',
  syringe: 'm3 21 4-4M5 14l9-9 5 5-9 9Zm7-11 9 9m-4-6 3-3m-1-1 3 3m-13 5 2 2m-4 0 2 2',
  cycle: 'M3 10A9 9 0 0 1 20 8l1-5m-1 5h-5m6 6A9 9 0 0 1 4 16l-1 5m1-5h5',
  flask: 'M8 3h8m-6 0v7L4 20a1 1 0 0 0 1 1.5h14a1 1 0 0 0 1-1.5l-6-10V3M7 15h10',
  space: 'M3 4v16M21 4v16M6 12h12m-9-3-3 3 3 3m6-6 3 3-3 3',
  graph: 'M2 15h6v6H2zM16 15h6v6h-6zM9 3h6v6H9zM12 9v3m-7 3v-3h14v3',
  image: 'M3 4h18v16H3zM3 15l4-4 4 4 4-5 6 6M8 7h1v1H8Z',
  focus: 'M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5M8 8h8v8H8z',
  check: 'm4 12 5 5 11-11',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 11v5m0-9v.5',
  list: 'M3 6h1m4 0h13M3 12h1m4 0h13M3 18h1m4 0h13'
};
export const icon = (k, s = 18) =>
  '<svg width="' +
  s +
  '" height="' +
  s +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' +
  (Object.hasOwn(paths, k) ? paths[k] : paths.graph) +
  '"/></svg>';

const esc = (v) =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const btn = (a, t, c = '', tip = '') =>
  '<button type="button" class="' +
  c +
  '" data-a="' +
  esc(a) +
  '"' +
  (tip ? ' title="' + esc(tip) + '" aria-label="' + esc(tip) + '"' : '') +
  '>' +
  t +
  '</button>';
const ib = (a, i, t) => btn(a, icon(i), 'ib', t);
const ext = (u, t) =>
  typeof u !== 'string' || !/^https?:\/\//i.test(u)
    ? ''
    : '<a href="' +
      esc(u) +
      '" target="_blank" rel="noopener noreferrer">' +
      esc(t) +
      icon('external', 14) +
      '</a>';
const action = (a, t, i = 'arrow') => btn(a, esc(t) + icon(i), 'primary');

export { esc, btn, ib, ext, action };
