'use strict';

/* ============================================================
 * X2D Dmitrii — registro entrate e costi
 * Dati in IndexedDB: movimenti, screenshot (Blob), link progetto.
 * ============================================================ */

const DB_NAME = 'x2d-dmitrii';
const DB_VERSION = 1;
const MAX_IMG_SIDE = 2000;          // lato massimo dopo il ridimensionamento
const KEEP_ORIGINAL_UNDER = 600e3;  // sotto questa dimensione l'immagine resta com'è

const $ = (s) => document.querySelector(s);
const eur = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });
const fmtMoney = (cents) => eur.format(cents / 100);
const fmtDate = (iso) => new Date(iso + 'T00:00:00').toLocaleDateString('it-IT', { day: '2-digit', month: 'short', year: 'numeric' });
const monthLabel = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
};
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const todayISO = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

/* ---------------- IndexedDB ---------------- */

let db;
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('entries')) d.createObjectStore('entries', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('shots')) d.createObjectStore('shots', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function tx(stores, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let result;
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
    result = fn(t);
  });
}
const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const getAll = (store) => tx([store], 'readonly', (t) => reqP(t.objectStore(store).getAll())).then((p) => p);

/* ---------------- Stato ---------------- */

let entries = [];
let projectLinks = [];
const shotURLs = new Map(); // id -> objectURL (cache)

// stato del modulo
let editingId = null;
let formShots = [];  // { id, blob?, isNew }
let formLinks = [];  // { url, label }

/* ---------------- Utilità ---------------- */

function normalizeURL(raw) {
  let s = (raw || '').trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.href;
  } catch { return null; }
}
const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };

function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'text') n.textContent = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null) n.append(c instanceof Node ? c : document.createTextNode(c));
  return n;
}

async function shotURL(id) {
  if (shotURLs.has(id)) return shotURLs.get(id);
  const rec = await tx(['shots'], 'readonly', (t) => reqP(t.objectStore('shots').get(id)));
  if (!rec) return null;
  const url = URL.createObjectURL(rec.blob);
  shotURLs.set(id, url);
  return url;
}

async function compressImage(file) {
  if (file.size <= KEEP_ORIGINAL_UNDER) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, MAX_IMG_SIDE / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(bmp, 0, 0, w, h);
    bmp.close && bmp.close();
    const blob = await new Promise((r) => c.toBlob(r, 'image/webp', 0.9));
    if (blob && blob.type === 'image/webp' && blob.size < file.size) return blob;
    const jpg = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88));
    return jpg && jpg.size < file.size ? jpg : file;
  } catch {
    return file;
  }
}

const blobToDataURL = (blob) => new Promise((res, rej) => {
  const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob);
});
const dataURLToBlob = (d) => fetch(d).then((r) => r.blob());

