/* Media Shelf. Everything lives in this phone's own database (IndexedDB):
   the files, their thumbnails and their tags. Nothing is uploaded anywhere. */
(() => {
'use strict';

const KIND = { image: 'Photo', gif: 'GIF', video: 'Video' };
const EXT_MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', jpe: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  heic: 'image/heic', heif: 'image/heif', avif: 'image/avif', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo', '3gp': 'video/3gpp',
};
const MIME_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/heic': 'heic', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' };

/* ---------- tiny helpers ---------- */
const $ = id => document.getElementById(id);
function h(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k.nodeType ? k : document.createTextNode(String(k)));
  return n;
}
const ICONS = {
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  play: '<path d="M8 5v14l11-7z"/>',
  star: '<path d="M12 3.4l2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.9-5.3 2.9 1.1-6L3.4 9.7l6-.8z"/>',
  heart: '<path d="M12 20.3S4 15.6 3 10.4C2.4 7.3 4.4 5 7 5c2 0 3.8 1.2 5 3.1C13.2 6.2 15 5 17 5c2.6 0 4.6 2.3 4 5.4-1 5.2-9 9.9-9 9.9z"/>',
  chev: '<path d="M9 5l7 7-7 7"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
};
function icon(name, size = 20, filled = false) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', size); s.setAttribute('height', size);
  s.setAttribute('fill', name === 'play' || filled ? 'currentColor' : 'none');
  s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2.2');
  s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = ICONS[name];
  return s;
}
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const fmtSize = b => b >= 1073741824 ? (b / 1073741824).toFixed(1) + ' GB' : b >= 1048576 ? (b / 1048576).toFixed(b >= 10485760 ? 0 : 1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
const fmtDur = s => { s = Math.round(s || 0); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const fmtDate = ms => ms ? new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
const normTag = s => String(s).replace(/,/g, ' ').replace(/^\s*#+/, '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 32);
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
const pref = {
  get(k, d) { try { const v = localStorage.getItem('shelf.' + k); return v == null ? d : v; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('shelf.' + k, v); } catch (e) { /* preferences are optional */ } },
};

let toastTimer = 0;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4200);
}

/* ---------- state ---------- */
const S = { mode: 'connecting', items: [], byId: new Map(), folders: [], fById: new Map(), inF: new Map(), ft: new Map(), scope: new Set(), folder: null, adding: null, stack: [], reorder: false, lift: null, rail: new Map(), meta: new Map(), q: '', type: 'all', tags: new Set(), anyTags: new Set(), notTags: new Set(), tagMode: 'all', untagged: false, select: false, picked: new Set(), viewing: null, viewList: [], usage: null, sort: 'added' };
let DB = null, viewerEd = null, viewerLast = null, sheetLast = null, sheetLocked = false, sheetAt = 0;
const tiles = new Map();

const COLL = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }); // one shared collator is far faster than localeCompare(…, options) on every comparison
const TK = new Map(); // entry id -> how long ago it was tagged, for the "Last tagged" sort (bigger = more recent)
const CMP = {
  added: (a, b) => b.added - a.added,
  taken: (a, b) => (b.taken || b.added) - (a.taken || a.added),
  name: (a, b) => COLL.compare(a.name, b.name),
  tagged: (a, b) => (TK.get(b.id) - TK.get(a.id)) || (b.added - a.added), // most recently tagged first; the longer since, the farther down
};
/* When an entry was last tagged: the later of its own tag change and its folders' tag changes (a folder's tags are the file's tags too).
   0 = it has tags from before Shelf kept track of this; -1 = it has no tags at all, so it is the longest ago there is. */
function tagKey(e) {
  if (!tagsOf(e).length) return -1;
  let t = e.tg || 0;
  for (const f of S.inF.get(e.id) || []) if (f.tags.length && (f.tg || 0) > t) t = f.tg;
  return t;
}
function resortFolders() {
  if (S.sort === 'tagged') for (const f of S.folders) TK.set(f.id, tagKey(f));
  S.folders.sort(CMP[S.sort]); S.fById = new Map(S.folders.map(f => [f.id, f]));
}
function resortItems() { // needs reindex() to have run: a file's folders count towards when it was tagged
  if (S.sort === 'tagged') for (const it of S.items) TK.set(it.id, tagKey(it));
  S.items.sort(CMP[S.sort]);
}
const retagItems = () => { if (S.sort === 'tagged') resortItems(); }; // call after tags (or folder tags) changed
function reindex() { // S.inF: file id -> the folders it is in, in the folder list's order (a file in no folder is not in the map). S.ft: file id -> the tags its folders give it.
  const m = new Map(), ft = new Map();
  for (const f of S.folders) {
    const tagged = f.tags.length > 0;
    for (const id of f.items) {
      const a = m.get(id); if (a) a.push(f); else m.set(id, [f]);
      if (tagged) { const g = ft.get(id); if (!g) ft.set(id, f.tags.slice()); else for (const t of f.tags) if (!g.includes(t)) g.push(t); }
    }
  }
  S.inF = m; S.ft = ft;
}
/* Everything an entry is tagged with. A file has its own tags and also the tags of every folder it is in (while it is in them); a folder has
   just its own. Nothing is written onto the file for this. Never change the list this returns: it can be the entry's own. */
function tagsOf(e) {
  const g = S.ft.get(e.id);
  if (!g) return e.tags;
  let out = null;
  for (const t of g) if (!e.tags.includes(t)) (out || (out = e.tags.slice())).push(t);
  return out || e.tags;
}
/* The tags a file gets only from its folders, with the folders they come from (what the viewer lists as "from folders"). */
function inheritedOf(it) {
  const m = new Map();
  for (const f of S.inF.get(it.id) || []) for (const t of f.tags) if (!it.tags.includes(t)) { const a = m.get(t); if (a) a.push(f.name); else m.set(t, [f.name]); }
  return [...m].map(([t, from]) => [t, from.join(', ')]).sort((a, b) => byRank([a[0], 1], [b[0], 1]));
}
function resort() { TK.clear(); resortFolders(); reindex(); resortItems(); S.byId = new Map(S.items.map(i => [i.id, i])); }

/* kind = 'file' counts the tags files have (their own and their folders'), 'folder' the tags on folders; no kind counts both. */
function tagCounts(kind) {
  const m = new Map();
  if (kind !== 'folder') for (const it of S.items) for (const t of tagsOf(it)) m.set(t, (m.get(t) || 0) + 1);
  if (kind !== 'file') for (const f of S.folders) for (const t of f.tags) m.set(t, (m.get(t) || 0) + 1);
  return m;
}
function useOf(tag) { // where a tag is used, in words
  let files = 0, folders = 0;
  for (const it of S.items) if (tagsOf(it).includes(tag)) files++; // including files that have it through a folder
  for (const f of S.folders) if (f.tags.includes(tag)) folders++;
  return { files, folders, total: files + folders, text: [files && plural(files, 'file'), folders && plural(folders, 'folder')].filter(Boolean).join(' and ') };
}
const byCount = (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]);

/* ---------- tag settings: a color, a star (show the color in the corner of files), a favorite (listed first) ---------- */
const PALETTE = ['#e5484d', '#f76808', '#f5c518', '#30a46c', '#12a594', '#3e63dd', '#8e4ec6', '#d6409f', '#8b8d98', '#7c5e3c'];
const isHex = c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
function inkFor(hex) { // black or white text, whichever reads better on this color
  const n = parseInt(hex.slice(1), 16), lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255) > 0.2 ? '#12151b' : '#ffffff';
}
function normMeta(x) {
  const name = x && typeof x.name === 'string' ? normTag(x.name) : '';
  if (!name) return null;
  const color = isHex(x.color) ? x.color.toLowerCase() : '';
  const m = { name, color, star: !!x.star && !!color, fav: !!x.fav };
  return m.color || m.fav ? m : null;
}
const tagColor = t => (S.meta.get(t) || {}).color || '';
const isStar = t => !!(S.meta.get(t) || {}).star;
const isFav = t => !!(S.meta.get(t) || {}).fav;
const colorClass = t => tagColor(t) ? ' has-color' : '';
const colorStyle = t => { const c = tagColor(t); return c ? `--tc:${c};--tci:${inkFor(c)}` : null; };
const byRank = (a, b) => (isFav(b[0]) - isFav(a[0])) || byCount(a, b); // favorites first, then the busiest tags
const heart = t => isFav(t) ? h('span', { class: 'fav', 'aria-label': 'favorite' }, icon('heart', 11, true)) : null;

/* ---------- the search box language ----------
   word        the name or a tag contains it        #word    a tag contains it (not the name)
   -word       leave out anything that matches      "a b"    a phrase with spaces
   a or b      either one will do                   Everything else must match: "x y z or w -v"
   means x AND y AND (z OR w) AND NOT v. Tapped tag chips are added on top of whatever is typed. */
function tokenize(q) {
  const out = [], re = /([-#]*)(?:["“”]([^"“”]*)(?:["“”]|$)|(\S+))/g;
  let m;
  while ((m = re.exec(q))) {
    const quoted = m[2] != null;
    let pre = m[1], text = (quoted ? m[2] : m[3]).trim();
    if (!quoted && !/[^-#]/.test(text)) { pre += text; text = ''; } // just "-" or "#" typed so far
    out.push({ pre, text, quoted, start: m.index, end: m.index + m[0].length });
  }
  return out;
}
const isOr = t => !t.quoted && !t.pre && (t.text.toLowerCase() === 'or' || t.text === '|');
function parseQuery(q) {
  const groups = [];
  let join = false; // the last thing seen was "or"
  for (const tk of tokenize(q)) {
    if (isOr(tk)) { join = groups.length > 0; continue; }
    const w = tk.text.toLowerCase();
    if (!w) continue;
    const term = { w, neg: tk.pre.includes('-'), tagOnly: tk.pre.includes('#') };
    if (join) groups[groups.length - 1].push(term); else groups.push([term]);
    join = false;
  }
  return groups;
}
const termHit = (it, name, t) => (!t.tagOnly && name.includes(t.w)) || tagsOf(it).some(g => g.includes(t.w));

/* What the filters start from: the files (or, in a folder, its files in the folder's own order). With the Loose files / In folders /
   Folders buttons on, it is just the kinds picked: loose = in no folder, in folders = in at least one, folders = the folders themselves.
   Folders come first. Never change the list this returns: when nothing narrows it, it is the library's own list. */
const NONE = new Set();
const scopeNow = () => (S.folder || S.adding) ? NONE : S.scope;
function pool() {
  const sc = scopeNow();
  if (S.folder) {
    const f = S.fById.get(S.folder), out = [];
    if (f) for (const id of f.items) { const it = S.byId.get(id); if (it) out.push(it); }
    return out;
  }
  const skip = S.adding && S.fById.get(S.adding) ? new Set(S.fById.get(S.adding).items) : null; // adding to a folder: files already in it are not offered
  const wantFiles = !sc.size || sc.has('loose') || sc.has('in');
  if (!sc.size && !skip) return S.items;
  const out = sc.has('folder') ? S.folders.slice() : [];
  if (wantFiles) for (const it of S.items) {
    if (skip && skip.has(it.id)) continue;
    if (sc.size && !(S.inF.has(it.id) ? sc.has('in') : sc.has('loose'))) continue;
    out.push(it);
  }
  return out;
}
const typeOk = e => e.kind === 'folder' ? e.items.some(id => (S.byId.get(id) || {}).kind === S.type) : e.kind === S.type; // a folder counts if it holds one
function railCounts(P) { // the tags in the pool and how many entries have each
  const m = new Map();
  for (const e of P) for (const t of tagsOf(e)) m.set(t, (m.get(t) || 0) + 1);
  return m;
}
function visible(P = pool()) {
  const groups = parseQuery(S.q), any = [...S.anyTags], none = [...S.notTags];
  return P.filter(it => {
    if (S.type !== 'all' && !typeOk(it)) return false;
    const tg = (S.untagged || S.tags.size || any.length || none.length) ? tagsOf(it) : null;
    if (S.untagged && tg.length) return false;
    for (const t of S.tags) if (!tg.includes(t)) return false;
    if (any.length && !any.some(t => tg.includes(t))) return false;
    for (const t of none) if (tg.includes(t)) return false;
    if (groups.length) {
      const name = it.name.toLowerCase();
      for (const g of groups) if (!g.some(t => termHit(it, name, t) !== t.neg)) return false;
    }
    return true;
  });
}

/* ---------- on-device database ---------- */
function openDB() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) { reject(new Error('no indexedDB')); return; }
    const r = indexedDB.open('shelf', 3);
    r.onupgradeneeded = () => { // version 1 had the first three stores; version 2 adds the tag settings, version 3 the folders. Nothing existing is touched.
      const d = r.result;
      if (!d.objectStoreNames.contains('items')) d.createObjectStore('items', { keyPath: 'id' }); // small records: name, tags, size, dates
      if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs');                    // the original files
      if (!d.objectStoreNames.contains('thumbs')) d.createObjectStore('thumbs');                  // small previews for the grid
      if (!d.objectStoreNames.contains('tags')) d.createObjectStore('tags', { keyPath: 'name' }); // per-tag color, star, favorite
      if (!d.objectStoreNames.contains('folders')) d.createObjectStore('folders', { keyPath: 'id' }); // name, tags and the files inside, in order
    };
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); resolve(r.result); };
    r.onerror = () => reject(r.error);
    r.onblocked = () => setTimeout(() => reject(new Error('blocked')), 10000); // an older copy of the app is still open; give it a moment to let go
  });
}
const req = r => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const dbGet = (store, key) => req(DB.transaction(store).objectStore(store).get(key));
const dbAll = store => req(DB.transaction(store).objectStore(store).getAll());
function txDone(t, fn) {
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('aborted'));
    fn(t);
  });
}
const plain = it => ({ ...it, tags: it.tags.slice() });
const putItems = items => txDone(DB.transaction('items', 'readwrite'), t => { const s = t.objectStore('items'); for (const it of items) s.put(plain(it)); });
const cleanName = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, 60);
const plainF = f => ({ id: f.id, name: f.name, tags: f.tags.slice(), items: f.items.slice(), added: f.added, tg: f.tg || 0 });
const putFolders = fs => txDone(DB.transaction('folders', 'readwrite'), t => { const s = t.objectStore('folders'); for (const f of fs) s.put(plainF(f)); });
/* Files, folders and tag settings change together (a rename touches all three), so they are saved in one go or not at all. */
const tagTx = (items, metaPut = [], metaDel = [], folders = []) => txDone(DB.transaction(['items', 'tags', 'folders'], 'readwrite'), t => {
  const si = t.objectStore('items'), st = t.objectStore('tags'), sf = t.objectStore('folders');
  for (const it of items) si.put(plain(it));
  for (const m of metaPut) st.put(m);
  for (const n of metaDel) st.delete(n);
  for (const f of folders) sf.put(plainF(f));
});

function normalize(x) {
  return {
    id: x.id, kind: x.kind || 'image', mime: x.mime || '', name: String(x.name || 'untitled'), size: x.size || 0,
    w: x.w || 0, h: x.h || 0, dur: x.dur || 0, tags: Array.isArray(x.tags) ? x.tags.map(String) : [],
    added: x.added || 0, taken: x.taken || 0, thumb: !!x.thumb, tf: x.tf || 0, // tf: how many times making a video's preview has failed
    tg: x.tg || 0, // when its tags last changed (0: before Shelf kept track)
  };
}

function normalizeFolder(x) {
  if (!x || typeof x.id !== 'string') return null;
  const tags = [...new Set((Array.isArray(x.tags) ? x.tags : []).filter(t => typeof t === 'string').map(normTag).filter(Boolean))];
  const items = [...new Set((Array.isArray(x.items) ? x.items : []).filter(i => typeof i === 'string'))];
  return { id: x.id, kind: 'folder', name: cleanName(x.name) || 'Folder', tags, items, added: x.added || 0, taken: x.added || 0, tg: x.tg || 0 };
}

async function setTags(id, tags) {
  const it = S.byId.get(id);
  if (!it) return;
  const prev = it.tags, prevTg = it.tg;
  it.tags = tags.slice();
  if (prev.length !== tags.length || prev.some((t, i) => t !== tags[i])) it.tg = Date.now();
  retagItems();
  render();
  try { await putItems([it]); }
  catch (e) { it.tags = prev; it.tg = prevTg; retagItems(); render(); toast("Couldn't save tags on this phone."); throw e; }
}

async function removeItems(ids) {
  for (let i = 0; i < ids.length; i += 40) {
    const part = ids.slice(i, i + 40), gone = new Set(part);
    const inside = S.folders.filter(f => f.items.some(id => gone.has(id))).map(f => ({ f, items: f.items.filter(id => !gone.has(id)) }));
    await txDone(DB.transaction(['items', 'blobs', 'thumbs', 'folders'], 'readwrite'), t => {
      for (const id of part) { t.objectStore('items').delete(id); t.objectStore('blobs').delete(id); t.objectStore('thumbs').delete(id); }
      for (const { f, items } of inside) t.objectStore('folders').put(plainF({ ...f, items }));
    });
    for (const { f, items } of inside) f.items = items;
    S.items = S.items.filter(it => !gone.has(it.id));
  }
  resort();
  settle();
}

/* Re-check selection, filters and the open viewer after the library changed. */
function settle() {
  const counts = tagCounts();
  for (const set of [S.tags, S.anyTags, S.notTags]) for (const t of [...set]) if (!counts.has(t)) set.delete(t);
  for (const id of [...S.picked]) if (!S.byId.has(id)) S.picked.delete(id);
  if (S.lift && !S.byId.has(S.lift)) S.lift = null;
  for (const [id, t] of tiles) if (!S.byId.has(id) && !S.fById.has(id)) { io.unobserve(t); thumbOut(t); tiles.delete(id); }
  if ((S.folder && !S.fById.has(S.folder)) || (S.adding && !S.fById.has(S.adding))) popView(); // the folder is gone: leave it
  render();
  if (S.viewing && !S.byId.has(S.viewing)) {
    const i = S.viewList.indexOf(S.viewing);
    const next = S.viewList.slice(i + 1).find(id => S.byId.has(id)) || S.viewList.slice(0, Math.max(i, 0)).reverse().find(id => S.byId.has(id));
    if (next) { S.viewing = next; showViewer(); } else closeViewer();
  }
  if (S.viewing && S.byId.has(S.viewing)) syncViewerTags();
}

async function init() {
  S.sort = ['added', 'taken', 'name', 'tagged'].includes(pref.get('sort', 'added')) ? pref.get('sort', 'added') : 'added';
  try {
    DB = await openDB();
    S.items = (await dbAll('items')).map(normalize);
    S.byId = new Map(S.items.map(i => [i.id, i]));
    S.folders = (await dbAll('folders')).map(normalizeFolder).filter(Boolean);
    for (const f of S.folders) f.items = f.items.filter(id => S.byId.has(id)); // a file that is gone is not in any folder
    S.meta = new Map((await dbAll('tags')).map(normMeta).filter(Boolean).map(m => [m.name, m]));
    resort();
    S.mode = 'ready';
  } catch (e) { S.mode = 'unavailable'; }
  render();
  installNote();
  refreshUsage();
  if (S.mode === 'ready') healPreviews();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('./sw.js').catch(() => { /* works without offline support too */ });
}

const libBytes = () => S.items.reduce((a, i) => a + (i.size || 0), 0);
async function refreshUsage() {
  try {
    if (!navigator.storage || !navigator.storage.estimate) return;
    const e = await navigator.storage.estimate();
    S.usage = { bytes: e.usage || 0, quota: e.quota || 0 };
    renderStore();
  } catch (e) { /* the meter is optional */ }
}
function askPersist() { try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) { /* optional */ } }

/* ---------- adding files ---------- */
function classify(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  let mime = file.type || EXT_MIME[ext] || '';
  if (!/^(image|video)\//.test(mime)) mime = EXT_MIME[ext] || '';
  if (!mime) return { problem: 'not a photo or video' };
  if (!file.size) return { problem: 'empty file' };
  return { kind: mime === 'image/gif' ? 'gif' : mime.startsWith('video/') ? 'video' : 'image', mime };
}

function drawThumb(src, w, h) {
  return new Promise((resolve, reject) => {
    const s = Math.min(1, 360 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(src, 0, 0, c.width, c.height);
    c.toBlob(b => b ? resolve(b) : reject(new Error('thumb')), 'image/jpeg', 0.76);
  });
}
async function imageThumb(file) {
  let src, w, h, done = () => {};
  try {
    const bmp = await createImageBitmap(file);
    src = bmp; w = bmp.width; h = bmp.height; done = () => { if (bmp.close) bmp.close(); };
  } catch (e) {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    await img.decode();
    src = img; w = img.naturalWidth; h = img.naturalHeight; done = () => URL.revokeObjectURL(url);
  }
  try { return { blob: await drawThumb(src, w, h), w, h, dur: 0 }; } finally { done(); }
}
/* A preview frame and the size and length of a video, from a hidden player. It never waits for the whole file:
   it asks for the metadata, seeks a little way in, and draws the first frame that is ready. If the browser is
   slow to produce a frame, a muted play() is tried to wake it. Gives up after 10 seconds with no preview. */
function videoThumb(file) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    const out = { blob: null, w: 0, h: 0, dur: 0 };
    let finished = false, sought = false, kick = 0;
    const finish = () => { if (finished) return; finished = true; clearTimeout(timer); clearTimeout(kick); URL.revokeObjectURL(url); try { v.pause(); } catch (e) { /* ignore */ } v.removeAttribute('src'); try { v.load(); } catch (e) { /* ignore */ } resolve(out); };
    const timer = setTimeout(finish, 10000);
    v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'metadata';
    v.addEventListener('error', finish);
    const grab = async () => { // the first moment a frame is really there
      if (finished || !sought || v.readyState < 2 || !v.videoWidth) return;
      finished = true; // no second grab while the picture is being drawn
      try { out.blob = await drawThumb(v, v.videoWidth, v.videoHeight); } catch (e) { /* keep going without a preview */ }
      finished = false; finish();
    };
    v.addEventListener('loadedmetadata', () => {
      out.w = v.videoWidth; out.h = v.videoHeight; out.dur = isFinite(v.duration) ? v.duration : 0;
      sought = true;
      try { v.currentTime = Math.min(0.5, (out.dur || 0) / 4); } catch (e) { /* the first frame will do */ }
      kick = setTimeout(() => { if (!finished && v.readyState < 2) { const p = v.play(); if (p && p.catch) p.catch(() => {}); } }, 2500);
    }, { once: true });
    for (const ev of ['seeked', 'loadeddata', 'canplay', 'timeupdate']) v.addEventListener(ev, grab);
    v.src = url;
  });
}

async function addFile(file, tags, stamp) {
  const c = classify(file);
  if (!c.kind) throw Object.assign(new Error('format'), { code: 'format' });
  let t = { blob: null, w: 0, h: 0, dur: 0 };
  if (c.kind !== 'video') { try { t = await imageThumb(file); } catch (e) { /* no preview; the grid shows a placeholder */ } } // a video's preview is made after it is saved, so adding is only as slow as saving
  const id = newId();
  const blob = file.type === c.mime ? file : file.slice(0, file.size, c.mime);
  const item = { id, kind: c.kind, mime: c.mime, name: (file.name || 'untitled').slice(0, 160), size: file.size, w: t.w, h: t.h, dur: t.dur || 0, tags: tags.slice(), added: stamp, taken: file.lastModified || stamp, thumb: !!t.blob, tg: tags.length ? Date.now() : 0 };
  await txDone(DB.transaction(['items', 'blobs', 'thumbs'], 'readwrite'), tr => {
    tr.objectStore('blobs').put(blob, id);
    if (t.blob) tr.objectStore('thumbs').put(t.blob, id);
    tr.objectStore('items').put(item);
  });
  S.items.push(item);
  if (c.kind === 'video') queuePreviews([id]);
  return id;
}

/* ---------- video previews, made one at a time in the background ----------
   Saving a video only has to write it; the preview frame, size and length are filled in afterwards (and retried at
   startup for any video that is still missing one, up to twice, so a video this phone cannot decode is not tried forever). */
const prev = { ids: [], busy: false, hold: 0, fails: 0 };
const previewsLeft = () => prev.ids.length + (prev.busy ? 1 : 0);
function queuePreviews(ids) {
  for (const id of ids) if (!prev.ids.includes(id)) prev.ids.push(id);
  if (!prev.hold) pumpPreviews();
}
async function pumpPreviews() {
  if (prev.busy) return;
  prev.busy = true;
  try {
    while (prev.ids.length && !prev.hold) {
      renderCount();
      const id = prev.ids.shift(), it = S.byId.get(id);
      if (it && it.kind === 'video' && !it.thumb) {
        if (await makePreview(it)) prev.fails = 0;
        else if (++prev.fails >= 3) { prev.ids.length = 0; prev.fails = 0; } // three in a row: this phone probably cannot make them, so stop for now
      }
      await new Promise(r => setTimeout(r, 40)); // let the app breathe between videos
    }
  } finally { prev.busy = false; renderCount(); }
}
async function makePreview(it) {
  let blob = null, t = { blob: null, w: 0, h: 0, dur: 0 };
  try { blob = await dbGet('blobs', it.id); } catch (e) { return true; }
  if (!blob) return true;
  try { t = await videoThumb(blob); } catch (e) { /* counts as a failure below */ }
  const patch = { w: t.w, h: t.h, dur: t.dur, thumb: !!t.blob };
  let saved = false;
  try {
    await txDone(DB.transaction(['items', 'thumbs'], 'readwrite'), tr => {
      const g = tr.objectStore('items').get(it.id);
      g.onsuccess = () => { // change only these fields of what is stored now (tags may have changed meanwhile), and only if the file still exists
        const row = g.result;
        if (!row) return;
        Object.assign(row, { w: t.w || row.w, h: t.h || row.h, dur: t.dur || row.dur, thumb: !!t.blob, tf: t.blob ? 0 : (row.tf || 0) + 1 });
        tr.objectStore('items').put(row);
        if (t.blob) tr.objectStore('thumbs').put(t.blob, it.id);
        saved = true;
      };
    });
  } catch (e) { return true; }
  const cur = S.byId.get(it.id);
  if (!saved || !cur) return true;
  Object.assign(cur, { w: patch.w || cur.w, h: patch.h || cur.h, dur: patch.dur || cur.dur, thumb: patch.thumb, tf: patch.thumb ? 0 : (cur.tf || 0) + 1 });
  const tile = tiles.get(cur.id); // the tile was drawn with a placeholder: let it be drawn again with the preview
  if (tile) { io.unobserve(tile); thumbOut(tile); tiles.delete(cur.id); }
  if (S.mode === 'ready') layoutGrid();
  return patch.thumb;
}
const holdPreviews = on => { prev.hold += on ? 1 : -1; if (!prev.hold) pumpPreviews(); };
function healPreviews() { // videos saved without a preview (the app was closed, or it failed once): try again
  const need = S.items.filter(i => i.kind === 'video' && !i.thumb && (i.tf || 0) < 2).map(i => i.id);
  if (need.length) setTimeout(() => queuePreviews(need), 2000);
}

function explain(e) {
  if (e && e.code === 'format') return "isn't a photo or video.";
  if (e && e.name === 'QuotaExceededError') return "didn't fit. This phone has no more space available for the app.";
  return "couldn't be saved. Try again.";
}

/* ---------- tag editor (viewer and sheets) ---------- */
function TagEditor({ tags = [], onChange = () => {}, placeholder = 'Add a tag', commitOnBlur = false, kind = 'file' }) {
  let list = tags.slice(), inh = []; // inh: [tag, folder names] the item gets from its folders: shown after its own, not editable here
  const chips = h('div', { class: 'ed-chips' });
  const input = h('input', { class: 'ed-input', type: 'text', placeholder, enterkeyhint: 'done', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', maxlength: '40', 'aria-label': 'Add a tag' });
  const sugg = h('div', { class: 'ed-sugg', role: 'group', 'aria-label': 'Suggested tags' });
  const addBtn = h('button', { class: 'ed-add', type: 'button', onclick: () => { commit(); input.focus(); } }, 'Add');
  function paint() {
    chips.replaceChildren(...list.map(t => h('span', { class: 'tag fixed' + colorClass(t), style: colorStyle(t) }, t, heart(t),
      h('button', { class: 'x', type: 'button', 'aria-label': 'Remove tag ' + t, onclick: () => { list = list.filter(x => x !== t); paint(); onChange(list.slice()); } }, icon('close', 12)))));
    chips.append(...inh.map(([t, from]) => h('span', { class: 'tag fixed from' + colorClass(t), style: colorStyle(t), title: 'From the folder ' + from, 'aria-label': `${t}, from the folder ${from}` }, icon('folder', 12), t, heart(t))));
    if (!list.length && !inh.length) chips.append(h('span', { class: 'hint' }, 'No tags yet'));
    const q = normTag(input.value);
    const opts = [...tagCounts(kind)].filter(([t]) => !list.includes(t) && !inh.some(x => x[0] === t) && (!q || t.includes(q))).sort(byRank).slice(0, 10); // favorites first; files and folders suggest their own tags
    sugg.replaceChildren(...opts.map(([t]) => h('button', { class: 'tag sug' + colorClass(t), style: colorStyle(t), type: 'button', onpointerdown: e => e.preventDefault(), onmousedown: e => e.preventDefault(), onclick: () => add(t) }, '+ ' + t, heart(t))));
  }
  function add(raw) {
    let changed = false;
    for (const piece of String(raw).split(',')) {
      const t = normTag(piece);
      if (t && !list.includes(t)) { list.push(t); changed = true; }
    }
    input.value = '';
    paint();
    if (changed) onChange(list.slice());
  }
  function commit() { if (input.value.trim()) add(input.value); }
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); commit(); }
    else if (e.key === 'Backspace' && !input.value && list.length) { list.pop(); paint(); onChange(list.slice()); }
  });
  input.addEventListener('input', () => { if (input.value.includes(',')) commit(); else paint(); });
  if (commitOnBlur) input.addEventListener('blur', commit);
  paint();
  return {
    el: h('div', { class: 'ed' }, chips, h('div', { class: 'ed-row' }, input, addBtn), sugg),
    getTags: () => list.slice(),
    setTags: t => { list = t.slice(); paint(); },
    setInherited: l => { inh = l; paint(); },
    commit, focus: () => input.focus(),
  };
}

/* ---------- sheets ---------- */
let sheetDone = null; // something a sheet needs to tidy up when it is closed or replaced (the folder picker lets go of its pictures)
function openSheet(title, body) {
  if (sheetDone) { const d = sheetDone; sheetDone = null; d(); }
  const sc = $('scrim');
  if (sc.hidden) { sheetLast = document.activeElement; sheetAt = Date.now(); }
  $('sheet').replaceChildren(
    h('div', { class: 'sheet-head' }, h('h2', null, title), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: () => closeSheet() }, icon('close', 22))),
    ...body.flat().filter(n => n != null && n !== false)); // a skipped part must not show up as the word "null"
  sc.hidden = false;
}
function closeSheet(force) {
  if (sheetLocked && !force) return;
  sheetLocked = false;
  if (sheetDone) { const d = sheetDone; sheetDone = null; d(); }
  $('scrim').hidden = true;
  $('sheet').replaceChildren();
  if (sheetLast && sheetLast.focus && document.contains(sheetLast)) sheetLast.focus();
}
// a sheet that opens under a pressed finger (press and hold on a tag) must not be closed by that finger lifting
$('scrim').addEventListener('click', e => { if (e.target === $('scrim') && Date.now() - sheetAt > 450) closeSheet(); });

function openImport(files) {
  const rows = files.map(f => ({ f, c: classify(f) }));
  const good = rows.filter(r => r.c.kind), bad = rows.filter(r => !r.c.kind);
  if (!good.length) { toast("Those files aren't photos or videos."); return; }
  const n = { image: 0, gif: 0, video: 0 };
  for (const r of good) n[r.c.kind]++;
  const parts = [n.image && plural(n.image, 'photo'), n.gif && plural(n.gif, 'GIF'), n.video && plural(n.video, 'video')].filter(Boolean);
  const ed = TagEditor({ placeholder: 'Type a tag, press Enter' });
  const into = S.folder ? S.fById.get(S.folder) : null; // added from inside a folder: the new files go in it too
  openSheet('Add to shelf', [
    h('p', { class: 'lede' }, parts.join(' · ')),
    into ? h('p', { class: 'small' }, `They will also be put in the folder “${into.name}”.`) : null,
    bad.length ? h('p', { class: 'warn' }, `Skipping ${bad.length}: ` + bad.slice(0, 3).map(r => `${r.f.name} (${r.c.problem})`).join(', ') + (bad.length > 3 ? ' and more' : '')) : null,
    h('div', { class: 'lab' }, 'Tags for all of them'),
    ed.el,
    h('div', { class: 'row' },
      h('button', { class: 'btn', type: 'button', onclick: () => closeSheet() }, 'Cancel'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => { ed.commit(); runImport(good.map(r => r.f), bad, ed.getTags(), into && into.id); } }, 'Add ' + good.length)),
  ]);
}

async function runImport(files, skipped, tags, folderId) {
  sheetLocked = true;
  const fill = h('i');
  const line = h('p', { class: 'lede' });
  const fails = h('ul', { class: 'fails' });
  const done = h('button', { class: 'btn primary', type: 'button', hidden: true, onclick: () => closeSheet(true) }, 'Done');
  for (const r of skipped) fails.append(h('li', null, h('b', null, r.f.name), ' was skipped: ' + r.c.problem + '.'));
  openSheet('Adding files', [line, h('div', { class: 'prog' }, fill), fails, h('div', { class: 'row' }, done)]);
  askPersist();
  holdPreviews(true); // previews wait until everything is saved
  const base = Date.now();
  let ok = 0;
  const made = [];
  for (let i = 0; i < files.length; i++) {
    line.textContent = `Adding ${i + 1} of ${files.length}: ${files[i].name} · ${fmtSize(files[i].size)}`;
    fill.style.width = Math.round(i / files.length * 100) + '%';
    try { made.push(await addFile(files[i], tags, base + files.length - i)); ok++; }
    catch (e) {
      fails.append(h('li', null, h('b', null, files[i].name), ' ' + explain(e)));
      if (e && e.name === 'QuotaExceededError') break;
    }
    if (i % 8 === 7) await new Promise(r => setTimeout(r, 0));
  }
  fill.style.width = '100%';
  line.textContent = ok === files.length ? `Added ${plural(ok, 'file')}.` : `Added ${ok} of ${files.length}.`;
  resort();
  const into = folderId && S.fById.get(folderId);
  if (into && made.length) {
    try { await addToFolder(into, made); line.textContent += ` They are in “${into.name}”.`; }
    catch (e) { fails.append(h('li', null, `The new files are on the shelf, but couldn't be put in “${into.name}”. Use Add from shelf.`)); }
  }
  const vids = made.filter(id => (S.byId.get(id) || {}).kind === 'video').length;
  if (vids) line.textContent += ` Previews for ${plural(vids, 'video')} are made in the background.`;
  done.hidden = false; sheetLocked = false;
  settle(); refreshUsage();
  holdPreviews(false);
}