function download(name, content, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = el('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ---------------- Viewer immagini ---------------- */

function openViewer(url) {
  $('#viewer-img').src = url;
  $('#viewer').showModal();
}

/* ---------------- Modulo ---------------- */

function resetForm() {
  editingId = null;
  formShots.forEach((s) => s.isNew && s.previewURL && URL.revokeObjectURL(s.previewURL));
  formShots = [];
  formLinks = [];
  $('#entry-form').reset();
  $('#f-id').value = '';
  $('#f-date').value = todayISO();
  $('#form-title').textContent = 'Nuovo movimento';
  $('#btn-save').textContent = 'Aggiungi';
  $('#btn-cancel').hidden = true;
  renderFormShots();
  renderFormLinks();
}

function startEdit(id) {
  const e = entries.find((x) => x.id === id);
  if (!e) return;
  resetForm();
  editingId = id;
  document.querySelector(`input[name="type"][value="${e.type}"]`).checked = true;
  $('#f-date').value = e.date;
  $('#f-amount').value = (e.amount / 100).toFixed(2);
  $('#f-desc').value = e.desc;
  $('#f-cat').value = e.cat || '';
  $('#f-note').value = e.note || '';
  formShots = (e.shots || []).map((sid) => ({ id: sid, isNew: false }));
  formLinks = (e.links || []).map((l) => ({ ...l }));
  $('#form-title').textContent = 'Modifica movimento';
  $('#btn-save').textContent = 'Salva modifiche';
  $('#btn-cancel').hidden = false;
  renderFormShots();
  renderFormLinks();
  $('#entry-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('#f-desc').focus({ preventScroll: true });
}

async function addFilesToForm(files) {
  const imgs = [...files].filter((f) => f.type.startsWith('image/'));
  for (const f of imgs) {
    const blob = await compressImage(f);
    formShots.push({ id: uid(), blob, isNew: true, previewURL: URL.createObjectURL(blob) });
  }
  if (imgs.length) renderFormShots();
}

async function renderFormShots() {
  const box = $('#shot-preview');
  box.replaceChildren();
  for (const s of formShots) {
    const url = s.isNew ? s.previewURL : await shotURL(s.id);
    if (!url) continue;
    box.append(el('div', { class: 'thumb' },
      el('img', { src: url, alt: 'Screenshot', onclick: () => openViewer(url) }),
      el('button', {
        type: 'button', 'aria-label': 'Rimuovi screenshot', text: '✕',
        onclick: () => {
          if (s.isNew) URL.revokeObjectURL(s.previewURL);
          formShots = formShots.filter((x) => x !== s);
          renderFormShots();
        },
      })));
  }
}

function linkItem(l, onRemove) {
  return el('li', {},
    el('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer', title: l.url, text: l.label || l.url }),
    l.label ? el('span', { class: 'host', text: hostOf(l.url) }) : null,
    onRemove ? el('button', { type: 'button', class: 'danger', 'aria-label': 'Rimuovi link', text: '✕', onclick: onRemove }) : null);
}

function renderFormLinks() {
  $('#link-preview').replaceChildren(...formLinks.map((l, i) =>
    linkItem(l, () => { formLinks.splice(i, 1); renderFormLinks(); })));
}

function addFormLink() {
  const url = normalizeURL($('#f-link-url').value);
  if (!url) { $('#f-link-url').setCustomValidity('Inserisci un link valido (http/https)'); $('#f-link-url').reportValidity(); return; }
  formLinks.push({ url, label: $('#f-link-label').value.trim() });
  $('#f-link-url').value = ''; $('#f-link-label').value = '';
  renderFormLinks();
  $('#f-link-url').focus();
}

async function saveForm(ev) {
  ev.preventDefault();
  // un link scritto ma non ancora aggiunto viene incluso automaticamente
  if ($('#f-link-url').value.trim()) {
    const url = normalizeURL($('#f-link-url').value);
    if (!url) { $('#f-link-url').setCustomValidity('Link non valido'); $('#f-link-url').reportValidity(); return; }
    formLinks.push({ url, label: $('#f-link-label').value.trim() });
  }
  const amount = Math.round(parseFloat($('#f-amount').value) * 100);
  if (!(amount > 0)) return;

  const prev = editingId ? entries.find((x) => x.id === editingId) : null;
  const entry = {
    id: editingId || uid(),
    type: document.querySelector('input[name="type"]:checked').value,
    date: $('#f-date').value,
    amount,
    desc: $('#f-desc').value.trim(),
    cat: $('#f-cat').value.trim(),
    note: $('#f-note').value.trim(),
    links: formLinks,
    shots: formShots.map((s) => s.id),
    created: prev ? prev.created : Date.now(),
    updated: Date.now(),
  };
  const removed = prev ? (prev.shots || []).filter((id) => !entry.shots.includes(id)) : [];
  const added = formShots.filter((s) => s.isNew);

  await tx(['entries', 'shots'], 'readwrite', (t) => {
    t.objectStore('entries').put(entry);
    const ss = t.objectStore('shots');
    added.forEach((s) => ss.put({ id: s.id, blob: s.blob }));
    removed.forEach((id) => ss.delete(id));
  });
  removed.forEach((id) => { const u = shotURLs.get(id); if (u) URL.revokeObjectURL(u); shotURLs.delete(id); });
  added.forEach((s) => { shotURLs.set(s.id, s.previewURL); s.isNew = false; });

  if (prev) entries[entries.indexOf(prev)] = entry; else entries.push(entry);
  formShots = []; // gli objectURL ora appartengono alla cache
  resetForm();
  renderAll();
}

async function deleteEntry(id) {
  const e = entries.find((x) => x.id === id);
  if (!e || !confirm(`Eliminare “${e.desc}” (${fmtMoney(e.amount)})?`)) return;
  await tx(['entries', 'shots'], 'readwrite', (t) => {
    t.objectStore('entries').delete(id);
    (e.shots || []).forEach((sid) => t.objectStore('shots').delete(sid));
  });
  (e.shots || []).forEach((sid) => { const u = shotURLs.get(sid); if (u) URL.revokeObjectURL(u); shotURLs.delete(sid); });
  entries = entries.filter((x) => x.id !== id);
  if (editingId === id) resetForm();
  $('#detail').open && $('#detail').close();
  renderAll();
}

/* ---------------- Dettaglio ---------------- */

async function showDetail(id) {
  const e = entries.find((x) => x.id === id);
  if (!e) return;
  const thumbs = el('div', { class: 'thumbs' });
  for (const sid of e.shots || []) {
    const url = await shotURL(sid);
    if (url) thumbs.append(el('div', { class: 'thumb' }, el('img', { src: url, alt: 'Screenshot', onclick: () => openViewer(url) })));
  }
  $('#detail-body').replaceChildren(...[
    el('h2', { text: e.desc }),
    el('div', { class: 'detail-amt ' + (e.type === 'in' ? 'pos' : 'neg'), text: (e.type === 'in' ? '+ ' : '− ') + fmtMoney(e.amount) }),
    el('p', { class: 'detail-meta', text: [e.type === 'in' ? 'Entrata' : 'Costo', fmtDate(e.date), e.cat].filter(Boolean).join(' · ') }),
    e.note ? el('p', { class: 'detail-note', text: e.note }) : null,
    el('h3', { text: `Screenshot (${(e.shots || []).length})` }),
    (e.shots || []).length ? thumbs : el('p', { class: 'detail-meta', text: 'Nessuno screenshot.' }),
    el('h3', { text: `Link (${(e.links || []).length})` }),
    (e.links || []).length ? el('ul', { class: 'links' }, e.links.map((l) => linkItem(l))) : el('p', { class: 'detail-meta', text: 'Nessun link.' }),
    el('div', { class: 'form-actions', style: 'margin-top:16px' },
      el('button', { type: 'button', text: 'Modifica', onclick: () => { $('#detail').close(); startEdit(e.id); } }),
      el('button', { type: 'button', class: 'danger', text: 'Elimina', onclick: () => deleteEntry(e.id) })),
  ].filter(Boolean));
  $('#detail').showModal();
}

/* ---------------- Filtri ---------------- */

function filtered() {
  const period = $('#flt-period').value;
  const type = $('#flt-type').value;
  const cat = $('#flt-cat').value;
  const q = $('#flt-q').value.trim().toLowerCase();
  return entries.filter((e) => {
    if (period && !e.date.startsWith(period)) return false;
    if (type && e.type !== type) return false;
    if (cat && (e.cat || '') !== cat) return false;
    if (q) {
      const hay = [e.desc, e.cat, e.note, ...(e.links || []).flatMap((l) => [l.url, l.label])].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }).sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created);
}

function refreshFilterOptions() {
  const pSel = $('#flt-period'), cSel = $('#flt-cat');
  const pVal = pSel.value, cVal = cSel.value;
  const months = [...new Set(entries.map((e) => e.date.slice(0, 7)))].sort().reverse();
  const years = [...new Set(months.map((m) => m.slice(0, 4)))];
  pSel.replaceChildren(el('option', { value: '', text: 'Tutto il periodo' }));
  years.forEach((y) => {
    pSel.append(el('option', { value: y, text: `Anno ${y}` }));
    months.filter((m) => m.startsWith(y)).forEach((m) => pSel.append(el('option', { value: m, text: '  ' + monthLabel(m) })));
  });
  pSel.value = [...pSel.options].some((o) => o.value === pVal) ? pVal : '';

  const cats = [...new Set(entries.map((e) => e.cat).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'it'));
  cSel.replaceChildren(el('option', { value: '', text: 'Tutte le categorie' }), ...cats.map((c) => el('option', { value: c, text: c })));
  cSel.value = cats.includes(cVal) ? cVal : '';
  $('#cat-list').replaceChildren(...cats.map((c) => el('option', { value: c })));
}

/* ---------------- Render ---------------- */

function renderSummary(list) {
  const tin = list.filter((e) => e.type === 'in').reduce((s, e) => s + e.amount, 0);
  const tout = list.filter((e) => e.type === 'out').reduce((s, e) => s + e.amount, 0);
  const bal = tin - tout;
  $('#sum-in').textContent = fmtMoney(tin);
  $('#sum-out').textContent = fmtMoney(tout);
  $('#sum-bal').textContent = fmtMoney(bal);
  $('#sum-bal').className = 'value ' + (bal > 0 ? 'pos' : bal < 0 ? 'neg' : '');
  $('#sum-margin').textContent = tin ? (bal / tin * 100).toLocaleString('it-IT', { maximumFractionDigits: 1 }) + ' %' : '–';
  const p = $('#flt-period').value;
  const filt = [$('#flt-type').value, $('#flt-cat').value, $('#flt-q').value.trim()].some(Boolean);
  $('#period-note').textContent =
    `${list.length} movimenti · ${p ? (p.length === 4 ? 'anno ' + p : monthLabel(p)) : 'tutto il periodo'}${filt ? ' · filtri attivi' : ''}`;
}

function renderRows(list) {
  $('#rows').replaceChildren(...list.map((e) => {
    const ns = (e.shots || []).length, nl = (e.links || []).length;
    return el('tr', { onclick: () => showDetail(e.id), tabindex: 0, onkeydown: (ev) => { if (ev.key === 'Enter') showDetail(e.id); } },
      el('td', { style: 'white-space:nowrap', text: fmtDate(e.date) }),
      el('td', {}, e.desc, e.note ? el('span', { class: 'note', text: e.note.length > 80 ? e.note.slice(0, 80) + '…' : e.note }) : null),
      el('td', {}, e.cat ? el('span', { class: 'tag', text: e.cat }) : ''),
      el('td', {}, el('span', { class: 'att', title: `${ns} screenshot, ${nl} link`, text: [ns ? `🖼 ${ns}` : '', nl ? `🔗 ${nl}` : ''].filter(Boolean).join('  ') || '–' })),
      el('td', { class: 'num ' + (e.type === 'in' ? 'pos' : 'neg'), text: (e.type === 'in' ? '+ ' : '− ') + fmtMoney(e.amount) }),
      el('td', { class: 'actions' },
        el('button', { type: 'button', class: 'ghost', text: 'Modifica', onclick: (ev) => { ev.stopPropagation(); startEdit(e.id); } }),
        ' ',
        el('button', { type: 'button', class: 'danger', 'aria-label': 'Elimina', text: '✕', onclick: (ev) => { ev.stopPropagation(); deleteEntry(e.id); } })));
  }));
  $('#empty').hidden = list.length > 0;
  $('#empty').textContent = entries.length ? 'Nessun movimento corrisponde ai filtri.' : 'Nessun movimento. Aggiungi la prima entrata o il primo costo.';
}

function renderCategories(list) {
  const map = new Map();
  list.filter((e) => e.type === 'out').forEach((e) => map.set(e.cat || 'Senza categoria', (map.get(e.cat || 'Senza categoria') || 0) + e.amount));
  const rows = [...map.entries()].sort((a, b) => b[1] - a[1]);
  const max = rows.length ? rows[0][1] : 1;
  $('#cat-breakdown').replaceChildren(...(rows.length ? rows.map(([name, v]) =>
    el('li', {},
      el('span', { class: 'name', title: name, text: name }),
      el('span', { class: 'bar' }, el('i', { style: `width:${(v / max * 100).toFixed(1)}%` })),
      el('span', { class: 'amt', text: fmtMoney(v) })))
    : [el('li', { class: 'detail-meta', text: 'Nessun costo nel periodo selezionato.' })]));
}

function renderChart(list) {
  const canvas = $('#chart');
  const css = getComputedStyle(document.documentElement);
  const C = (v) => css.getPropertyValue(v).trim();
  const dpr = window.devicePixelRatio || 1;
  const W = canvas.clientWidth, H = 240;
  canvas.width = W * dpr; canvas.height = H * dpr;
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  g.font = '12px system-ui, sans-serif';

  // mesi continui dal primo all'ultimo (max 18 più recenti)
  const ms = list.map((e) => e.date.slice(0, 7)).sort();
  if (!ms.length) {
    g.fillStyle = C('--muted'); g.textAlign = 'center';
    g.fillText('Nessun dato da mostrare', W / 2, H / 2);
    return;
  }
  const months = [];
  let [y, m] = ms[0].split('-').map(Number);
  const last = ms[ms.length - 1];
  while (true) {
    const k = `${y}-${String(m).padStart(2, '0')}`;
    months.push(k);
    if (k >= last) break;
    if (++m > 12) { m = 1; y++; }
  }
  const agg = new Map(months.map((k) => [k, { in: 0, out: 0 }]));
  list.forEach((e) => { agg.get(e.date.slice(0, 7))[e.type] += e.amount; });
  let cum = 0;
  // il saldo cumulato parte da tutto ciò che precede la finestra visibile
  const shown = months.slice(-18);
  months.slice(0, months.length - shown.length).forEach((k) => { cum += agg.get(k).in - agg.get(k).out; });
  const data = shown.map((k) => { const a = agg.get(k); cum += a.in - a.out; return { k, ...a, cum }; });

  // scala "arrotondata" (1, 2, 5 × 10^n) per etichette leggibili
  const rawMax = Math.max(1, ...data.flatMap((d) => [d.in, d.out, d.cum]));
  const rawMin = Math.min(0, ...data.map((d) => d.cum));
  const rough = (rawMax - rawMin) / 4;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * pow).find((k) => k >= rough);
  const minV = Math.floor(rawMin / step) * step;
  const maxV = Math.ceil(rawMax / step) * step;
  const ticks = Math.round((maxV - minV) / step);
  const padL = 64, padR = 10, padT = 10, padB = 28;
  const pw = W - padL - padR, ph = H - padT - padB;
  const yOf = (v) => padT + ph * (1 - (v - minV) / (maxV - minV));

  // griglia
  g.strokeStyle = C('--line'); g.fillStyle = C('--muted'); g.lineWidth = 1; g.textAlign = 'right'; g.textBaseline = 'middle';
  for (let i = 0; i <= ticks; i++) {
    const v = minV + step * i;
    const yy = Math.round(yOf(v)) + .5;
    g.beginPath(); g.moveTo(padL, yy); g.lineTo(W - padR, yy); g.stroke();
    g.fillText(eur.format(Math.round(v / 100)).replace(/,00/, ''), padL - 6, yy);
  }
  if (minV < 0) { g.strokeStyle = C('--muted'); const y0 = Math.round(yOf(0)) + .5; g.beginPath(); g.moveTo(padL, y0); g.lineTo(W - padR, y0); g.stroke(); }

  const slot = pw / data.length;
  const bw = Math.max(2, Math.min(22, slot * 0.32));
  g.textAlign = 'center'; g.textBaseline = 'top';
  const every = Math.ceil(data.length / Math.max(1, Math.floor(pw / 56)));
  data.forEach((d, i) => {
    const cx = padL + slot * i + slot / 2;
    const y0 = yOf(0);
    g.fillStyle = C('--pos'); g.fillRect(cx - bw - 1, yOf(d.in), bw, y0 - yOf(d.in));
    g.fillStyle = C('--neg'); g.fillRect(cx + 1, yOf(d.out), bw, y0 - yOf(d.out));
    if (i % every === 0) {
      const [yy, mm] = d.k.split('-').map(Number);
      g.fillStyle = C('--muted');
      g.fillText(new Date(yy, mm - 1, 1).toLocaleDateString('it-IT', { month: 'short' }) + ' ' + String(yy).slice(2), cx, H - padB + 8);
    }
  });
  g.strokeStyle = C('--bal'); g.lineWidth = 2; g.beginPath();
  data.forEach((d, i) => { const cx = padL + slot * i + slot / 2; i ? g.lineTo(cx, yOf(d.cum)) : g.moveTo(cx, yOf(d.cum)); });
  g.stroke();
  g.fillStyle = C('--bal');
  data.forEach((d, i) => { g.beginPath(); g.arc(padL + slot * i + slot / 2, yOf(d.cum), 3, 0, Math.PI * 2); g.fill(); });
}

function renderProjectLinks() {
  const ul = $('#project-links');
  ul.replaceChildren(...(projectLinks.length
    ? projectLinks.map((l, i) => linkItem(l, async () => {
        if (!confirm(`Rimuovere il link “${l.label || l.url}”?`)) return;
        projectLinks.splice(i, 1); await saveProjectLinks(); renderProjectLinks();
      }))
    : [el('li', { class: 'empty-note', text: 'Aggiungi qui i link utili del progetto (negozio, fornitori, documenti…).' })]));
}
const saveProjectLinks = () => tx(['meta'], 'readwrite', (t) => t.objectStore('meta').put({ key: 'projectLinks', value: projectLinks }));

async function addProjectLink() {
  const inp = $('#p-link-url');
  const url = normalizeURL(inp.value);
  if (!url) { inp.setCustomValidity('Inserisci un link valido (http/https)'); inp.reportValidity(); return; }
  projectLinks.push({ url, label: $('#p-link-label').value.trim() });
  inp.value = ''; $('#p-link-label').value = '';
  await saveProjectLinks();
  renderProjectLinks();
}

function renderAll() {
  refreshFilterOptions();
  const list = filtered();
  renderSummary(list);
  renderRows(list);
  renderCategories(list);
  // il grafico ignora il filtro di periodo per mostrare l'andamento, ma rispetta gli altri filtri
  const p = $('#flt-period').value;
  $('#flt-period').value = '';
  const chartList = filtered();
  $('#flt-period').value = p;
  renderChart(chartList);
}

/* ---------------- Esporta / importa ---------------- */

function exportCSV() {
  const list = filtered();
  const esc = (v) => { const s = String(v ?? ''); return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const head = ['Data', 'Tipo', 'Descrizione', 'Categoria', 'Importo', 'Note', 'Link', 'Screenshot'];
  const lines = list.map((e) => [
    e.date, e.type === 'in' ? 'Entrata' : 'Costo', e.desc, e.cat,
    ((e.type === 'in' ? 1 : -1) * e.amount / 100).toFixed(2).replace('.', ','),
    e.note, (e.links || []).map((l) => l.url).join(' '), (e.shots || []).length,
  ].map(esc).join(';'));
  download(`x2d-dmitrii-movimenti-${todayISO()}.csv`, '﻿' + [head.join(';'), ...lines].join('\r\n'), 'text/csv;charset=utf-8');
}

async function exportJSON() {
  const shots = await getAll('shots');
  const out = { app: 'x2d-dmitrii', version: 1, exported: new Date().toISOString(), entries, projectLinks, shots: {} };
  for (const s of shots) out.shots[s.id] = await blobToDataURL(s.blob);
  download(`x2d-dmitrii-backup-${todayISO()}.json`, JSON.stringify(out), 'application/json');
}

async function importJSON(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { alert('File non valido.'); return; }
  if (!data || data.app !== 'x2d-dmitrii' || !Array.isArray(data.entries)) { alert('Questo file non è un backup di X2D Dmitrii.'); return; }
  if (!confirm(`Ripristinare il backup del ${new Date(data.exported).toLocaleString('it-IT')}?\n` +
    `${data.entries.length} movimenti. I dati attuali verranno sostituiti.`)) return;

  const shotRecs = [];
  for (const [id, d] of Object.entries(data.shots || {})) {
    if (typeof d === 'string' && d.startsWith('data:image/')) shotRecs.push({ id, blob: await dataURLToBlob(d) });
  }
  const clean = data.entries.filter((e) => e && e.id && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && (e.type === 'in' || e.type === 'out'))
    .map((e) => ({
      ...e,
      amount: Math.round(Number(e.amount)) || 0,
      links: (e.links || []).map((l) => ({ url: normalizeURL(l.url), label: String(l.label || '') })).filter((l) => l.url),
      shots: (e.shots || []).filter((id) => shotRecs.some((s) => s.id === id)),
    }));
  const plinks = (data.projectLinks || []).map((l) => ({ url: normalizeURL(l.url), label: String(l.label || '') })).filter((l) => l.url);

  await tx(['entries', 'shots', 'meta'], 'readwrite', (t) => {
    t.objectStore('entries').clear(); t.objectStore('shots').clear();
    clean.forEach((e) => t.objectStore('entries').put(e));
    shotRecs.forEach((s) => t.objectStore('shots').put(s));
    t.objectStore('meta').put({ key: 'projectLinks', value: plinks });
  });
  shotURLs.forEach((u) => URL.revokeObjectURL(u)); shotURLs.clear();
  entries = clean; projectLinks = plinks;
  resetForm(); renderProjectLinks(); renderAll();
}

/* ---------------- Avvio ---------------- */

async function init() {
  db = await openDB();
  entries = await getAll('entries');
  const meta = await tx(['meta'], 'readonly', (t) => reqP(t.objectStore('meta').get('projectLinks')));
  projectLinks = meta ? meta.value : [];

  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  $('#entry-form').addEventListener('submit', saveForm);
  $('#btn-cancel').addEventListener('click', resetForm);
  $('#f-shots').addEventListener('change', (e) => { addFilesToForm(e.target.files); e.target.value = ''; });
  $('#btn-add-link').addEventListener('click', addFormLink);
  $('#btn-add-plink').addEventListener('click', addProjectLink);
  for (const [inp, fn] of [['#f-link-url', addFormLink], ['#f-link-label', addFormLink], ['#p-link-url', addProjectLink], ['#p-link-label', addProjectLink]]) {
    $(inp).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); fn(); } });
    $(inp).addEventListener('input', (e) => e.target.setCustomValidity(''));
  }

  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('over')));
  drop.addEventListener('drop', (e) => { e.preventDefault(); addFilesToForm(e.dataTransfer.files); });
  // incolla screenshot ovunque sulla pagina (se nessun dialog è aperto)
  document.addEventListener('paste', (e) => {
    if (document.querySelector('dialog[open]')) return;
    const files = [...(e.clipboardData?.items || [])].filter((i) => i.kind === 'file' && i.type.startsWith('image/')).map((i) => i.getAsFile());
    if (files.length) { e.preventDefault(); addFilesToForm(files); drop.scrollIntoView({ block: 'nearest' }); }
  });

  ['#flt-period', '#flt-type', '#flt-cat'].forEach((s) => $(s).addEventListener('change', renderAll));
  $('#flt-q').addEventListener('input', renderAll);
  $('#btn-export-csv').addEventListener('click', exportCSV);
  $('#btn-export-json').addEventListener('click', exportJSON);
  $('#file-import').addEventListener('change', (e) => { if (e.target.files[0]) importJSON(e.target.files[0]); e.target.value = ''; });
  $('#viewer').addEventListener('click', (e) => { if (e.target.id === 'viewer' || e.target.id === 'viewer-img') $('#viewer').close(); });
  $('#detail').addEventListener('click', (e) => { if (e.target.id === 'detail') $('#detail').close(); });
  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(renderAll, 120); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', renderAll);

  resetForm();
  renderProjectLinks();
  renderAll();
}

init().catch((err) => {
  console.error(err);
  document.body.prepend(el('p', { style: 'background:#c4362c;color:#fff;padding:12px;margin:0', text: 'Impossibile aprire il database del browser: ' + err.message }));
});