function openBulkTag() {
  const items = [...S.picked].map(id => S.byId.get(id)).filter(Boolean);
  if (!items.length) return;
  const ed = TagEditor({ placeholder: 'Tag to add to all' });
  const have = new Map();
  for (const it of items) for (const t of it.tags) have.set(t, (have.get(t) || 0) + 1);
  const drop = new Set();
  const go = h('button', { class: 'btn primary', type: 'button', onclick: apply }, 'Apply');
  async function apply() {
    ed.commit();
    const add = ed.getTags();
    if (!add.length && !drop.size) { closeSheet(); return; }
    sheetLocked = true; go.disabled = true; go.textContent = 'Saving…';
    const changed = [];
    for (const it of items) {
      const next = [...new Set([...it.tags.filter(t => !drop.has(t)), ...add])];
      if (next.length === it.tags.length && next.every((t, i) => t === it.tags[i])) continue;
      it.tags = next; it.tg = Date.now(); changed.push(it);
    }
    try { await putItems(changed); retagItems(); toast(`Updated ${plural(changed.length, 'item')}.`); setSelect(false); }
    catch (e) { toast("Couldn't save tags on this phone."); }
    sheetLocked = false; closeSheet(true); settle();
  }
  openSheet(`Tag ${plural(items.length, 'item')}`, [
    h('section', null, h('div', { class: 'lab' }, 'Add to all'), ed.el),
    items.some(it => inheritedOf(it).length) ? h('p', { class: 'small' }, "Some of these also have tags from their folders. Those are not listed here: change them on the folder.") : null,
    have.size ? h('section', null, h('div', { class: 'lab' }, 'Already on these, tap to remove'),
      h('div', { class: 'ed-chips' }, [...have].sort(byRank).map(([t, c]) => h('button', {
        class: 'tag' + colorClass(t), style: colorStyle(t), type: 'button', 'aria-pressed': 'false',
        onclick: e => { const b = e.currentTarget; if (drop.has(t)) drop.delete(t); else drop.add(t); b.classList.toggle('strike', drop.has(t)); },
      }, t, heart(t), h('b', null, c))))) : null,
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => closeSheet() }, 'Cancel'), go),
  ]);
}

function confirmDelete(ids) {
  const items = ids.map(id => S.byId.get(id)).filter(Boolean);
  if (!items.length) return;
  const go = h('button', { class: 'btn danger', type: 'button', onclick: run }, 'Delete');
  async function run() {
    sheetLocked = true; go.disabled = true; go.textContent = 'Deleting…';
    let failed = false;
    try { await removeItems(items.map(i => i.id)); } catch (e) { failed = true; }
    sheetLocked = false; closeSheet(true);
    if (failed) { toast("Couldn't delete everything. Try again."); resort(); settle(); }
    else if (S.select) setSelect(false);
    refreshUsage();
  }
  openSheet(`Delete ${plural(items.length, 'file')}?`, [
    h('p', { class: 'lede' }, 'They are removed from this phone for good. This cannot be undone.'),
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => closeSheet() }, 'Cancel'), go),
  ]);
}

/* ---------- managing tags: rename, delete, color, star, favorite ---------- */
async function saveMeta(tag, patch) {
  const cur = S.meta.get(tag) || { name: tag, color: '', star: false, fav: false };
  const next = { ...cur, ...patch, name: tag };
  if (!next.color) next.star = false; // a star needs a color to show
  const empty = !next.color && !next.fav;
  try { await (empty ? tagTx([], [], [tag]) : tagTx([], [next], [])); }
  catch (e) { toast("Couldn't save that on this phone."); return false; }
  if (empty) S.meta.delete(tag); else S.meta.set(tag, next);
  render();
  return true;
}
function nextColor(tag) { // a color no other tag uses yet, so starred tags look different from each other
  const used = new Set([...S.meta.values()].filter(m => m.name !== tag).map(m => m.color));
  return PALETTE.find(c => !used.has(c)) || PALETTE[[...tag].reduce((a, ch) => a + ch.charCodeAt(0), 0) % PALETTE.length];
}
const toggleStar = tag => isStar(tag) ? saveMeta(tag, { star: false }) : saveMeta(tag, { star: true, color: tagColor(tag) || nextColor(tag) });
const toggleFav = tag => saveMeta(tag, { fav: !isFav(tag) });

/* Rename a tag on every file that has it. If the new name is already a tag, the two are merged. Returns the new name, or null. */
async function renameTag(old, raw) {
  const nn = normTag(raw);
  if (!nn) { toast('Give the tag a name.'); return null; }
  if (nn === old) return old;
  const merging = tagCounts().has(nn), om = S.meta.get(old), tm = S.meta.get(nn);
  const a = tm || {}, b = om || {}; // when two tags merge, the one already called the new name has the say, and gaps are filled from the other
  const keep = merging
    ? normMeta({ name: nn, color: a.color || b.color, star: a.star || b.star, fav: a.fav || b.fav })
    : (om ? { ...om, name: nn } : tm); // the look the new name ends up with
  const swap = tags => [...new Set(tags.map(t => t === old ? nn : t))];
  const changed = S.items.filter(it => it.tags.includes(old)).map(it => ({ it, next: swap(it.tags) }));
  const changedF = S.folders.filter(f => f.tags.includes(old)).map(f => ({ f, next: swap(f.tags) }));
  try { await tagTx(changed.map(c => ({ ...c.it, tags: c.next })), keep ? [keep] : [], [old], changedF.map(c => ({ ...c.f, tags: c.next }))); }
  catch (e) { toast("Couldn't rename that on this phone."); return null; }
  for (const c of changed) c.it.tags = c.next;
  for (const c of changedF) c.f.tags = c.next;
  S.meta.delete(old); if (keep) S.meta.set(nn, keep);
  for (const set of [S.tags, S.anyTags, S.notTags]) if (set.delete(old)) set.add(nn);
  reindex(); // folder tags changed
  settle();
  return nn;
}
/* Take a tag off every file and folder. Returns how many had it, or false if it could not be saved. */
async function deleteTag(tag) {
  const hit = S.items.filter(it => it.tags.includes(tag)), hitF = S.folders.filter(f => f.tags.includes(tag));
  try { await tagTx(hit.map(it => ({ ...it, tags: it.tags.filter(t => t !== tag) })), [], [tag], hitF.map(f => ({ ...f, tags: f.tags.filter(t => t !== tag) }))); }
  catch (e) { toast("Couldn't delete that on this phone."); return false; }
  for (const it of hit) it.tags = it.tags.filter(t => t !== tag);
  for (const f of hitF) f.tags = f.tags.filter(t => t !== tag);
  S.meta.delete(tag);
  for (const set of [S.tags, S.anyTags, S.notTags]) set.delete(tag);
  resortFolders(); reindex(); retagItems(); // folder tags changed (and some files may have none left)
  settle();
  return hit.length + hitF.length;
}

function openTags(filter = '') {
  const search = h('input', { class: 'ed-input', type: 'search', placeholder: 'Find a tag', value: filter, autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': 'Find a tag' });
  const list = h('div', { class: 'tlist' });
  function paint() {
    const q = normTag(search.value);
    const rows = [...tagCounts()].filter(([t]) => !q || t.includes(q)).sort(byRank);
    list.replaceChildren(...rows.map(([t, n]) => h('div', { class: 'trow' },
      h('button', { class: 'tmain', type: 'button', onclick: () => openTagEditor(t, true) },
        h('span', { class: 'tdot' + colorClass(t), style: colorStyle(t) }), h('span', { class: 'tname' }, t), h('span', { class: 'tcount' }, n), icon('chev', 16)),
      h('button', { class: 'tbtn star', style: colorStyle(t), type: 'button', 'aria-pressed': String(isStar(t)), 'aria-label': (isStar(t) ? 'Unstar ' : 'Star ') + t, onclick: async () => { await toggleStar(t); paint(); } }, icon('star', 22, isStar(t))),
      h('button', { class: 'tbtn heart', type: 'button', 'aria-pressed': String(isFav(t)), 'aria-label': (isFav(t) ? 'Unfavorite ' : 'Favorite ') + t, onclick: async () => { await toggleFav(t); paint(); } }, icon('heart', 22, isFav(t))))));
    if (!rows.length) list.append(h('p', { class: 'small' }, q ? 'No tag matches that.' : 'No tags yet. Tags you add to files show up here.'));
  }
  search.addEventListener('input', paint);
  openSheet('Tags', [
    h('p', { class: 'lede' }, `${plural(tagCounts().size, 'tag')}. Tap a name to rename, recolor or delete it. The star puts its color in the corner of files, the heart lists it first.`),
    tagCounts().size > 7 ? search : null,
    list,
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => closeSheet() }, 'Done')),
  ]);
  paint();
}

function openTagEditor(tag, fromList) {
  const use = useOf(tag), n = use.total;
  const m = S.meta.get(tag) || { color: '', star: false, fav: false };
  const input = h('input', { class: 'ed-input', type: 'text', value: tag, maxlength: '32', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done', 'aria-label': 'Tag name' });
  const rename = h('button', { class: 'btn', type: 'button', onclick: doRename }, 'Rename');
  const sync = () => { const v = normTag(input.value); rename.disabled = !v || v === tag; };
  input.addEventListener('input', sync);
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); if (!rename.disabled) doRename(); } });
  sync();
  async function doRename() {
    const nn = normTag(input.value);
    if (!nn || nn === tag) return;
    if (tagCounts().has(nn)) { confirmMerge(tag, nn, fromList); return; }
    const done = await renameTag(tag, input.value);
    if (done) { toast(`Renamed to “${done}”.`); openTagEditor(done, fromList); }
  }
  const pick = async c => { if (await saveMeta(tag, { color: c })) openTagEditor(tag, fromList); };
  const custom = !!m.color && !PALETTE.includes(m.color);
  const swatch = c => h('button', { class: 'swatch', type: 'button', style: `--c:${c};--ci:${inkFor(c)}`, 'aria-label': 'Color ' + c, 'aria-pressed': String(m.color === c), onclick: () => pick(c) }, icon('check', 16));
  const colors = h('div', { class: 'swatches' },
    h('button', { class: 'swatch none', type: 'button', 'aria-label': m.star ? 'No color (turn the star off first)' : 'No color', 'aria-pressed': String(!m.color), disabled: m.star, onclick: () => pick('') }, icon('check', 16)),
    PALETTE.map(swatch),
    h('label', { class: 'swatch custom' + (custom ? ' on' : ''), style: custom ? `--c:${m.color};--ci:${inkFor(m.color)}` : null },
      h('input', { type: 'color', value: m.color || '#3e63dd', 'aria-label': 'Pick any color', onchange: e => pick(e.target.value.toLowerCase()) }), icon('check', 16)));
  const toggle = (label, desc, on, fn) => h('div', { class: 'srow' },
    h('div', null, h('b', null, label), h('p', { class: 'small' }, desc)),
    h('button', { class: 'sw', type: 'button', role: 'switch', 'aria-checked': String(on), 'aria-label': label, onclick: async () => { await fn(); openTagEditor(tag, fromList); } }));
  openSheet('Edit tag', [
    h('div', { class: 'tprev' }, h('span', { class: 'tag' + colorClass(tag), style: colorStyle(tag) }, tag), h('span', { class: 'small' }, n ? 'On ' + use.text : 'Not on any file right now')),
    h('section', null, h('div', { class: 'lab' }, 'Name'), h('div', { class: 'ed-row' }, input, rename)),
    h('section', null, h('div', { class: 'lab' }, 'Color'), colors),
    h('section', null,
      toggle('Star', "Show this tag's color in the corner of every file that has it.", m.star, () => toggleStar(tag)),
      toggle('Favorite', 'List this tag first in suggestions and in the filter row.', m.fav, () => toggleFav(tag))),
    h('div', { class: 'row' },
      h('button', { class: 'btn danger-o', type: 'button', onclick: () => confirmDeleteTag(tag, fromList) }, 'Delete tag'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => fromList ? openTags() : closeSheet() }, fromList ? 'Back' : 'Done')),
  ]);
}

function confirmDeleteTag(tag, fromList) {
  const use = useOf(tag), n = use.total;
  const go = h('button', { class: 'btn danger', type: 'button', onclick: run }, 'Delete tag');
  async function run() {
    sheetLocked = true; go.disabled = true; go.textContent = 'Deleting…';
    const done = await deleteTag(tag);
    sheetLocked = false;
    if (done === false) { openTagEditor(tag, fromList); return; }
    toast(`Deleted the tag “${tag}”.`);
    if (fromList) openTags(); else closeSheet(true);
  }
  openSheet(`Delete “${tag}”?`, [
    h('p', { class: 'lede' }, n ? `It will be taken off ${use.text}. The ${use.folders ? 'files and folders' : 'files'} stay on the shelf.` : 'No file has it right now. Its color, star and heart are forgotten.'),
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => openTagEditor(tag, fromList) }, 'Cancel'), go),
  ]);
}

function confirmMerge(old, nn, fromList) {
  const a = useOf(old).text, b = useOf(nn).text;
  const go = h('button', { class: 'btn primary', type: 'button', onclick: run }, 'Merge');
  async function run() {
    sheetLocked = true; go.disabled = true; go.textContent = 'Merging…';
    const done = await renameTag(old, nn);
    sheetLocked = false;
    if (done) { toast(`Merged into “${done}”.`); openTagEditor(done, fromList); } else openTagEditor(old, fromList);
  }
  openSheet('Merge tags?', [
    h('p', { class: 'lede' }, `“${nn}” is already a tag on ${b}. Merging renames “${old}” to “${nn}” on ${a}. A file that has both keeps just one.`),
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => openTagEditor(old, fromList) }, 'Cancel'), go),
  ]);
}

/* ---------- folders ----------
   A folder has a name, its own tags, and holds files in an order you choose. A file can be in any number of folders.
   Files in folders still show in the main grid; the Folders button on the filter row shows the folders themselves. */
function afterFolders() {
  resortFolders(); reindex(); retagItems(); settle();
  if (S.viewing) renderViewerFolders(S.viewing);
}
async function saveFolder(f, patch) { // write first, then change what is on screen: a failure changes nothing
  await putFolders([{ ...f, ...patch }]);
  Object.assign(f, patch);
  afterFolders();
}
async function createFolder(name, tags = []) {
  const now = Date.now();
  const f = { id: newId(), kind: 'folder', name: cleanName(name) || 'Folder', tags: tags.slice(), items: [], added: now, taken: now, tg: tags.length ? now : 0 };
  await putFolders([f]);
  S.folders.push(f);
  afterFolders();
  return f;
}
/* New files go to the end of the folder, in the order given. Returns how many were new to it. */
async function addToFolder(f, ids) {
  const have = new Set(f.items), add = [];
  for (const id of ids) if (S.byId.has(id) && !have.has(id)) { have.add(id); add.push(id); }
  if (!add.length) return 0;
  const items = f.items.concat(add);
  const gain = f.tags.length ? add.map(id => S.byId.get(id)).filter(it => f.tags.some(t => !tagsOf(it).includes(t))) : []; // files that get a tag from this folder were just tagged
  if (gain.length) {
    const now = Date.now();
    await tagTx(gain.map(it => ({ ...it, tg: now })), [], [], [{ ...f, items }]); // together, or not at all
    for (const it of gain) it.tg = now;
    f.items = items; afterFolders();
  } else await saveFolder(f, { items });
  return add.length;
}
async function removeFromFolder(f, ids) {
  const gone = new Set(ids), left = f.items.filter(id => !gone.has(id)), n = f.items.length - left.length;
  if (n) await saveFolder(f, { items: left });
  return n;
}
/* Put a file where another one is (to = that place in the folder). Returns whether anything moved. */
async function moveInFolder(f, id, to) {
  const from = f.items.indexOf(id);
  if (from < 0 || to < 0 || to >= f.items.length || from === to) return false;
  const items = f.items.slice();
  items.splice(from, 1); items.splice(to, 0, id);
  await saveFolder(f, { items });
  return true;
}
const ARRANGE = {
  name: ['A to Z', (a, b) => CMP.name(a, b)],
  oldest: ['Oldest first', (a, b) => (a.taken || a.added) - (b.taken || b.added)],
  newest: ['Newest first', (a, b) => (b.taken || b.added) - (a.taken || a.added)],
  reverse: ['Reverse', null],
};
async function arrangeFolder(f, how) {
  const files = f.items.map(id => S.byId.get(id)).filter(Boolean);
  if (how === 'reverse') files.reverse(); else files.sort(ARRANGE[how][1]);
  await saveFolder(f, { items: files.map(it => it.id) });
}
async function deleteFolder(f) {
  await txDone(DB.transaction('folders', 'readwrite'), t => { t.objectStore('folders').delete(f.id); });
  S.folders = S.folders.filter(x => x !== f);
  afterFolders(); // settle() leaves the folder if it was open
}

/* Going into a folder (or into "add files to a folder") is a step forward: the search, filters and scroll place you left are put back on the way out. */
const hasFilters = () => !!(S.q.trim() || S.type !== 'all' || S.tags.size || S.anyTags.size || S.notTags.size || S.untagged);
function pushView() {
  S.stack.push({ q: S.q, type: S.type, tags: new Set(S.tags), any: new Set(S.anyTags), none: new Set(S.notTags), mode: S.tagMode, untagged: S.untagged, scope: new Set(S.scope), folder: S.folder, adding: S.adding, y: window.scrollY });
  S.q = ''; $('q').value = ''; S.type = 'all'; S.tags = new Set(); S.anyTags = new Set(); S.notTags = new Set(); S.untagged = false;
  S.select = false; S.picked.clear(); S.reorder = false; S.lift = null;
}
function popView() {
  const v = S.stack.pop();
  S.select = false; S.picked.clear(); S.reorder = false; S.lift = null;
  if (v) {
    S.q = v.q; $('q').value = v.q; S.type = v.type; S.tags = v.tags; S.anyTags = v.any; S.notTags = v.none; S.tagMode = v.mode; S.untagged = v.untagged; S.scope = v.scope; S.folder = v.folder; S.adding = v.adding;
    if (S.folder && !S.fById.has(S.folder)) S.folder = null;
  } else { S.folder = null; S.adding = null; }
  S.select = !!S.adding;
  render();
  if (v) { window.scrollTo(0, v.y); layoutGrid(); }
}
function openFolder(id) {
  if (!S.fById.has(id)) return;
  pushView();
  S.folder = id;
  window.scrollTo(0, 0);
  render();
}
function beginAdding(id) {
  if (!S.fById.has(id)) return;
  pushView();
  S.folder = null; S.adding = id; S.select = true;
  window.scrollTo(0, 0);
  render();
}
async function finishAdding() {
  const f = S.fById.get(S.adding);
  if (!f || !S.picked.size) return;
  try {
    const n = await addToFolder(f, [...S.picked]); // in the order they were tapped
    popView();
    toast(n ? `Added ${plural(n, 'file')} to “${f.name}”.` : 'Those are already in the folder.');
  } catch (e) { toast("Couldn't save that on this phone."); }
}

/* Reordering: tap a file to pick it up, then tap the one whose place it should take (or use To start / To end). */
function setReorder(on) {
  S.reorder = on; S.lift = null;
  if (on) { S.select = false; S.picked.clear(); }
  render();
}
async function reorderTap(id) {
  const f = S.fById.get(S.folder);
  if (!f) return;
  if (!S.lift || S.lift === id) { S.lift = S.lift === id ? null : id; render(); return; }
  const from = S.lift, to = f.items.indexOf(id);
  S.lift = null;
  try { if (!(await moveInFolder(f, from, to))) render(); }
  catch (e) { toast("Couldn't save the new order on this phone."); render(); }
}
async function liftTo(where) {
  const f = S.fById.get(S.folder);
  if (!f || !S.lift) return;
  const id = S.lift;
  S.lift = null;
  try { if (!(await moveInFolder(f, id, where === 'start' ? 0 : f.items.length - 1))) render(); }
  catch (e) { toast("Couldn't save the new order on this phone."); render(); }
}

/* The bar at the top of a folder, the tip while adding, and the New folder button while looking at the folder list. */
function renderFolderBar() {
  const f = S.folder ? S.fById.get(S.folder) : null, a = S.adding ? S.fById.get(S.adding) : null, box = $('fbar');
  document.querySelector('.rail').classList.toggle('reordering', !!(f && S.reorder));
  $('backBtn').hidden = !(f || a);
  $('backBtn').setAttribute('aria-label', a ? 'Cancel adding' : 'Back');
  $('mark').textContent = f ? f.name : a ? 'Add to ' + a.name : 'SHELF';
  $('mark').classList.toggle('named', !!(f || a));
  let parts = null;
  if (S.mode !== 'ready') parts = null;
  else if (f && S.reorder) parts = [h('p', { class: 'ftip' }, 'Reordering. Tap a file to pick it up, then tap the file whose place it should take.')];
  else if (f) {
    const canReorder = f.items.length > 1 && !hasFilters();
    parts = [
      f.tags.length ? h('div', { class: 'ftags' }, f.tags.map(t => h('span', { class: 'tag fixed' + colorClass(t), style: colorStyle(t) }, t, heart(t)))) : null,
      h('div', { class: 'facts' },
        h('button', { class: 'chip', type: 'button', onclick: () => openFolderEdit(f) }, 'Edit folder'),
        h('button', { class: 'chip', type: 'button', onclick: () => beginAdding(f.id) }, icon('plus', 14), 'Add from shelf'),
        h('button', { class: 'chip', type: 'button', disabled: !canReorder, 'aria-label': hasFilters() ? 'Reorder (clear the search first)' : 'Reorder', onclick: () => setReorder(true) }, 'Reorder')),
    ];
  } else if (a) parts = [h('p', { class: 'ftip' }, 'Tap the files to add. They go at the end of the folder, in the order you tap them.')];
  else if (S.scope.has('folder')) parts = [h('div', { class: 'facts' }, h('button', { class: 'chip', type: 'button', onclick: () => openNewFolder(true) }, icon('plus', 14), 'New folder'))];
  if (!parts) { box.hidden = true; box.replaceChildren(); return; }
  box.replaceChildren(...parts.filter(Boolean));
  box.hidden = false;
}

function openNewFolder(openAfter) {
  const name = h('input', { class: 'ed-input', type: 'text', placeholder: 'Folder name', maxlength: '60', autocomplete: 'off', autocapitalize: 'sentences', enterkeyhint: 'done', 'aria-label': 'Folder name' });
  const ed = TagEditor({ placeholder: 'Type a tag, press Enter' });
  const go = h('button', { class: 'btn primary', type: 'button', onclick: run }, 'Create');
  async function run() {
    const n = cleanName(name.value);
    if (!n) { toast('Give the folder a name.'); name.focus(); return; }
    ed.commit();
    go.disabled = true; sheetLocked = true;
    try {
      const f = await createFolder(n, ed.getTags());
      sheetLocked = false; closeSheet(true);
      toast(`Created “${f.name}”.`);
      if (openAfter) openFolder(f.id);
    } catch (e) { sheetLocked = false; go.disabled = false; toast("Couldn't save that on this phone."); }
  }
  name.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); run(); } });
  openSheet('New folder', [
    h('section', null, h('div', { class: 'lab' }, 'Name'), name),
    h('section', null, h('div', { class: 'lab' }, 'Tags for the folder'), ed.el),
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => closeSheet() }, 'Cancel'), go),
  ]);
}

/* The small picture for a file (its preview, or the photo itself), or null for a video that has no preview yet. */
function coverBlob(it) {
  const store = it && (it.thumb ? 'thumbs' : it.kind === 'video' ? null : 'blobs');
  return store ? dbGet(store, it.id).catch(() => null) : Promise.resolve(null);
}
/* Does a folder match what is typed in a search box (the same words as the main search: names, tags, #tag, -word, or)? */
function folderHit(f, groups) {
  const name = f.name.toLowerCase();
  for (const g of groups) if (!g.some(t => termHit(f, name, t) !== t.neg)) return false;
  return true;
}

/* Put files in a folder you pick, or in a new one. A file can be in as many folders as you like.
   The list works with thousands of folders: it can be searched, only the rows on screen are drawn, and each row shows a small
   picture of the folder's first file. */
const PICK_ROW = 60;
function openFolderPicker(ids) {
  ids = ids.filter(id => S.byId.has(id));
  if (!ids.length) return;
  const idSet = new Set(ids), total = S.folders.length;
  const name = h('input', { class: 'ed-input', type: 'text', placeholder: 'New folder name', maxlength: '60', autocomplete: 'off', autocapitalize: 'sentences', enterkeyhint: 'done', 'aria-label': 'New folder name' });
  const finish = (f, n) => {
    sheetLocked = false; closeSheet(true);
    toast(n ? `Added ${plural(n, 'file')} to “${f.name}”.` : `Already in “${f.name}”.`);
    if (S.select) setSelect(false);
  };
  const fail = () => { sheetLocked = false; toast("Couldn't save that on this phone."); };
  async function put(f) { sheetLocked = true; try { finish(f, await addToFolder(f, ids)); } catch (e) { fail(); } }
  async function create(text = name.value) {
    const n = cleanName(text);
    if (!n) { toast('Give the folder a name.'); name.focus(); return; }
    sheetLocked = true;
    try { const f = await createFolder(n); finish(f, await addToFolder(f, ids)); } catch (e) { fail(); }
  }
  name.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); create(); } });

  // the list: rows are placed by number, and only the ones in view (plus a few spare) exist
  const find = h('input', { class: 'ed-input', type: 'search', placeholder: 'Search folders by name or tag', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'search', 'aria-label': 'Search folders' });
  const note = h('p', { class: 'small fnote' }), none = h('div', { class: 'fnone' }), space = h('div', { class: 'fspace' });
  const box = h('div', { class: 'flist', role: 'list', 'aria-label': 'Folders' }, space);
  const maxH = Math.max(PICK_ROW * 3.5, Math.min(PICK_ROW * 6.5, Math.round(window.innerHeight * 0.42)));
  const live = new Map(); // row number -> its button
  let shown = S.folders, frame = 0;
  const dropRow = row => { row._dead = true; clearTimeout(row._t); if (row._url) URL.revokeObjectURL(row._url); row.remove(); };
  function makeRow(f, i) {
    let already = 0;
    for (const x of f.items) if (idSet.has(x)) already++;
    const full = already === ids.length, first = f.items.length ? S.byId.get(f.items[0]) : null;
    const pic = h('span', { class: 'fth' }, icon(first && first.kind === 'video' ? 'play' : 'folder', first ? 16 : 20));
    const more = f.tags.length > 3 ? ' +' + (f.tags.length - 3) : '';
    const sub = [full ? 'already in' : already ? already + ' already in' : plural(f.items.length, 'file'), f.tags.slice(0, 3).join(' · ') + more].filter(Boolean).join(' · ');
    const row = h('button', { class: 'frow' + (full ? ' done' : ''), type: 'button', role: 'listitem', style: `top:${i * PICK_ROW}px`, 'aria-label': `${f.name}, ${full ? 'already in' : plural(f.items.length, 'file')}`, onclick: () => put(f) },
      pic, h('span', { class: 'ftext' }, h('b', null, f.name), h('i', null, sub)));
    row._dead = false; row._url = null;
    if (first) row._t = setTimeout(async () => { // a moment's wait, so a fast scroll does not ask for pictures it will not show
      const blob = await coverBlob(first);
      if (row._dead || !blob) return;
      row._url = URL.createObjectURL(blob);
      pic.replaceChildren(h('img', { alt: '', decoding: 'async', draggable: 'false', src: row._url }));
    }, 60);
    return row;
  }
  function paint() {
    frame = 0;
    const view = box.clientHeight || maxH, top = box.scrollTop;
    const a = Math.max(0, Math.floor(top / PICK_ROW) - 3), z = Math.min(shown.length, Math.ceil((top + view) / PICK_ROW) + 3);
    for (const [i, row] of live) if (i < a || i >= z) { dropRow(row); live.delete(i); }
    for (let i = a; i < z; i++) if (!live.has(i)) { const row = makeRow(shown[i], i); space.append(row); live.set(i, row); }
  }
  function refilter() {
    const groups = parseQuery(find.value);
    let hits = S.folders;
    if (groups.length) {
      hits = S.folders.filter(f => folderHit(f, groups));
      const lead = groups.map(g => g[0]).find(t => !t.neg && !t.tagOnly); // names where a word starts with what was typed come first
      if (lead) {
        const head = [], rest = [];
        for (const f of hits) { const n = f.name.toLowerCase(); (n.startsWith(lead.w) || n.includes(' ' + lead.w) ? head : rest).push(f); }
        hits = head.concat(rest);
      }
    }
    shown = hits;
    for (const row of live.values()) dropRow(row);
    live.clear();
    box.scrollTop = 0;
    space.style.height = shown.length * PICK_ROW + 'px';
    box.style.height = Math.min(shown.length * PICK_ROW, maxH) + 'px';
    box.hidden = !shown.length;
    const typed = cleanName(find.value);
    note.textContent = groups.length ? `${shown.length} of ${plural(total, 'folder')}` : plural(total, 'folder');
    none.hidden = !!shown.length;
    none.replaceChildren(...(shown.length ? [] : [h('p', { class: 'lede' }, 'No folder matches that.'), typed ? h('button', { class: 'btn', type: 'button', onclick: () => create(typed) }, `Create “${typed}” with these files`) : null]));
    paint();
  }
  box.addEventListener('scroll', () => { if (!frame) frame = requestAnimationFrame(paint); }, { passive: true });
  find.addEventListener('input', refilter);
  find.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); find.blur(); } });

  openSheet(ids.length === 1 ? 'Add to folder' : `Add ${ids.length} files to a folder`, [
    total ? h('section', null, total > 8 ? h('div', { class: 'ed-row' }, find) : null, note, box, none) : h('p', { class: 'lede' }, 'No folders yet. Name one to start it with these files.'),
    h('section', null, h('div', { class: 'lab' }, 'Or start a new folder'), h('div', { class: 'ed-row' }, name, h('button', { class: 'ed-add', type: 'button', onclick: () => create() }, 'Create'))),
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => closeSheet() }, 'Cancel')),
  ]);
  if (total) refilter();
  sheetDone = () => { cancelAnimationFrame(frame); for (const row of live.values()) dropRow(row); live.clear(); };
}

function openFolderEdit(f) {
  const name = h('input', { class: 'ed-input', type: 'text', value: f.name, maxlength: '60', autocomplete: 'off', autocapitalize: 'sentences', enterkeyhint: 'done', 'aria-label': 'Folder name' });
  const rename = h('button', { class: 'btn', type: 'button', onclick: doRename }, 'Rename');
  const sync = () => { const v = cleanName(name.value); rename.disabled = !v || v === f.name; };
  name.addEventListener('input', sync);
  name.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); if (!rename.disabled) doRename(); } });
  sync();
  async function doRename() {
    const v = cleanName(name.value);
    if (!v || v === f.name) return;
    try { await saveFolder(f, { name: v }); toast(`Renamed to “${v}”.`); openFolderEdit(f); } catch (e) { toast("Couldn't save that on this phone."); }
  }
  const ed = TagEditor({
    tags: f.tags, commitOnBlur: true, placeholder: 'Add a tag',
    onChange: async tags => {
      try { await saveFolder(f, { tags, tg: Date.now() }); } catch (e) { toast("Couldn't save tags on this phone."); ed.setTags(f.tags); }
    },
  });
  const arrange = Object.entries(ARRANGE).map(([how, [label]]) => h('button', { class: 'chip', type: 'button', disabled: f.items.length < 2, onclick: () => confirmArrange(f, how, label) }, label));
  openSheet('Edit folder', [
    h('section', null, h('div', { class: 'lab' }, 'Name'), h('div', { class: 'ed-row' }, name, rename)),
    h('section', null, h('div', { class: 'lab' }, 'Tags on the folder'), ed.el, h('p', { class: 'small' }, "Every file in the folder has these tags too, as long as it is in the folder. They are not copied onto the files, so taking a tag off the folder takes it off them.")),
    h('section', null, h('div', { class: 'lab' }, 'Put the files in order'), h('div', { class: 'opts' }, arrange), h('p', { class: 'small' }, 'Or use Reorder on the folder to move files one at a time.')),
    h('div', { class: 'row' }, h('button', { class: 'btn danger-o', type: 'button', onclick: () => confirmDeleteFolder(f) }, 'Delete folder'), h('button', { class: 'btn primary', type: 'button', onclick: () => { ed.commit(); closeSheet(); } }, 'Done')),
  ]);
}
function confirmArrange(f, how, label) {
  const go = h('button', { class: 'btn primary', type: 'button', onclick: run }, label);
  async function run() {
    sheetLocked = true; go.disabled = true;
    try { await arrangeFolder(f, how); sheetLocked = false; closeSheet(true); toast('Rearranged.'); }
    catch (e) { sheetLocked = false; closeSheet(true); toast("Couldn't save the new order on this phone."); }
  }
  openSheet('Rearrange the files?', [
    h('p', { class: 'lede' }, `This puts the ${plural(f.items.length, 'file')} in “${f.name}” in a new order (${label.toLowerCase()}) and replaces the order they are in now.`),
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => openFolderEdit(f) }, 'Cancel'), go),
  ]);
}
function confirmDeleteFolder(f) {
  const go = h('button', { class: 'btn danger', type: 'button', onclick: run }, 'Delete folder');
  async function run() {
    sheetLocked = true; go.disabled = true; go.textContent = 'Deleting…';
    try { const n = f.items.length, nm = f.name; await deleteFolder(f); sheetLocked = false; closeSheet(true); toast(`Deleted “${nm}”.${n ? ' Its files are still on the shelf.' : ''}`); }
    catch (e) { sheetLocked = false; openFolderEdit(f); toast("Couldn't delete that on this phone."); }
  }
  openSheet(`Delete “${f.name}”?`, [
    h('p', { class: 'lede' }, f.items.length ? `The folder, its tags and its order are removed. The ${plural(f.items.length, 'file')} in it stay on the shelf.` : 'The folder and its tags are removed.'),
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => openFolderEdit(f) }, 'Cancel'), go),
  ]);
}
/* In the viewer: the folders this file is in, and a way to put it in another. */
let vfAll = null; // the file whose folder list has been opened out in full
function renderViewerFolders(id) {
  const mine = S.inF.get(id) || [], cap = 8, cut = mine.length > cap && vfAll !== id;
  $('vFolders').replaceChildren(
    h('div', { class: 'lab' }, 'Folders'),
    h('div', { class: 'ed-chips' }, (cut ? mine.slice(0, cap) : mine).map(f => h('span', { class: 'fchip' }, icon('folder', 13), f.name)),
      cut ? h('button', { class: 'ed-add', type: 'button', onclick: () => { vfAll = id; renderViewerFolders(id); } }, `+${mine.length - cap} more`) : null,
      h('button', { class: 'ed-add', type: 'button', onclick: () => openFolderPicker([id]) }, mine.length ? 'Add to another' : 'Add to a folder')));
}

async function openInfo() {
  let persisted = null;
  try { if (navigator.storage && navigator.storage.persisted) persisted = await navigator.storage.persisted(); } catch (e) { /* unknown */ }
  await refreshUsage();
  const u = S.usage;
  const meter = h('div', { class: 'meter' }, h('i'));
  if (u && u.quota) meter.firstChild.style.width = Math.min(100, libBytes() / u.quota * 100) + '%';
  const sorts = [['added', 'Newest added'], ['taken', 'Date taken'], ['name', 'Name'], ['tagged', 'Last tagged']];
  openSheet('Library', [
    h('section', null,
      h('div', { class: 'lab' }, 'On this phone'),
      u ? [meter, h('p', { class: 'small' }, `${fmtSize(libBytes())} of files saved. The browser lets Shelf grow to about ${fmtSize(u.quota)}, depending on free space.`)] : h('p', { class: 'small' }, 'Storage figures are not available here.'),
      h('p', { class: 'small' }, [plural(S.items.length, 'item'), S.folders.length ? plural(S.folders.length, 'folder') : '', plural(tagCounts().size, 'tag')].filter(Boolean).join(' · '))),
    h('section', null,
      h('div', { class: 'lab' }, 'Protection from automatic cleanup'),
      h('p', { class: 'small' }, persisted === true
        ? 'On. The phone will not clear this library to free up space.'
        : persisted === false
          ? 'Off. If the phone gets very low on space it may clear this app\'s data.'
          : 'Not reported by this browser.'),
      persisted === false ? h('button', { class: 'btn', type: 'button', onclick: async () => { try { await navigator.storage.persist(); } catch (e) { /* ignore */ } openInfo(); } }, 'Ask to protect') : null),
    h('section', null,
      h('div', { class: 'lab' }, 'Tags'),
      h('p', { class: 'small' }, 'Rename, recolor or delete tags. Star a tag to show its color in the corner of its files, and heart it to list it first. You can also press and hold a tag in the filter row.'),
      h('button', { class: 'btn', type: 'button', onclick: () => openTags() }, 'Manage tags')),
    h('section', null,
      h('div', { class: 'lab' }, 'Tag backup'),
      h('p', { class: 'small' }, 'Save a small file with your file names, tags, folders (with their order and tags), and each tag\'s color, star and heart (no photos in it). If the phone ever clears this app, add your files again, then restore the tags from it. Save it to Files or email it to yourself.'),
      h('p', { class: 'small' }, lastBackup() ? `Last saved ${fmtDate(lastBackup().at)}: ${plural(lastBackup().items, 'tagged item')}${lastBackup().folders ? ' and ' + plural(lastBackup().folders, 'folder') : ''}.` : 'Not saved yet.'),
      h('div', { class: 'opts' },
        h('button', { class: 'btn', type: 'button', onclick: saveTagBackup }, 'Save tag backup'),
        h('button', { class: 'btn', type: 'button', onclick: () => $('tagfile').click() }, 'Restore tags'))),
    h('section', null,
      h('div', { class: 'lab' }, 'Sort'),
      h('div', { class: 'opts' }, sorts.map(([k, label]) => h('button', {
        class: 'chip', type: 'button', 'aria-pressed': String(S.sort === k),
        onclick: () => { S.sort = k; pref.set('sort', k); resort(); render(); openInfo(); },
      }, label))),
      S.sort === 'tagged' ? h('p', { class: 'small' }, 'Files tagged most recently come first. The longer since a file was tagged, the farther down it is. Files tagged before this was added come after the ones tagged since, and files with no tags at all are last.') : null),
    h('section', null,
      h('p', { class: 'small' }, 'Nothing is uploaded. Files and tags stay on this phone. Deleting the app or clearing its data erases the library, so use Share to save copies of anything you cannot lose.')),
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => closeSheet() }, 'Close')),
  ]);
}

/* ---------- tag backup: a small text file of file names and tags (no photos) ---------- */
function lastBackup() {
  try { const b = JSON.parse(pref.get('backup', 'null')); return b && b.at ? { at: Number(b.at), items: Number(b.items) || 0, folders: Number(b.folders) || 0 } : null; } catch (e) { return null; }
}
function backupName() {
  const d = new Date();
  return 'shelf-tags-' + d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + '.json';
}
function backupText() {
  const rows = S.items.filter(it => it.tags.length).map(it => JSON.stringify({ id: it.id, name: it.name, kind: it.kind, size: it.size, tags: it.tags, ...(it.tg ? { tg: it.tg } : {}) }));
  const used = tagCounts(); // settings of tags no file has any more are not worth keeping
  const look = [...S.meta.values()].filter(m => used.has(m.name)).sort((a, b) => a.name.localeCompare(b.name)).map(m => JSON.stringify({ name: m.name, color: m.color, star: m.star, fav: m.fav }));
  // A file in many folders is written once, in "files"; each folder lists its files as places in that list, in the folder's order. That keeps the backup small when there are thousands of folders.
  const place = new Map(), table = [];
  const placeOf = it => { let i = place.get(it.id); if (i == null) { i = table.length; place.set(it.id, i); table.push(JSON.stringify({ id: it.id, name: it.name, kind: it.kind, size: it.size })); } return i; };
  const fol = S.folders.map(f => JSON.stringify({ id: f.id, name: f.name, tags: f.tags, added: f.added, ...(f.tg ? { tg: f.tg } : {}), items: f.items.map(id => S.byId.get(id)).filter(Boolean).map(placeOf) }));
  const folders = fol.length ? '"files": [\n' + table.join(',\n') + '\n],\n"folders": [\n' + fol.join(',\n') + '\n],\n' : ''; // left out when there are no folders, so older backups look the same
  return { count: rows.length, looks: look.length, folders: fol.length, text: '{\n"app": "media-shelf",\n"format": 1,\n"saved": ' + JSON.stringify(new Date().toISOString()) + ',\n"tags": [\n' + look.join(',\n') + '\n],\n' + folders + '"items": [\n' + rows.join(',\n') + '\n]\n}\n' };
}
/* Opens the share sheet (Save to Files, Mail, ...) where the browser allows it, otherwise downloads the file. */
async function saveTextFile(name, text) {
  if (navigator.share && navigator.canShare) {
    for (const [fn, type] of [[name, 'application/json'], [name.replace(/\.json$/, '.txt'), 'text/plain']]) {
      const f = new File([text], fn, { type });
      let ok = false;
      try { ok = navigator.canShare({ files: [f] }); } catch (e) { ok = false; }
      if (!ok) continue;
      try { await navigator.share({ files: [f] }); return 'shared'; }
      catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; /* otherwise try the next format */ }
    }
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return 'downloaded';
}
async function saveTagBackup() {
  const { count, looks, folders, text } = backupText();
  if (!count && !looks && !folders) { toast('No tags or folders to save yet.'); return; }
  const how = await saveTextFile(backupName(), text);
  if (how === 'cancelled') return;
  pref.set('backup', JSON.stringify({ at: Date.now(), items: count, folders }));
  toast(how === 'downloaded' ? 'Tag backup downloaded.' : 'Tag backup shared.');
  if (!$('scrim').hidden && !sheetLocked) openInfo();
}

function readBackup(data) {
  if (!data || data.app !== 'media-shelf' || !Array.isArray(data.items)) return null;
  const rows = [];
  for (const x of data.items) {
    if (!x || typeof x.name !== 'string' || !Array.isArray(x.tags)) continue;
    const tags = [...new Set(x.tags.filter(t => typeof t === 'string').map(normTag).filter(Boolean))];
    if (tags.length) rows.push({ id: typeof x.id === 'string' ? x.id : '', name: x.name, kind: x.kind, size: Number(x.size) || 0, tags, tg: Number(x.tg) || 0 });
  }
  const looks = [];
  for (const x of Array.isArray(data.tags) ? data.tags : []) { const m = normMeta(x); if (m) looks.push(m); } // older backups have no tag settings
  const folders = []; // and no folders
  const files = Array.isArray(data.files) ? data.files : []; // newer backups: the files that folders hold, each written once
  const fileOf = y => typeof y === 'number' ? files[y] : y; // a number is a place in that list; older backups spell each file out
  for (const x of Array.isArray(data.folders) ? data.folders : []) {
    if (!x || typeof x.name !== 'string') continue;
    const tags = [...new Set((Array.isArray(x.tags) ? x.tags : []).filter(t => typeof t === 'string').map(normTag).filter(Boolean))];
    const items = (Array.isArray(x.items) ? x.items : []).map(fileOf).filter(y => y && typeof y.name === 'string').map(y => ({ id: typeof y.id === 'string' ? y.id : '', name: y.name, kind: y.kind, size: Number(y.size) || 0 }));
    folders.push({ id: typeof x.id === 'string' ? x.id : '', name: cleanName(x.name) || 'Folder', tags, items, added: Number(x.added) || 0, tg: Number(x.tg) || 0 });
  }
  return { saved: Date.parse(data.saved), rows, looks, folders };
}
const group = (list, key) => { const m = new Map(); for (const x of list) { const k = key(x); if (m.has(k)) m.get(k).push(x); else m.set(k, [x]); } return m; };
/* Work out which backed-up tags belong on which files here. Tags are only ever added, never removed. */
function planRestore(rows) {
  const free = new Set(S.items.map(it => it.id)), pairs = [];
  const take = (r, it) => { free.delete(it.id); pairs.push({ it, tags: r.tags, tg: r.tg }); };
  const left = [];
  for (const r of rows) { const it = r.id ? S.byId.get(r.id) : null; if (it && free.has(it.id)) take(r, it); else left.push(r); } // the same item
  const sig = group(S.items.filter(it => free.has(it.id)), it => it.name + '\n' + it.size);
  const left2 = [];
  for (const r of left) { const it = (sig.get(r.name + '\n' + r.size) || []).find(x => free.has(x.id)); if (it) take(r, it); else left2.push(r); } // same name and size
  const here = group(S.items.filter(it => free.has(it.id)), it => it.name), there = group(left2, r => r.name);
  let missing = 0;
  for (const r of left2) { // same name and kind, when it is the only one on both sides (the size can change if the phone re-encodes a file)
    const a = here.get(r.name), b = there.get(r.name);
    if (a && a.length === 1 && b.length === 1 && a[0].kind === r.kind && free.has(a[0].id)) take(r, a[0]); else missing++;
  }
  const updates = [];
  for (const { it, tags, tg } of pairs) if (tags.some(t => !it.tags.includes(t))) updates.push({ it, next: [...new Set([...it.tags, ...tags])], tg: Math.max(it.tg || 0, tg || 0) }); // a restored file keeps the time it was tagged, when the backup knows it
  return { matched: pairs.length, updates, missing };
}
/* Colors, stars and hearts from a backup go to tags on this shelf (after the restore) that have no settings yet. Settings made here are never overwritten. */
function planLooks(looks, updates, fplan = []) {
  const after = new Set(tagCounts().keys());
  for (const u of updates) for (const t of u.next) after.add(t);
  for (const p of fplan) for (const t of p.bf ? p.bf.tags : p.addTags) after.add(t);
  return looks.filter(m => after.has(m.name) && !S.meta.has(m.name));
}
/* Match a folder's files in a backup to files on this shelf: the same item, then the same name and size, then a name that is unique on both sides. */
function matchRows(rows, idx) {
  const used = new Set(), out = rows.map(() => null);
  const claim = (i, it) => { used.add(it.id); out[i] = it; };
  rows.forEach((r, i) => { const it = r.id ? S.byId.get(r.id) : null; if (it && !used.has(it.id)) claim(i, it); });
  rows.forEach((r, i) => { if (out[i]) return; const it = (idx.sig.get(r.name + '\n' + r.size) || []).find(x => !used.has(x.id)); if (it) claim(i, it); });
  const left = group(rows.filter((r, i) => !out[i]), r => r.name);
  rows.forEach((r, i) => { if (out[i]) return; const a = idx.here.get(r.name); if (a && a.length === 1 && left.get(r.name).length === 1 && a[0].kind === r.kind && !used.has(a[0].id)) claim(i, a[0]); });
  return out;
}
/* Folders are added back whole (their files in the saved order). A folder that already exists here (same id, or the same name) only gets its missing tags and files, at the end. */
function planFolders(list) {
  const idx = { sig: group(S.items, it => it.name + '\n' + it.size), here: group(S.items, it => it.name) };
  const plan = [], byName = new Map(); let missing = 0;
  for (const f of S.folders) { const k = f.name.toLowerCase(); if (!byName.has(k)) byName.set(k, f); }
  for (const bf of list) {
    const found = (bf.id && S.fById.get(bf.id)) || byName.get(bf.name.toLowerCase()) || null;
    const files = [...new Set(matchRows(bf.items, idx).filter(Boolean).map(it => it.id))];
    missing += bf.items.length - files.length;
    if (!found) { plan.push({ folder: null, bf, files }); continue; }
    const have = new Set(found.items), addFiles = files.filter(id => !have.has(id)), addTags = bf.tags.filter(t => !found.tags.includes(t));
    if (addFiles.length || addTags.length) plan.push({ folder: found, bf, files: addFiles, addFiles, addTags });
  }
  return { plan, missing };
}
async function onBackupFile(file) {
  if (!file) return;
  let parsed = null;
  try { if (file.size <= 20 * 1048576) parsed = readBackup(JSON.parse(await file.text())); } catch (e) { parsed = null; }
  if (!parsed) { toast("That file isn't a Shelf tag backup."); return; }
  if (!parsed.rows.length && !parsed.looks.length && !parsed.folders.length) { toast('That backup has no tags in it.'); return; }
  const plan = planRestore(parsed.rows), fp = planFolders(parsed.folders);
  const looks = planLooks(parsed.looks, plan.updates, fp.plan), work = plan.updates.length || looks.length || fp.plan.length;
  const newF = fp.plan.filter(p => !p.folder), oldF = fp.plan.filter(p => p.folder);
  const go = h('button', { class: 'btn primary', type: 'button', onclick: apply }, 'Restore');
  async function apply() {
    sheetLocked = true; go.disabled = true; go.textContent = 'Saving…';
    try {
      const now = Date.now();
      const made = newF.map(p => ({ id: p.bf.id && !S.fById.has(p.bf.id) ? p.bf.id : newId(), kind: 'folder', name: p.bf.name, tags: p.bf.tags.slice(), items: p.files.slice(), added: p.bf.added || now, taken: p.bf.added || now, tg: p.bf.tg || 0 }));
      const grown = oldF.map(p => ({ f: p.folder, tags: [...p.folder.tags, ...p.addTags], items: [...p.folder.items, ...p.addFiles], tg: p.addTags.length ? Math.max(p.folder.tg || 0, p.bf.tg || 0) : p.folder.tg || 0 }));
      await tagTx(plan.updates.map(u => ({ ...u.it, tags: u.next, tg: u.tg })), looks, [], [...made, ...grown.map(g => ({ ...g.f, tags: g.tags, items: g.items, tg: g.tg }))]);
      for (const u of plan.updates) { u.it.tags = u.next; u.it.tg = u.tg; }
      for (const m of looks) S.meta.set(m.name, m);
      for (const g of grown) { g.f.tags = g.tags; g.f.items = g.items; g.f.tg = g.tg; }
      S.folders.push(...made);
      resortFolders(); reindex(); retagItems();
      toast(plan.updates.length ? `Restored tags on ${plural(plan.updates.length, 'file')}.` : fp.plan.length ? `Restored ${plural(fp.plan.length, 'folder')}.` : `Restored the look of ${plural(looks.length, 'tag')}.`);
    } catch (e) { toast("Couldn't save tags on this phone."); }
    sheetLocked = false; closeSheet(true); settle();
  }
  const when = isNaN(parsed.saved) ? '' : ' from ' + fmtDate(parsed.saved);
  openSheet('Restore tags', [
    h('p', { class: 'lede' }, `This backup${when} has tags for ${plural(parsed.rows.length, 'file')}${parsed.looks.length ? ` and settings for ${plural(parsed.looks.length, 'tag')}` : ''}${parsed.folders.length ? `, and ${plural(parsed.folders.length, 'folder')}` : ''}.`),
    parsed.rows.length ? h('p', { class: 'small' }, plan.updates.length
      ? `${plural(plan.matched, 'file')} on this shelf match by name, and ${plural(plan.updates.length, 'file')} would get new tags. No tags are removed.`
      : plan.matched ? 'Every matching file on this shelf already has these tags.' : 'None of these files are on this shelf yet.') : null,
    looks.length ? h('p', { class: 'small' }, `${plural(looks.length, 'tag')} would get back ${looks.length === 1 ? 'its' : 'their'} color, star or heart. Settings you have already made here are kept.`) : null,
    parsed.folders.length ? h('p', { class: 'small' }, fp.plan.length
      ? [newF.length ? `${plural(newF.length, 'folder')} would be added with ${newF.length === 1 ? 'its' : 'their'} files in the saved order.` : '', oldF.length ? ` ${plural(oldF.length, 'folder')} here would get missing tags or files.` : ''].join('').trim()
      : 'Every folder in the backup is already here.') : null,
    fp.missing ? h('p', { class: 'small' }, `${plural(fp.missing, 'file')} in the backup's folders ${fp.missing === 1 ? "isn't" : "aren't"} on this shelf, so ${fp.missing === 1 ? 'it is' : 'they are'} left out of those folders. Add them, then restore again to fill the folders in.`) : null,
    plan.missing ? h('p', { class: 'small' }, `${plural(plan.missing, 'file')} in the backup ${plan.missing === 1 ? "isn't" : "aren't"} here. Add them with the same file names, then restore again.`) : null,
    h('div', { class: 'row' },
      work ? [h('button', { class: 'btn', type: 'button', onclick: () => closeSheet() }, 'Cancel'), go] : h('button', { class: 'btn', type: 'button', onclick: () => closeSheet() }, 'Close')),
  ]);
}

/* ---------- share / export ---------- */
function fileNameFor(it) {
  if (/\.[A-Za-z0-9]{2,5}$/.test(it.name)) return it.name;
  return it.name + '.' + (MIME_EXT[it.mime] || (it.kind === 'video' ? 'mp4' : 'jpg'));
}
async function shareFiles(files) {
  if (!files.length) return;
  try {
    if (!navigator.share || !navigator.canShare || !navigator.canShare({ files })) { toast("Sharing files isn't available in this browser."); return; }
    await navigator.share({ files });
  } catch (e) { if (e && e.name !== 'AbortError') toast("Couldn't open the share sheet. Try fewer files."); }
}
async function shareItems(ids) {
  const files = [];
  for (const id of ids) {
    const it = S.byId.get(id);
    if (!it) continue;
    try { const b = await dbGet('blobs', id); if (b) files.push(new File([b], fileNameFor(it), { type: it.mime || b.type })); } catch (e) { /* skip unreadable */ }
  }
  await shareFiles(files);
}

/* ---------- viewer: a long strip of slides that snaps like a carousel ----------
   The strip holds a wide window of slides (WIN on each side of the current file) so a fast run of
   swipes never reaches its end. Slides are empty boxes until they are near the screen: only the
   current file and its two neighbours hold a picture, and only the settled file plays a video.
   The window is re-centred only when the strip is at rest and the current file is close to its edge. */
const WIN = 150, EDGE = 30;
const vs = { recs: new Map(), order: [], index: new Map(), loaded: new Set(), timer: 0, raf: 0, goal: null, waits: 0, touching: false, touchT: 0 };
const track = $('vTrack');
const reduceMotion = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

function recFor(id) {
  let r = vs.recs.get(id);
  if (!r) {
    r = { id, el: h('div', { class: 'v-slide' }), url: null, purl: null, blob: null, vid: null, poster: null, active: false, dead: false, loaded: false, gen: 0 };
    vs.recs.set(id, r);
  }
  return r;
}
const cantShow = r => { if (!r.dead) { r.vid = null; r.el.replaceChildren(h('p', { class: 'v-note' }, "This phone can't show this file, but it is saved. Use Share to export it.")); } };
async function loadSlide(r) {
  const it = S.byId.get(r.id);
  if (!it) return;
  const gen = ++r.gen; // unloading bumps this, so a read that finishes after that is ignored
  const stale = () => r.dead || r.gen !== gen;
  r.loaded = true; vs.loaded.add(r);
  r.el.replaceChildren(h('p', { class: 'v-note' }, 'Loading…'));
  if (it.kind === 'video') {
    // Neighbouring videos show their preview only; the real video loads when it becomes current.
    r.poster = h('div', { class: 'v-poster' });
    r.el.replaceChildren(r.poster);
    if (it.thumb) {
      try {
        const tb = await dbGet('thumbs', r.id);
        if (!stale() && tb) { r.purl = URL.createObjectURL(tb); r.poster.replaceChildren(h('img', { src: r.purl, alt: '' }), h('span', { class: 'v-play' }, icon('play', 28))); }
      } catch (e) { /* the placeholder stays */ }
    }
    if (!stale() && r.active) mountVideo(r);
    return;
  }
  let blob = null;
  try { blob = await dbGet('blobs', r.id); } catch (e) { /* handled below */ }
  if (stale()) return;
  if (!blob) { r.el.replaceChildren(h('p', { class: 'v-note' }, "This file can't be read from storage.")); return; }
  r.blob = blob; r.url = URL.createObjectURL(blob);
  const img = h('img', { src: r.url, alt: it.name, draggable: 'false' });
  img.addEventListener('error', () => cantShow(r), { once: true });
  r.el.replaceChildren(img);
}
async function mountVideo(r) {
  if (r.vid || r.dead) return;
  if (!r.blob) { try { r.blob = await dbGet('blobs', r.id); } catch (e) { /* handled below */ } }
  if (r.dead || !r.active || r.vid) return;
  if (!r.blob) { r.el.replaceChildren(h('p', { class: 'v-note' }, "This file can't be read from storage.")); return; }
  r.url = URL.createObjectURL(r.blob);
  r.vid = h('video', { src: r.url, controls: true, playsinline: true, loop: true, preload: 'metadata', poster: r.purl || null });
  r.vid.addEventListener('error', () => cantShow(r), { once: true });
  r.el.replaceChildren(r.vid);
}
function unmountVideo(r) {
  if (!r.vid) return;
  try { r.vid.pause(); } catch (e) { /* ignore */ }
  r.vid.removeAttribute('src');
  try { r.vid.load(); } catch (e) { /* ignore */ }
  if (r.url) { URL.revokeObjectURL(r.url); r.url = null; }
  r.vid = null; r.blob = null;
  if (r.poster) r.el.replaceChildren(r.poster);
}
function disposeRec(r) {
  r.dead = true; r.active = false; r.gen++;
  vs.loaded.delete(r);
  try { if (r.vid) r.vid.pause(); } catch (e) { /* ignore */ }
  if (r.url) URL.revokeObjectURL(r.url);
  if (r.purl) URL.revokeObjectURL(r.purl);
  r.el.remove();
  vs.recs.delete(r.id);
}
/* Give a slide that is no longer near the screen back its memory; it stays in the strip as an empty box. */
function unloadSlide(r) {
  r.gen++; r.loaded = false; r.active = false;
  vs.loaded.delete(r);
  unmountVideo(r);
  if (r.url) { URL.revokeObjectURL(r.url); r.url = null; }
  if (r.purl) { URL.revokeObjectURL(r.purl); r.purl = null; }
  r.blob = null; r.poster = null; r.vid = null;
  r.el.replaceChildren();
}
/* Only the slides next to position k hold a picture; ones that drifted away are emptied. */
function loadAround(k) {
  for (let j = k - 1; j <= k + 1; j++) {
    const id = vs.order[j], r = id && vs.recs.get(id);
    if (r && !r.loaded) loadSlide(r);
  }
  for (const r of [...vs.loaded]) if (Math.abs(vs.index.get(r.id) - k) > 2) unloadSlide(r);
}
/* Exactly one slide may play: the current file once the strip has come to rest (null = none). */
function setActive(id) {
  const cur = vs.recs.get(id);
  if (Z.img && !(cur && cur.el.contains(Z.img))) zReset();
  for (const r of vs.recs.values()) {
    const on = r.id === id;
    if (on === r.active) continue;
    r.active = on;
    const it = S.byId.get(r.id);
    if (!it || it.kind !== 'video') continue;
    if (on) mountVideo(r); else unmountVideo(r);
  }
}

/* Lay out a window of slides around the current file and park the strip on it. */
function buildTrack() {
  const list = S.viewList, i = list.indexOf(S.viewing);
  if (i < 0) return;
  zReset();
  const want = list.slice(Math.max(0, i - WIN), i + WIN + 1);
  vs.order = want;
  vs.index = new Map(want.map((id, k) => [id, k]));
  vs.goal = null;
  const keep = new Set(want);
  for (const [id, r] of [...vs.recs]) if (!keep.has(id)) disposeRec(r);
  track.replaceChildren(...want.map(id => recFor(id).el));
  alignTrack();
  loadAround(vs.index.get(S.viewing));
  setActive(S.viewing);
}
function alignTrack() { track.scrollLeft = (vs.index.get(S.viewing) || 0) * track.clientWidth; }

/* While the strip moves, whichever slide is nearest the middle is the current file: the header follows it at once. */
function followScroll() {
  const w = track.clientWidth;
  if (!w || $('viewer').hidden || !vs.order.length) return;
  const k = Math.min(vs.order.length - 1, Math.max(0, Math.round(track.scrollLeft / w)));
  loadAround(k);
  const id = vs.order[k];
  if (id !== S.viewing) { S.viewing = id; setActive(null); syncHeader(); }
}
/* Once the strip has been still for a moment: start the video, and re-centre the window if we are near its edge. */
function settleViewer() {
  const w = track.clientWidth;
  if (!w || $('viewer').hidden || !vs.order.length) return;
  followScroll();
  // A busy moment can hide scroll events from us while the strip is still gliding; only act once it really rests on a slide.
  const x = track.scrollLeft;
  const resting = Math.abs(x - Math.round(x / w) * w) < 1.5 && (vs.goal == null || Math.abs(x - vs.goal * w) < 1.5);
  if (!resting && vs.waits++ < 6) { rearm(); return; }
  vs.waits = 0; vs.goal = null;
  setActive(S.viewing);
  if (vs.touching && Date.now() - vs.touchT < 8000) return; // a finger is still down; touchend settles again
  const list = S.viewList, i = vs.index.get(S.viewing), n = vs.order.length;
  if ((i < EDGE && vs.order[0] !== list[0]) || (i > n - 1 - EDGE && vs.order[n - 1] !== list[list.length - 1])) buildTrack();
}
const rearm = () => { clearTimeout(vs.timer); vs.timer = setTimeout(settleViewer, 100); };
track.addEventListener('scroll', () => {
  vs.waits = 0;
  if (!vs.raf) vs.raf = requestAnimationFrame(() => { vs.raf = 0; followScroll(); });
  rearm();
}, { passive: true });
track.addEventListener('touchstart', () => { vs.touching = true; vs.touchT = Date.now(); vs.goal = null; }, { passive: true });
for (const ev of ['touchend', 'touchcancel']) track.addEventListener(ev, () => { vs.touching = false; rearm(); }, { passive: true });
window.addEventListener('resize', () => { if (S.viewing) alignTrack(); });

function syncHeader() {
  const it = S.byId.get(S.viewing);
  if (!it) return;
  if (viewerEd) viewerEd.commit();
  const idx = S.viewList.indexOf(it.id), id = it.id;
  $('vName').textContent = it.name;
  $('vPos').textContent = (idx + 1) + ' / ' + S.viewList.length;
  $('vPrev').disabled = idx <= 0;
  $('vNext').disabled = idx >= S.viewList.length - 1;
  $('vMeta').textContent = [KIND[it.kind], fmtSize(it.size), it.w ? it.w + '×' + it.h : '', it.kind === 'video' && it.dur ? fmtDur(it.dur) : '', fmtDate(it.taken || it.added)].filter(Boolean).join(' · ');
  viewerEd = TagEditor({
    tags: it.tags, commitOnBlur: true, placeholder: 'Add a tag',
    onChange: tags => { setTags(id, tags).then(syncViewerTags).catch(() => { const cur = S.byId.get(id); if (cur && viewerEd && S.viewing === id) viewerEd.setTags(cur.tags); }); },
  });
  $('vTags').replaceChildren(viewerEd.el);
  renderViewerFolders(id);
  syncViewerTags();
}
/* The tags the file gets from its folders, and the count on the folded bar. */
function syncViewerTags() {
  const it = S.byId.get(S.viewing);
  if (viewerEd && it) viewerEd.setInherited(inheritedOf(it));
  foldCount();
}
/* The Tags panel under the photo can be folded away to leave just a slim bar (and the choice is remembered). */
function foldCount() {
  const it = S.byId.get(S.viewing), n = it ? tagsOf(it).length : 0;
  $('vFoldN').textContent = n ? String(n) : '';
}
function setFold(on) {
  const panel = $('vPanel');
  if (on && viewerEd) { viewerEd.commit(); if (panel.contains(document.activeElement)) document.activeElement.blur(); }
  panel.classList.toggle('folded', on);
  $('vFold').setAttribute('aria-expanded', String(!on));
  pref.set('fold', on ? '1' : '0');
  foldCount();
}
/* Full screen: hide the bars and the tags so the photo fills the screen. Tap a photo (or the buttons) to toggle; it stays on while swiping between files. */
function setFull(on) {
  const v = $('viewer');
  if (on && viewerEd) { viewerEd.commit(); if ($('vPanel').contains(document.activeElement)) document.activeElement.blur(); }
  v.classList.toggle('full', on);
  $('vFull').setAttribute('aria-pressed', String(on));
  (on ? $('vExit') : $('vFull')).focus({ preventScroll: true });
}
const isFull = () => $('viewer').classList.contains('full');
$('vFull').addEventListener('click', () => setFull(true));
$('vExit').addEventListener('click', () => setFull(false));

/* ---------- zoom: pinch, double-tap, drag to look around. Photos and GIFs only (videos have their own controls). ----------
   At normal size the strip scrolls natively, so swiping between files is unchanged. Once zoomed in, the photo's slide switches
   touch-action off so a drag moves the photo instead; zoom back out (or move on with the arrows) to swipe to the next file. */
const ZMAX = 8, ZTAP = 3;
const Z = { img: null, slide: null, s: 1, x: 0, y: 0, ptrs: new Map(), g: null, dragT: 0 };
function zImg() { // the photo on screen right now, if there is one
  const r = vs.recs.get(S.viewing), img = r && r.el.firstElementChild;
  return img && img.tagName === 'IMG' && img.parentNode === r.el ? img : null;
}
function zStart() { // tie the zoom state to the photo on screen
  const img = zImg();
  if (!img) return false;
  if (Z.img !== img) { zReset(); Z.img = img; Z.slide = img.parentNode; }
  return true;
}
function zApply(anim) {
  const img = Z.img;
  if (!img) return;
  if (!img.isConnected) { Z.img = Z.slide = null; Z.s = 1; Z.x = Z.y = 0; Z.ptrs.clear(); Z.g = null; return; }
  const bx = Math.max(0, (img.offsetWidth * Z.s - Z.slide.clientWidth) / 2), by = Math.max(0, (img.offsetHeight * Z.s - Z.slide.clientHeight) / 2);
  Z.x = Math.max(-bx, Math.min(bx, Z.x)); Z.y = Math.max(-by, Math.min(by, Z.y));
  img.style.transition = anim ? 'transform .2s ease-out' : '';
  img.style.transform = Z.s === 1 && !Z.x && !Z.y ? '' : `translate(${Z.x}px,${Z.y}px) scale(${Z.s})`;
  Z.slide.style.touchAction = Z.s > 1.001 ? 'none' : '';
  if (anim) setTimeout(() => { img.style.transition = ''; }, 230);
}
function zReset(anim) {
  const img = Z.img;
  if (!img) return;
  if (Z.s !== 1 || Z.x || Z.y) { Z.s = 1; Z.x = Z.y = 0; zApply(anim); }
  Z.img = Z.slide = null; Z.ptrs.clear(); Z.g = null;
}
const zRel = (x, y) => { const r = Z.slide.getBoundingClientRect(); return [x - r.left - r.width / 2, y - r.top - r.height / 2]; };
function zoomAt(cx, cy, s, anim) { // go to scale s, keeping the spot at screen point (cx, cy) where it is
  if (!zStart()) return;
  s = Math.max(1, Math.min(ZMAX, s));
  if (s <= 1.001) { zReset(anim); return; }
  const [rx, ry] = zRel(cx, cy), k = s / Z.s;
  Z.x = rx - (rx - Z.x) * k; Z.y = ry - (ry - Z.y) * k; Z.s = s;
  zApply(anim);
}
function gStart() { // a finger went down or up: start a pinch (two fingers) or a drag (one finger, zoomed in) from where things are now
  const pts = [...Z.ptrs.values()];
  if (pts.length >= 2) {
    const [a, b] = pts, [cx, cy] = zRel((a.x + b.x) / 2, (a.y + b.y) / 2);
    Z.g = { pinch: true, d0: Math.max(12, Math.hypot(a.x - b.x, a.y - b.y)), s0: Z.s, x0: Z.x, y0: Z.y, cx, cy };
  } else if (pts.length === 1 && Z.s > 1.001) Z.g = { pinch: false, s0: Z.s, x0: Z.x, y0: Z.y, px: pts[0].x, py: pts[0].y };
  else Z.g = null;
}
function gMove() {
  const g = Z.g, pts = [...Z.ptrs.values()];
  if (!g || !Z.img) return;
  if (g.pinch && pts.length >= 2) {
    const [a, b] = pts, s = Math.max(0.8, Math.min(ZMAX, g.s0 * Math.hypot(a.x - b.x, a.y - b.y) / g.d0)), k = s / g.s0;
    const [cx, cy] = zRel((a.x + b.x) / 2, (a.y + b.y) / 2); // the spot that was between the fingers at the start stays between them
    Z.s = s; Z.x = cx - (g.cx - g.x0) * k; Z.y = cy - (g.cy - g.y0) * k; Z.dragT = Date.now();
  } else if (!g.pinch && pts.length === 1) {
    Z.x = g.x0 + pts[0].x - g.px; Z.y = g.y0 + pts[0].y - g.py;
    if (Math.hypot(pts[0].x - g.px, pts[0].y - g.py) > 4) Z.dragT = Date.now();
  } else return;
  zApply(false);
}
track.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (!e.target.matches || !e.target.matches('.v-slide > img') || !zStart() || e.target !== Z.img) return;
  Z.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  gStart();
  if (e.pointerType === 'mouse' && Z.s > 1.001) { try { Z.img.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ } }
});
track.addEventListener('pointermove', e => {
  const p = Z.ptrs.get(e.pointerId);
  if (!p) return;
  p.x = e.clientX; p.y = e.clientY;
  gMove();
});
function zEnd(e) {
  if (!Z.ptrs.delete(e.pointerId)) return;
  if (Z.ptrs.size) { gStart(); return; }
  Z.g = null;
  if (!Z.img) return;
  if (Z.s < 1.02) zReset(true); else { Z.s = Math.min(Z.s, ZMAX); zApply(true); }
}
track.addEventListener('pointerup', zEnd);
track.addEventListener('pointercancel', zEnd);
track.addEventListener('wheel', e => { // a trackpad pinch or ctrl + scroll on a computer
  if (!(e.ctrlKey || e.metaKey) || !zStart()) return;
  e.preventDefault();
  zoomAt(e.clientX, e.clientY, Z.s * Math.exp(-e.deltaY * 0.01));
}, { passive: false });
function zoomKey(dir) {
  if (!zStart()) return;
  const r = Z.slide.getBoundingClientRect();
  if (dir === 0) zReset(true); else zoomAt(r.left + r.width / 2, r.top + r.height / 2, dir > 0 ? Z.s * 1.5 : Z.s / 1.5, true);
}

/* One tap on a photo shows/hides the bars (after a moment, in case it is the first half of a double-tap); two taps zoom in or back out. */
let tapT = 0, tapX = 0, tapY = 0, tapTimer = 0;
track.addEventListener('click', e => {
  if (!e.target.matches('.v-slide > img') || Date.now() - Z.dragT < 250) return;
  const now = Date.now();
  if (now - tapT < 320 && Math.hypot(e.clientX - tapX, e.clientY - tapY) < 40) {
    clearTimeout(tapTimer); tapT = 0;
    if (zStart()) { if (Z.s > 1.05) zReset(true); else zoomAt(e.clientX, e.clientY, ZTAP, true); }
    return;
  }
  tapT = now; tapX = e.clientX; tapY = e.clientY;
  clearTimeout(tapTimer);
  tapTimer = setTimeout(() => { tapT = 0; setFull(!isFull()); requestAnimationFrame(() => zApply(false)); }, 300); // after the bars move, keep the zoomed photo inside its new frame
});
$('vFold').addEventListener('click', () => setFold(!$('vPanel').classList.contains('folded')));
if (pref.get('fold', '0') === '1') { $('vPanel').classList.add('folded'); $('vFold').setAttribute('aria-expanded', 'false'); }
function openViewer(id) {
  S.viewList = visible().filter(e => e.kind !== 'folder').map(i => i.id); // in a folder: that folder's order
  S.viewing = id;
  viewerLast = document.activeElement;
  $('viewer').hidden = false;
  document.body.classList.add('noscroll');
  showViewer();
  $('vClose').focus();
}
function showViewer() {
  if (!S.byId.get(S.viewing)) { closeViewer(); return; }
  S.viewList = S.viewList.filter(i => S.byId.has(i));
  syncHeader();
  buildTrack();
}
function closeViewer() {
  if (viewerEd) viewerEd.commit();
  viewerEd = null; S.viewing = null;
  clearTimeout(vs.timer);
  cancelAnimationFrame(vs.raf); vs.raf = 0;
  for (const r of [...vs.recs.values()]) disposeRec(r);
  vs.order = []; vs.index = new Map(); vs.loaded.clear(); vs.goal = null; vs.touching = false;
  track.replaceChildren();
  zReset();
  $('viewer').hidden = true;
  $('viewer').classList.remove('full');
  document.body.classList.remove('noscroll');
  if (viewerLast && viewerLast.focus && document.contains(viewerLast)) viewerLast.focus();
}
function navigate(dir) {
  const from = vs.goal != null ? vs.goal : vs.index.get(S.viewing); // quick repeated taps build on where the last one was heading
  if (from == null) return;
  const i = from + dir;
  if (i < 0 || i >= vs.order.length) return;
  vs.goal = i;
  track.scrollTo({ left: i * track.clientWidth, behavior: reduceMotion() ? 'auto' : 'smooth' });
}

/* ---------- rendering ---------- */
function render() {
  const ready = S.mode === 'ready', P = ready ? pool() : [], vis = ready ? visible(P) : [];
  S.rail = railCounts(P);
  renderStatus(vis, P); renderFolderBar(); renderChips(P); renderSummary(); renderGrid(vis); renderSelbar(); renderStore(); renderSuggest();
}
function countLabel(P) {
  const f = S.folder && S.fById.get(S.folder), left = previewsLeft();
  if (S.mode !== 'ready') return '';
  if (f) return plural(f.items.length, 'file');
  if (S.adding) return plural(P.length, 'file');
  return plural(S.items.length, 'item') + (left ? ' · ' + left + ' to preview' : S.folders.length ? ' · ' + plural(S.folders.length, 'folder') : '');
}
const renderCount = () => { $('count').textContent = countLabel(S.folder || S.adding ? pool() : S.items); };
function renderStatus(vis, P) {
  const ready = S.mode === 'ready', f = S.folder && S.fById.get(S.folder);
  $('count').textContent = countLabel(P);
  const filtered = hasFilters() || (!S.folder && !S.adding && S.scope.size);
  $('hits').textContent = ready && filtered ? vis.length + '/' + P.length : '';
  $('clearQ').hidden = !S.q;
  $('infoBtn').hidden = !ready;
}
function refilter() { render(); }
/* A tag filter is one of: required (all), one of a group where any will do (any), or left out (not). */
const TAP_MODES = ['all', 'any', 'not'];
const TAP_HINT = { all: 'Tapping a tag now requires it.', any: 'Tapping tags now allows files that have any one of them.', not: 'Tapping a tag now leaves out files that have it.' };
const tagState = t => S.tags.has(t) ? 'all' : S.anyTags.has(t) ? 'any' : S.notTags.has(t) ? 'not' : null;
function tapTag(t) {
  if (S.tags.delete(t) || S.anyTags.delete(t) || S.notTags.delete(t)) { /* it was on: now off */ }
  else ({ all: S.tags, any: S.anyTags, not: S.notTags })[S.tagMode].add(t);
  refilter();
  $('chips').scrollLeft = 0;
}
/* A tag in the filter row: tap to filter, press and hold to edit it. */
function tagChip(t, n) {
  const st = tagState(t);
  let timer = 0, x = 0, y = 0, held = false;
  const stop = () => { clearTimeout(timer); timer = 0; };
  const b = h('button', {
    class: 'tag' + colorClass(t), style: colorStyle(t), type: 'button', 'aria-pressed': String(!!st), 'data-state': st,
    oncontextmenu: e => e.preventDefault(),
    onclick: () => { if (held) { held = false; return; } tapTag(t); },
    onpointerdown: e => {
      held = false; x = e.clientX; y = e.clientY; stop();
      timer = setTimeout(() => { timer = 0; held = true; try { navigator.vibrate && navigator.vibrate(12); } catch (err) { /* not supported */ } openTagEditor(t, false); }, 550);
    },
    onpointermove: e => { if (timer && Math.hypot(e.clientX - x, e.clientY - y) > 8) stop(); },
    onpointerup: stop, onpointercancel: stop, onpointerleave: stop,
  },
    st === 'any' ? h('i', { class: 'op' }, 'or') : st === 'not' ? h('i', { class: 'op' }, 'not') : null,
    h('span', { class: 'nm' }, t), heart(t), h('b', null, n));
  return b;
}
const SCOPES = [['loose', 'Loose files', 'Files that are in no folder'], ['in', 'In folders', 'Files that are in at least one folder'], ['folder', 'Folders', 'The folders themselves']];
function renderChips(P = []) {
  const frag = document.createDocumentFragment();
  const pill = $('tagMode');
  pill.hidden = true;
  for (const [k, label] of [['all', 'All'], ['image', 'Photos'], ['gif', 'GIFs'], ['video', 'Videos']]) {
    frag.append(h('button', { class: 'chip', type: 'button', 'aria-pressed': String(S.type === k), onclick: () => { S.type = k; refilter(); } }, label));
  }
  const kinds = $('kinds');
  if (S.mode === 'ready' && !S.folder && !S.adding) { // what to look at: loose files, files that are in folders, the folders (none picked = every file)
    kinds.replaceChildren(h('span', { class: 'lab' }, 'Show'), ...SCOPES.map(([k, label, hint]) => h('button', { class: 'chip', type: 'button', title: hint, 'data-scope': k, 'aria-pressed': String(S.scope.has(k)), onclick: () => { if (!S.scope.delete(k)) S.scope.add(k); refilter(); } }, label)));
    kinds.hidden = false;
  } else { kinds.hidden = true; kinds.replaceChildren(); }
  if (S.mode === 'ready' && (S.items.length || S.folders.length)) {
    frag.append(h('span', { class: 'sep', 'aria-hidden': 'true' }));
    let untagged = 0;
    for (const it of P) if (!tagsOf(it).length) untagged++;
    if (untagged) frag.append(h('button', { class: 'tag', type: 'button', 'aria-pressed': String(S.untagged), onclick: () => { S.untagged = !S.untagged; refilter(); $('chips').scrollLeft = 0; } }, 'untagged', h('b', null, untagged)));
    const rank = t => ({ all: 0, any: 1, not: 2 })[tagState(t)] ?? 3; // chips that are on come first: required, any of, left out
    const counts = new Map(S.rail);
    for (const set of [S.tags, S.anyTags, S.notTags]) for (const t of set) if (!counts.has(t)) counts.set(t, 0); // a tag that is on stays in the row (so it can be turned off) even if nothing shown has it
    const ranked = [...counts].sort((a, b) => rank(a[0]) - rank(b[0]) || byRank(a, b)); // then favorites, then the busiest
    for (const [t, n] of ranked) frag.append(tagChip(t, n));
    if (ranked.length >= 2) { // the mode button only makes sense once there is more than one tag to combine
      pill.hidden = false;
      pill.textContent = S.tagMode;
      pill.dataset.mode = S.tagMode;
      pill.setAttribute('aria-label', TAP_HINT[S.tagMode] + ' Tap to change.');
    }
  }
  $('chips').replaceChildren(frag);
}
/* One line that says how the search was understood, shown only when it goes beyond plain "all of these". */
function renderSummary() {
  const groups = parseQuery(S.q), box = $('qsum');
  const fancy = S.anyTags.size || S.notTags.size || groups.some(g => g.length > 1 || g[0].neg);
  if (!fancy || S.mode !== 'ready') { box.hidden = true; return; }
  const parts = [...S.tags];
  for (const g of groups) { const w = g.map(t => (t.neg ? 'not ' : '') + t.w); parts.push(w.length > 1 ? '(' + w.join(' or ') + ')' : w[0]); }
  if (S.anyTags.size) { const a = [...S.anyTags]; parts.push(a.length > 1 ? '(' + a.join(' or ') + ')' : a[0]); }
  for (const t of S.notTags) parts.push('not ' + t);
  box.textContent = 'Showing: ' + parts.join(' and ');
  box.hidden = false;
}

/* Thumbnails are read from the database only while their tile is near the screen. */
const io = new IntersectionObserver(entries => {
  for (const e of entries) { if (e.isIntersecting) thumbIn(e.target); else thumbOut(e.target); }
}, { rootMargin: '900px 0px' });
async function thumbIn(tile) {
  if (tile._cells) { folderThumbIn(tile); return; }
  tile._on = true;
  if (tile._url) return;
  const it = S.byId.get(tile.dataset.id);
  if (!it) return;
  const store = it.thumb ? 'thumbs' : it.kind === 'video' ? null : 'blobs';
  if (!store) return;
  let blob = null;
  try { blob = await dbGet(store, it.id); } catch (e) { return; }
  if (!blob || !tile._on || tile._url) return;
  tile._url = URL.createObjectURL(blob);
  tile._img.src = tile._url;
}
function thumbOut(tile) {
  if (tile._cells) { folderThumbOut(tile); return; }
  tile._on = false;
  if (!tile._url) return;
  tile._img.removeAttribute('src');
  URL.revokeObjectURL(tile._url);
  tile._url = null;
}
function makeTile(it) {
  const img = h('img', { alt: '', decoding: 'async', draggable: 'false' });
  const tile = h('button', { class: 'tile', type: 'button', 'data-id': it.id, 'aria-label': KIND[it.kind] + ': ' + it.name },
    it.thumb ? null : h('span', { class: 'ph' }, it.kind === 'video' ? 'VIDEO' : it.kind === 'gif' ? 'GIF' : 'IMAGE'),
    img,
    it.kind === 'gif' ? h('span', { class: 'badge' }, 'GIF') : null,
    it.kind === 'video' ? h('span', { class: 'badge' }, icon('play', 10), it.dur ? fmtDur(it.dur) : 'VIDEO') : null,
    h('span', { class: 'flag', 'aria-hidden': 'true', hidden: true }, h('i')),
    h('span', { class: 'pos', 'aria-hidden': 'true' }),
    h('span', { class: 'tick' }, icon('check', 14)));
  tile._img = img; tile._url = null; tile._on = false; tile._flag = tile.querySelector('.flag'); tile._fk = ''; tile._pos = tile.querySelector('.pos');
  tile.setAttribute('aria-label', KIND[it.kind] + ': ' + it.name);
  img.addEventListener('error', () => tile.classList.add('broken'));
  io.observe(tile);
  return tile;
}
/* A folder tile: up to four of its first files as a cover, its name and how many files it holds. */
function makeFolderTile(f) {
  const cells = [0, 1, 2, 3].map(() => h('img', { alt: '', decoding: 'async', draggable: 'false', hidden: true }));
  const cover = h('span', { class: 'fcover' }, cells), empty = h('span', { class: 'fempty' }, icon('folder', 34)), nm = h('b'), ct = h('i');
  const tile = h('button', { class: 'tile folder', type: 'button', 'data-id': f.id },
    cover, empty, h('span', { class: 'flabel' }, icon('folder', 14, true), nm, ct),
    h('span', { class: 'flag', 'aria-hidden': 'true', hidden: true }, h('i')));
  Object.assign(tile, { _cells: cells, _cover: cover, _empty: empty, _name: nm, _count: ct, _urls: [], _on: false, _gen: 0, _busy: -1, _nk: '', _ck: '', _flag: tile.querySelector('.flag'), _fk: '' });
  io.observe(tile);
  return tile;
}
function paintFolder(t, f) {
  const n = f.items.length, key = f.name + '|' + n;
  if (t._nk !== key) {
    t._nk = key; t._name.textContent = f.name; t._count.textContent = String(n);
    t.setAttribute('aria-label', 'Folder: ' + f.name + ', ' + plural(n, 'file'));
    t._empty.hidden = n > 0; t._cover.dataset.n = String(Math.min(n, 4));
    t._cells.forEach((c, i) => { c.hidden = i >= n; });
  }
  const ck = f.items.slice(0, 4).join(',');
  if (t._ck !== ck) { t._ck = ck; const was = t._on; folderThumbOut(t); if (was) folderThumbIn(t); } // the first files changed: load the new cover
}
function folderThumbIn(t) {
  t._on = true;
  if (t._urls.length || t._busy === t._gen) return;
  const f = S.fById.get(t.dataset.id);
  if (!f) return;
  const gen = t._gen;
  t._busy = gen;
  f.items.slice(0, 4).forEach(async (id, i) => {
    const it = S.byId.get(id), store = it && (it.thumb ? 'thumbs' : it.kind === 'video' ? null : 'blobs');
    if (!store) return;
    let blob = null;
    try { blob = await dbGet(store, id); } catch (e) { return; }
    if (!blob || !t._on || t._gen !== gen) return; // scrolled away or the cover changed while this was loading
    const u = URL.createObjectURL(blob);
    t._urls.push(u); t._cells[i].src = u;
  });
}
function folderThumbOut(t) {
  t._on = false; t._gen++; t._busy = -1;
  for (const u of t._urls) URL.revokeObjectURL(u);
  t._urls = [];
  for (const c of t._cells) c.removeAttribute('src');
}
/* The corner flag: the colors of this file's starred tags, up to three, favorites first. */
function flagColors(it) {
  const hit = tagsOf(it).filter(isStar).sort((a, b) => (isFav(b) - isFav(a)) || a.localeCompare(b));
  const out = [];
  for (const t of hit) { const c = tagColor(t); if (c && !out.includes(c)) out.push(c); if (out.length === 3) break; }
  return out;
}
function paintFlag(tile, it) {
  const cols = flagColors(it), key = cols.join(',');
  if (tile._fk === key) return;
  tile._fk = key;
  const fl = tile._flag;
  fl.hidden = !cols.length;
  if (!cols.length) { fl.firstChild.style.background = ''; return; }
  // Only the first half of the diagonal is visible (the triangle), shared out between the colors; the corner color gets a little extra.
  const cut = cols.length === 2 ? [0, 27, 100] : [0, 19, 35, 100];
  fl.firstChild.style.background = cols.length === 1 ? cols[0]
    : 'linear-gradient(135deg,' + cols.map((c, i) => `${c} ${cut[i]}% ${cut[i + 1]}%`).join(',') + ')';
  fl.dataset.n = cols.length;
}
/* The grid draws only the rows near the screen; the rows above and below are empty space of the same height (padding).
   So a library of 30,000 files costs the same to scroll through as one of 300. */
const GRID_PAD = 2;   // the grid's own top padding in style.css
const AHEAD = 10;     // rows kept drawn above and below what is on screen
let gridVis = [], drawn = { r0: 0, r1: 0, cols: 0, rows: 0 };
function gridGeometry() {
  const g = $('grid'), cs = getComputedStyle(g);
  const cols = Math.max(1, cs.gridTemplateColumns.split(' ').length);
  const gap = parseFloat(cs.rowGap) || 0;
  const inner = g.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
  return { cols, row: (inner - gap * (cols - 1)) / cols + gap }; // tiles are square, so a row is a tile plus one gap
}
function viewRows(row) { // first and last grid row that are on screen
  const top = $('grid').getBoundingClientRect().top + window.scrollY + GRID_PAD;
  return [Math.floor((window.scrollY - top) / row), Math.ceil((window.scrollY + window.innerHeight - top) / row)];
}
function layoutGrid() {
  const g = $('grid'), vis = gridVis, { cols, row } = gridGeometry();
  const rows = Math.ceil(vis.length / cols), [first, last] = viewRows(row);
  const r0 = Math.max(0, Math.min(rows, first - AHEAD)), r1 = Math.min(rows, Math.max(r0, last + AHEAD));
  const frag = document.createDocumentFragment(), keep = new Set();
  let pos = r0 * cols;
  for (const it of vis.slice(r0 * cols, r1 * cols)) {
    const isF = it.kind === 'folder';
    let t = tiles.get(it.id);
    if (!t) { t = isF ? makeFolderTile(it) : makeTile(it); tiles.set(it.id, t); }
    paintFlag(t, it);
    if (isF) paintFolder(t, it);
    else {
      const on = S.picked.has(it.id);
      t.classList.toggle('sel', on);
      t.classList.toggle('lift', S.lift === it.id);
      if (S.select) t.setAttribute('aria-pressed', String(on)); else t.removeAttribute('aria-pressed');
      t._pos.textContent = S.reorder ? String(pos + 1) : '';
    }
    pos++;
    keep.add(it.id);
    frag.append(t);
  }
  for (const [id, t] of tiles) if (!keep.has(id)) { io.unobserve(t); thumbOut(t); tiles.delete(id); } // tiles that left the window are let go
  g.style.paddingTop = (GRID_PAD + r0 * row) + 'px';
  g.style.paddingBottom = ((rows - r1) * row) + 'px';
  g.classList.toggle('selecting', S.select);
  g.classList.toggle('reordering', S.reorder);
  g.replaceChildren(frag);
  drawn = { r0, r1, cols, rows };
}
function renderGrid(vis) {
  gridVis = vis;
  layoutGrid();
  emptyState(S.mode === 'connecting' ? 'connecting' : S.mode === 'unavailable' ? 'unavailable'
    : vis.length ? null
    : S.folder ? (hasFilters() ? 'nomatch' : 'emptyfolder')
    : S.adding ? (hasFilters() ? 'nomatch' : 'noadd')
    : !S.items.length && !S.scope.size ? 'blank'
    : S.scope.size === 1 && S.scope.has('folder') && !S.folders.length && !hasFilters() ? 'nofolders' : 'nomatch');
}
let gridFrame = 0;
function gridMoved() { // scrolling or turning the phone: draw more rows once the screen gets near the edge of what is drawn
  if (gridFrame) return;
  gridFrame = requestAnimationFrame(() => {
    gridFrame = 0;
    if (!gridVis.length) return;
    const { cols, row } = gridGeometry(), [first, last] = viewRows(row);
    const edge = (first < drawn.r0 + 3 && drawn.r0 > 0) || (last > drawn.r1 - 3 && drawn.r1 < drawn.rows);
    if (edge || cols !== drawn.cols) layoutGrid();
  });
}
window.addEventListener('scroll', gridMoved, { passive: true });
window.addEventListener('resize', gridMoved);

function emptyState(kind) {
  const e = $('empty');
  if (!kind) { e.hidden = true; e.replaceChildren(); return; }
  const views = {
    connecting: () => [h('h2', null, 'Opening your shelf')],
    unavailable: () => [h('h2', null, "This browser can't keep files here"), h('p', null, 'Shelf stores everything in the phone\'s own database, which this browser has switched off. Private browsing does this. Open Shelf in a normal tab, or from the Home Screen.')],
    blank: () => [
      h('div', { class: 'eg' }, 'Tags look like this'),
      h('div', { class: 'ghosts', 'aria-hidden': 'true' }, ['road-trip', 'receipts', 'cat', 'reference', 'funny'].map(t => h('span', { class: 'tag sug' }, t))),
      h('h2', null, 'Nothing on the shelf yet'),
      h('p', null, 'Add photos, GIFs and videos from your phone. Give them tags as you add them, then find them by tag whenever you like. Everything stays on this phone.'),
      h('button', { class: 'btn primary', type: 'button', onclick: pickFiles }, 'Add files'),
    ],
    emptyfolder: () => [
      h('h2', null, 'This folder is empty'),
      h('p', null, 'Add files you already have on the shelf, or add new ones straight into it.'),
      h('div', { class: 'opts' }, h('button', { class: 'btn primary', type: 'button', onclick: () => beginAdding(S.folder) }, 'Add from shelf'), h('button', { class: 'btn', type: 'button', onclick: pickFiles }, 'Add new files')),
    ],
    noadd: () => [h('h2', null, 'Nothing to add'), h('p', null, 'Every file on the shelf is already in this folder.'), h('button', { class: 'btn', type: 'button', onclick: popView }, 'Back')],
    nofolders: () => [
      h('h2', null, 'No folders yet'),
      h('p', null, 'A folder holds files in an order you choose and has tags of its own. Make one here, or select files and tap Folder.'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => openNewFolder(true) }, 'New folder'),
    ],
    nomatch: () => [h('h2', null, 'No matches'), h('p', null, 'Nothing on the shelf fits these filters.'), h('button', { class: 'btn', type: 'button', onclick: clearFilters }, 'Clear filters')],
  };
  e.replaceChildren(...views[kind]());
  e.hidden = false;
}
function renderSelbar() {
  const ready = S.mode === 'ready', adding = !!S.adding, f = S.folder && S.fById.get(S.folder);
  $('selbar').hidden = !S.select;
  $('rbar').hidden = !S.reorder;
  $('fab').hidden = S.select || S.reorder || !ready || adding;
  $('selectBtn').hidden = !ready || adding || S.reorder || !(f ? f.items.length : S.items.length);
  $('selectBtn').textContent = S.select ? 'Done' : 'Select';
  const n = S.picked.size;
  $('selCount').textContent = adding ? (n ? n + ' to add' : 'Tap files to add') : n ? n + ' selected' : 'Tap to select';
  for (const id of ['selShare', 'selTag', 'selFolder', 'selRemove', 'selDel', 'selAdd']) $(id).disabled = !n;
  for (const id of ['selShare', 'selTag', 'selFolder', 'selDel']) $(id).hidden = adding;
  $('selRemove').hidden = !f || adding;
  $('selAdd').hidden = !adding;
  $('selAdd').textContent = n ? 'Add ' + n : 'Add';
  $('selAll').hidden = false;
  if (S.reorder) {
    $('rCount').textContent = S.lift ? 'Tap where it should go' : 'Tap a file to pick it up';
    $('rStart').disabled = $('rEnd').disabled = !S.lift;
  }
}
function renderStore() {
  const f = $('store');
  const u = S.usage;
  if (!u || S.mode !== 'ready' || !S.items.length) { f.hidden = true; return; }
  const bar = h('div', { class: 'meter' }, h('i'));
  bar.firstChild.style.width = (u.quota ? Math.min(100, libBytes() / u.quota * 100) : 1) + '%';
  f.replaceChildren(bar, h('span', null, `On this phone: ${fmtSize(libBytes())} saved`));
  f.hidden = false;
}
function renderSelection() {
  for (const [id, t] of tiles) { if (t._cells) continue; const on = S.picked.has(id); t.classList.toggle('sel', on); t.setAttribute('aria-pressed', String(on)); }
  renderSelbar();
}
function installNote() {
  const standalone = navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!ios || standalone || pref.get('installNote') === 'off') return;
  const n = $('note');
  n.replaceChildren(
    h('span', null, 'Add Shelf to your Home Screen first: tap Share, then Add to Home Screen. Files added in this browser tab will not appear in the installed app.'),
    h('button', { type: 'button', onclick: () => { pref.set('installNote', 'off'); n.hidden = true; } }, 'Got it'));
  n.hidden = false;
}

/* ---------- actions ---------- */
function setSelect(on) { S.select = on; if (on) { S.reorder = false; S.lift = null; } if (!on) S.picked.clear(); render(); }
function togglePick(id) { if (S.picked.has(id)) S.picked.delete(id); else S.picked.add(id); renderSelection(); }
function clearFilters() { S.q = ''; $('q').value = ''; S.type = 'all'; S.tags.clear(); S.anyTags.clear(); S.notTags.clear(); S.untagged = false; S.scope.clear(); refilter(); }
function pickFiles() { $('file').click(); }

/* ---------- search: tag suggestions ---------- */
const qInput = $('q');
/* What is being typed: the word at the end of the box (while there is no space after it) and whether "or" came just before it. */
function typing() {
  const raw = qInput.value, toks = tokenize(raw), last = toks[toks.length - 1];
  const open = last && last.end === raw.length ? last : null;
  const prev = open ? toks[toks.length - 2] : last;
  return {
    raw, open,
    token: open ? open.text.toLowerCase() : '',
    whole: raw.trim().toLowerCase().replace(/^[-#"“”]+/, '').replace(/["“”]/g, ''),
    neg: !!(open && open.pre.includes('-')),
    afterOr: !!(prev && isOr(prev)),
  };
}
/* A picked tag becomes a chip (required, any of, or left out, as the mode button says; a typed "-" leaves it out),
   except after a typed "or", where the tag is written into the box so the "or" keeps working. */
const pickHow = ty => ty.afterOr ? 'text' : ty.neg ? 'not' : S.tagMode;
const PICK_HINT = { all: 'tap to require', any: 'tap for any of', not: 'tap to leave out', text: 'tap to add' };
function suggestTags() {
  const ty = typing(), { token, whole } = ty;
  let list = [...S.rail].filter(([t]) => !tagState(t)); // tags on what is being looked at (files, or folders, or both)
  if (token) list = list.filter(([t]) => t.includes(token) || (whole && t.includes(whole)));
  list.sort((a, b) => (isFav(b[0]) - isFav(a[0])) || (Number(b[0].startsWith(token)) - Number(a[0].startsWith(token))) || byCount(a, b)); // favorites first
  return { list: list.slice(0, 8), token, ty };
}
function renderSuggest() {
  const box = $('suggest');
  if (document.activeElement !== qInput || S.mode !== 'ready') { box.hidden = true; return; }
  const { list, token, ty } = suggestTags();
  if (!list.length) { box.hidden = true; return; }
  box.replaceChildren(
    h('div', { class: 'lab' }, (token ? 'Tags' : 'Popular tags') + ' · ' + PICK_HINT[pickHow(ty)]),
    ...list.map(([t, n]) => h('button', { class: 'tag sug' + colorClass(t), style: colorStyle(t), type: 'button', onpointerdown: e => e.preventDefault(), onmousedown: e => e.preventDefault(), onclick: () => pickSuggestion(t) }, t, heart(t), h('b', null, n))));
  box.hidden = false;
}
function pickSuggestion(tag) {
  const ty = typing(), how = pickHow(ty);
  const before = ty.open ? ty.raw.slice(0, ty.open.start) : ty.raw; // everything except the word being typed
  if (how === 'text') {
    qInput.value = before + (ty.open ? ty.open.pre : '') + (tag.includes(' ') ? '"' + tag + '"' : tag) + ' ';
  } else {
    qInput.value = ty.whole && tag.includes(ty.whole) ? '' : before;
    ({ all: S.tags, any: S.anyTags, not: S.notTags })[how].add(tag);
  }
  S.q = qInput.value;
  refilter();
  $('chips').scrollLeft = 0;
  qInput.focus();
}
/* the ALL / ANY / NOT button in the search box: what tapping a tag does */
$('tagMode').addEventListener('pointerdown', e => e.preventDefault()); // keep the keyboard and suggestions open
$('tagMode').addEventListener('mousedown', e => e.preventDefault());
$('tagMode').addEventListener('click', () => {
  S.tagMode = TAP_MODES[(TAP_MODES.indexOf(S.tagMode) + 1) % TAP_MODES.length];
  toast(TAP_HINT[S.tagMode]);
  render();
});
qInput.addEventListener('focus', renderSuggest);
qInput.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== qInput) $('suggest').hidden = true; }, 200));

$('q').addEventListener('input', e => { S.q = e.target.value; refilter(); });
$('q').addEventListener('keydown', e => { if (e.key === 'Escape') { S.q = ''; e.target.value = ''; refilter(); } if (e.key === 'Enter') e.target.blur(); });
$('clearQ').addEventListener('click', () => { S.q = ''; $('q').value = ''; refilter(); $('q').focus(); });
$('selectBtn').addEventListener('click', () => setSelect(!S.select));
$('infoBtn').addEventListener('click', openInfo);
$('selAll').addEventListener('click', () => {
  const ids = visible().filter(e => e.kind !== 'folder').map(i => i.id);
  if (ids.length && ids.every(id => S.picked.has(id))) S.picked.clear(); else ids.forEach(id => S.picked.add(id));
  renderSelection();
});
$('selShare').addEventListener('click', () => shareItems([...S.picked]));
$('selTag').addEventListener('click', openBulkTag);
$('selDel').addEventListener('click', () => confirmDelete([...S.picked]));
$('selFolder').addEventListener('click', () => openFolderPicker([...S.picked]));
$('selAdd').addEventListener('click', finishAdding);
$('selRemove').addEventListener('click', async () => {
  const f = S.fById.get(S.folder);
  if (!f || !S.picked.size) return;
  try { const n = await removeFromFolder(f, [...S.picked]); setSelect(false); toast(`Took ${plural(n, 'file')} out of “${f.name}”. They are still on the shelf.`); }
  catch (e) { toast("Couldn't save that on this phone."); }
});
$('backBtn').addEventListener('click', popView);
$('rStart').addEventListener('click', () => liftTo('start'));
$('rEnd').addEventListener('click', () => liftTo('end'));
$('rDone').addEventListener('click', () => setReorder(false));
$('fab').addEventListener('click', pickFiles);
$('tagfile').addEventListener('change', e => {
  const f = e.target.files[0];
  e.target.value = '';
  onBackupFile(f);
});
$('file').addEventListener('change', e => {
  const files = [...e.target.files];
  e.target.value = '';
  if (files.length) openImport(files);
});

/* grid: tap to open, long-press to start selecting */
let lpTimer = 0, lpX = 0, lpY = 0, eatClick = false;
const grid = $('grid');
grid.addEventListener('pointerdown', e => {
  const t = e.target.closest('.tile');
  if (!t || S.select || S.reorder || t.classList.contains('folder')) return;
  lpX = e.clientX; lpY = e.clientY;
  lpTimer = setTimeout(() => { eatClick = true; setSelect(true); togglePick(t.dataset.id); }, 480);
});
grid.addEventListener('pointermove', e => { if (lpTimer && Math.hypot(e.clientX - lpX, e.clientY - lpY) > 10) { clearTimeout(lpTimer); lpTimer = 0; } });
for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) grid.addEventListener(ev, () => { clearTimeout(lpTimer); lpTimer = 0; if (eatClick) setTimeout(() => { eatClick = false; }, 350); });
grid.addEventListener('contextmenu', e => e.preventDefault());
grid.addEventListener('click', e => {
  const t = e.target.closest('.tile');
  if (!t) return;
  if (eatClick) { eatClick = false; return; }
  const id = t.dataset.id;
  if (t.classList.contains('folder')) openFolder(id);
  else if (S.reorder) reorderTap(id);
  else if (S.select) togglePick(id);
  else openViewer(id);
});

/* viewer controls */
$('vClose').addEventListener('click', closeViewer);
$('vPrev').addEventListener('click', () => navigate(-1));
$('vNext').addEventListener('click', () => navigate(1));
$('vDel').addEventListener('click', () => { if (S.viewing) confirmDelete([S.viewing]); });
$('vShare').addEventListener('click', () => {
  const it = S.byId.get(S.viewing), r = vs.recs.get(S.viewing);
  if (!it) return;
  if (r && r.blob) shareFiles([new File([r.blob], fileNameFor(it), { type: it.mime || r.blob.type })]); else shareItems([it.id]);
});

document.addEventListener('keydown', e => {
  const typing = /^(INPUT|TEXTAREA)$/.test((e.target || {}).tagName || '');
  if (e.key === 'Escape') {
    if (!$('scrim').hidden) closeSheet();
    else if (!$('viewer').hidden) { if (isFull()) setFull(false); else closeViewer(); }
    else if (S.reorder) setReorder(false);
    else if (S.select && !S.adding) setSelect(false);
    else if (S.folder || S.adding) popView();
  } else if (!typing && !$('viewer').hidden && $('scrim').hidden) {
    if (e.key === 'ArrowLeft') navigate(-1);
    if (e.key === 'ArrowRight') navigate(1);
    if (e.key === 'f') setFull(!isFull());
    if (e.key === '+' || e.key === '=') zoomKey(1);
    if (e.key === '-') zoomKey(-1);
    if (e.key === '0') zoomKey(0);
  }
});

/* Keep the viewer and the sheets inside the part of the screen that is really visible. When the on-screen keyboard opens, the
   phone reports a shorter visible area and may also slide the page up to keep the text box in view; the viewer and sheets are
   then placed exactly on that area (top and height) instead of on the whole screen, so nothing ends up above or under it. */
if (window.visualViewport) {
  const vv = window.visualViewport, root = document.documentElement;
  const fit = () => {
    const up = window.innerHeight - vv.height > 150 && vv.scale < 1.05; // a keyboard, not a pinched page or a toolbar that came and went
    if (up) { root.style.setProperty('--vvt', Math.max(0, Math.round(vv.offsetTop)) + 'px'); root.style.setProperty('--vvh', Math.round(vv.height) + 'px'); }
    else { root.style.removeProperty('--vvt'); root.style.removeProperty('--vvh'); }
    root.classList.toggle('kb', up);
  };
  vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit);
}
// tapping the picture while the keyboard is up puts the keyboard away
$('vStage').addEventListener('pointerdown', () => { const a = document.activeElement; if (a && a.matches && a.matches('input, textarea') && $('vPanel').contains(a)) a.blur(); }, { passive: true });

render();
init();
})();
