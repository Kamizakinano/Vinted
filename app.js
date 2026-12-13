'use strict';

/* ============================================================
 * X2D Dmitrii — registro entrate e costi
 * Dati in IndexedDB: movimenti, screenshot (Blob), link progetto.
 * ============================================================ */

const APP_VERSION = '6';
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

/* ---------------- Archivio: locale (IndexedDB) ---------------- */

function idbOpen() {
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
const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

class LocalStore {
  get mode() { return 'local'; }
  async open() {
    this.db = await idbOpen();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  }
  tx(stores, mode, fn) {
    return new Promise((resolve, reject) => {
      const t = this.db.transaction(stores, mode);
      let result;
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
      result = fn(t);
    });
  }
  async load() {
    const entries = await this.tx(['entries'], 'readonly', (t) => reqP(t.objectStore('entries').getAll()));
    const meta = await this.tx(['meta'], 'readonly', (t) => reqP(t.objectStore('meta').get('projectLinks')));
    return { entries, projectLinks: meta ? meta.value : [] };
  }
  async getShotBlob(id) {
    const rec = await this.tx(['shots'], 'readonly', (t) => reqP(t.objectStore('shots').get(id)));
    return rec ? rec.blob : null;
  }
  saveEntry(entry, added, removed) {
    return this.tx(['entries', 'shots'], 'readwrite', (t) => {
      t.objectStore('entries').put(entry);
      added.forEach((s) => t.objectStore('shots').put({ id: s.id, blob: s.blob }));
      removed.forEach((id) => t.objectStore('shots').delete(id));
    });
  }
  deleteEntry(entry) {
    return this.tx(['entries', 'shots'], 'readwrite', (t) => {
      t.objectStore('entries').delete(entry.id);
      (entry.shots || []).forEach((sid) => t.objectStore('shots').delete(sid));
    });
  }
  saveProjectLinks(links) {
    return this.tx(['meta'], 'readwrite', (t) => t.objectStore('meta').put({ key: 'projectLinks', value: links }));
  }
  replaceAll(newEntries, shotRecs, links) {
    return this.tx(['entries', 'shots', 'meta'], 'readwrite', (t) => {
      t.objectStore('entries').clear(); t.objectStore('shots').clear();
      newEntries.forEach((e) => t.objectStore('entries').put(e));
      shotRecs.forEach((r) => t.objectStore('shots').put(r));
      t.objectStore('meta').put({ key: 'projectLinks', value: links });
    });
  }
}

/* ---------------- Archivio: server (Supabase) ---------------- */

const BUCKET = 'shots';
// il campo "desc" è una parola riservata in SQL: sul server si chiama "descr"
const toRow = (e) => ({
  id: e.id, type: e.type, date: e.date, amount: e.amount, descr: e.desc, cat: e.cat || '', note: e.note || '',
  links: e.links || [], shots: e.shots || [], created: e.created, updated: e.updated,
});
const fromRow = (r) => ({
  id: r.id, type: r.type, date: r.date, amount: Number(r.amount), desc: r.descr, cat: r.cat || '', note: r.note || '',
  links: r.links || [], shots: r.shots || [], created: Number(r.created) || 0, updated: Number(r.updated) || 0,
});

class CloudStore {
  constructor(cfg) {
    this.sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'x2d-dmitrii-auth' },
    });
  }
  get mode() { return 'cloud'; }
  check({ error, data }) {
    if (error) {
      if (error.status === 401 || /jwt|token/i.test(error.message || '')) {
        alert('La sessione è scaduta: accedi di nuovo.');
        this.sb.auth.signOut().finally(() => location.reload());
      }
      throw error;
    }
    return data;
  }
  async open() {
    const { data } = await this.sb.auth.getSession();
    this.user = data.session && data.session.user;
    if (!this.user) this.user = await showLogin(this.sb);
  }
  async logout() { await this.sb.auth.signOut(); location.reload(); }
  async load() {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const page = this.check(await this.sb.from('entries').select('*').order('date', { ascending: false }).range(from, from + 999));
      rows.push(...page);
      if (page.length < 1000) break;
    }
    const meta = this.check(await this.sb.from('settings').select('value').eq('key', 'projectLinks').maybeSingle());
    return { entries: rows.map(fromRow), projectLinks: meta ? meta.value : [] };
  }
  async getShotBlob(id) {
    const { data, error } = await this.sb.storage.from(BUCKET).download(id);
    if (error) { console.warn('Screenshot non disponibile', id, error); return null; }
    return data;
  }
  async uploadShots(list) {
    for (const s of list) {
      this.check(await this.sb.storage.from(BUCKET).upload(s.id, s.blob, { contentType: s.blob.type || 'image/png', upsert: true }));
    }
  }
  async removeShots(ids) {
    if (ids.length) this.check(await this.sb.storage.from(BUCKET).remove(ids));
  }
  async saveEntry(entry, added, removed) {
    await this.uploadShots(added);  // prima i file, poi il movimento che li cita
    this.check(await this.sb.from('entries').upsert(toRow(entry)));
    await this.removeShots(removed).catch((e) => console.warn(e));
  }
  async deleteEntry(entry) {
    this.check(await this.sb.from('entries').delete().eq('id', entry.id));
    await this.removeShots(entry.shots || []).catch((e) => console.warn(e));
  }
  async saveProjectLinks(links) {
    this.check(await this.sb.from('settings').upsert({ key: 'projectLinks', value: links }));
  }
  async replaceAll(newEntries, shotRecs, links, oldEntries) {
    await this.uploadShots(shotRecs);
    this.check(await this.sb.from('entries').delete().neq('id', ''));
    for (let i = 0; i < newEntries.length; i += 500) {
      this.check(await this.sb.from('entries').insert(newEntries.slice(i, i + 500).map(toRow)));
    }
    await this.saveProjectLinks(links);
    const keep = new Set(shotRecs.map((r) => r.id));
    await this.removeShots(oldEntries.flatMap((e) => e.shots || []).filter((id) => !keep.has(id))).catch((e) => console.warn(e));
  }
}

/* ---------------- Login ---------------- */

function showLogin(sb) {
  const box = $('#login');
  $('#login-ver').textContent = 'Versione ' + APP_VERSION;
  box.hidden = false;
  offerLocalBackupOnLogin();
  document.body.classList.add('locked');
  $('#login-email').focus();
  return new Promise((resolve) => {
    $('#login-form').onsubmit = async (ev) => {
      ev.preventDefault();
      const btn = $('#login-btn');
      btn.disabled = true; btn.textContent = 'Accesso…';
      $('#login-err').textContent = '';
      const { data, error } = await sb.auth.signInWithPassword({
        email: $('#login-email').value.trim(), password: $('#login-pass').value,
      });
      btn.disabled = false; btn.textContent = 'Accedi';
      if (error) {
        const m = error.message || String(error);
        $('#login-err').textContent =
          /invalid login credentials/i.test(m) ? 'Email o password non corretti (oppure l\'utente non esiste in Supabase → Authentication → Users).'
          : /not confirmed/i.test(m) ? 'Utente non confermato: in Supabase → Authentication → Users apri i tre puntini dell\'utente e scegli "Confirm".'
          : /api ?key|apikey|jwt/i.test(m) ? 'Il server rifiuta la chiave dell\'app (' + m + '). Avvisa chi ha configurato l\'app.'
          : /fetch|network|load failed/i.test(m) ? 'Server non raggiungibile: controlla la connessione. Se il problema resta, il progetto Supabase potrebbe essere in pausa.'
          : 'Errore: ' + m;
        return;
      }
      box.hidden = true;
      document.body.classList.remove('locked');
      resolve(data.user);
    };
  });
}

let store;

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
  const blob = await store.getShotBlob(id);
  if (!blob) return null;
  if (shotURLs.has(id)) return shotURLs.get(id);
  const url = URL.createObjectURL(blob);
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

  const btn = $('#btn-save'), label = btn.textContent;
  btn.disabled = true; btn.textContent = 'Salvataggio…';
  try {
    await store.saveEntry(entry, added, removed);
  } catch (err) {
    console.error(err);
    if (entry.links === formLinks && $('#f-link-url').value.trim()) formLinks.pop();
    alert('Salvataggio non riuscito: ' + (err.message || err) + '\nControlla la connessione e riprova.');
    return;
  } finally {
    btn.disabled = false; btn.textContent = label;
  }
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
  try {
    await store.deleteEntry(e);
  } catch (err) {
    console.error(err);
    alert('Eliminazione non riuscita: ' + (err.message || err));
    return;
  }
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
        const [removedLink] = projectLinks.splice(i, 1);
        if (!(await saveProjectLinks())) projectLinks.splice(i, 0, removedLink);
        renderProjectLinks();
      }))
    : [el('li', { class: 'empty-note', text: 'Aggiungi qui i link utili del progetto (negozio, fornitori, documenti…).' })]));
}
async function saveProjectLinks() {
  try {
    await store.saveProjectLinks(projectLinks);
    return true;
  } catch (err) {
    console.error(err);
    alert('Salvataggio dei link non riuscito: ' + (err.message || err));
    return false;
  }
}

async function addProjectLink() {
  const inp = $('#p-link-url');
  const url = normalizeURL(inp.value);
  if (!url) { inp.setCustomValidity('Inserisci un link valido (http/https)'); inp.reportValidity(); return; }
  projectLinks.push({ url, label: $('#p-link-label').value.trim() });
  if (!(await saveProjectLinks())) { projectLinks.pop(); return; }
  inp.value = ''; $('#p-link-label').value = '';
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

function closeMore() {
  const m = $('#more');
  if (m && m.open && !m.querySelector(':disabled, .busy')) m.open = false;
}

/* ---------------- Report PDF ---------------- */

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const sc = document.createElement('script');
    sc.src = src; sc.onload = resolve;
    sc.onerror = () => reject(new Error('impossibile caricare ' + src));
    document.head.append(sc);
  });
}

// immagine -> JPEG ridimensionato (i PDF accettano bene solo JPEG/PNG)
function blobToJpeg(blob, maxSide = 1400) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
      g.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      resolve({ data: c.toDataURL('image/jpeg', 0.82), w, h });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('immagine non leggibile')); };
    img.src = url;
  });
}

// i font standard del PDF coprono solo l'alfabeto latino (con accenti ed €)
const pdfText = (v) => String(v ?? '')
  .replace(/[   ]/g, ' ')
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
  .replace(/[–—]/g, '-').replace(/…/g, '...')
  .replace(/[^\x00-\xFF€]/gu, '');

function periodLabel() {
  const p = $('#flt-period').value;
  return p ? (p.length === 4 ? 'Anno ' + p : monthLabel(p).replace(/^./, (c) => c.toUpperCase())) : 'Tutto il periodo';
}

async function exportPDF() {
  const list = filtered().slice().sort((a, b) => a.date.localeCompare(b.date) || a.created - b.created);
  if (!list.length) { alert('Nessun movimento da esportare con i filtri attuali.'); return; }
  const btn = $('#btn-export-pdf');
  const label = btn.innerHTML;
  btn.disabled = true; btn.textContent = 'Preparo PDF…';
  try {
    await loadScript('vendor/jspdf.umd.min.js');
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
    const W = 210, H = 297, M = 15, CW = W - 2 * M, BOTTOM = H - 16;
    const INK = [28, 34, 48], MUTED = [107, 115, 133], LINE = [222, 226, 234], POS = [18, 128, 92], NEG = [196, 54, 44], ACC = [47, 91, 234];
    let y = M;
    const color = (c) => doc.setTextColor(...c);
    const font = (size, style = 'normal') => { doc.setFont('helvetica', style); doc.setFontSize(size); };
    const ensure = (h) => { if (y + h > BOTTOM) { doc.addPage(); y = M; } };
    const lineH = (size) => size * 0.42;
    const write = (text, size, style, col, x = M, width = CW) => {
      font(size, style); color(col);
      const lines = doc.splitTextToSize(pdfText(text), width);
      for (const ln of lines) { ensure(lineH(size)); doc.text(ln, x, y + lineH(size) * 0.8); y += lineH(size); }
    };

    // intestazione
    font(22, 'bold'); color(INK); doc.text('X2D Dmitrii', M, y + 8); y += 11;
    font(12); color(MUTED); doc.text(pdfText('Report entrate e costi · ' + periodLabel()), M, y + 4); y += 6;
    const filt = [];
    if ($('#flt-type').value) filt.push($('#flt-type').value === 'in' ? 'solo entrate' : 'solo costi');
    if ($('#flt-cat').value) filt.push('categoria ' + $('#flt-cat').value);
    if ($('#flt-q').value.trim()) filt.push('ricerca "' + $('#flt-q').value.trim() + '"');
    font(9); doc.text(pdfText(`Creato il ${new Date().toLocaleString('it-IT', { dateStyle: 'long', timeStyle: 'short' })} · ${list.length} movimenti` + (filt.length ? ' · filtri: ' + filt.join(', ') : '')), M, y + 4);
    y += 10;

    // riepilogo
    const tin = list.filter((e) => e.type === 'in').reduce((a, e) => a + e.amount, 0);
    const tout = list.filter((e) => e.type === 'out').reduce((a, e) => a + e.amount, 0);
    const bal = tin - tout;
    const boxes = [
      ['Entrate', fmtMoney(tin), POS], ['Costi', fmtMoney(tout), NEG],
      ['Saldo', fmtMoney(bal), bal >= 0 ? POS : NEG],
      ['Margine', tin ? (bal / tin * 100).toLocaleString('it-IT', { maximumFractionDigits: 1 }) + ' %' : '-', INK],
    ];
    const bw = (CW - 3 * 4) / 4;
    boxes.forEach(([lab, val, col], i) => {
      const x = M + i * (bw + 4);
      doc.setDrawColor(...LINE); doc.setFillColor(248, 249, 251); doc.roundedRect(x, y, bw, 18, 2, 2, 'FD');
      font(8); color(MUTED); doc.text(lab, x + 3, y + 6);
      font(12, 'bold'); color(col); doc.text(pdfText(val), x + 3, y + 13.5);
    });
    y += 25;

    // costi ed entrate per categoria
    const byCat = (type) => {
      const m = new Map();
      list.filter((e) => e.type === type).forEach((e) => m.set(e.cat || 'Senza categoria', (m.get(e.cat || 'Senza categoria') || 0) + e.amount));
      return [...m.entries()].sort((a, b) => b[1] - a[1]);
    };
    for (const [title, type, col] of [['Costi per categoria', 'out', NEG], ['Entrate per categoria', 'in', POS]]) {
      const rows = byCat(type);
      if (!rows.length) continue;
      ensure(12);
      font(11, 'bold'); color(INK); doc.text(title, M, y + 4); y += 7;
      const max = rows[0][1];
      for (const [name, v] of rows) {
        ensure(6);
        font(9); color(INK); doc.text(pdfText(doc.splitTextToSize(pdfText(name), 45)[0]), M, y + 3.5);
        doc.setFillColor(...LINE); doc.rect(M + 48, y + 1, 100, 3, 'F');
        doc.setFillColor(...col); doc.rect(M + 48, y + 1, Math.max(0.5, 100 * v / max), 3, 'F');
        color(MUTED); doc.text(pdfText(fmtMoney(v)), W - M, y + 3.5, { align: 'right' });
        y += 6;
      }
      y += 4;
    }

    // movimenti
    ensure(14);
    font(14, 'bold'); color(INK); doc.text(`Movimenti (${list.length})`, M, y + 5); y += 9;

    let n = 0;
    for (const e of list) {
      n++;
      btn.textContent = `PDF ${n}/${list.length}…`;
      // screenshot caricati prima, per tenere il titolo sulla stessa pagina della prima riga di immagini
      const imgs = [];
      for (const id of e.shots || []) {
        const blob = await store.getShotBlob(id);
        if (!blob) continue;
        try { imgs.push(await blobToJpeg(blob)); } catch (err) { console.warn(err); }
      }
      const gap = 5, colW = imgs.length === 1 ? CW * 0.62 : (CW - gap) / 2, maxH = 120;
      const fit = (im) => {
        let w = colW, h = colW * im.h / im.w;
        if (h > maxH) { h = maxH; w = maxH * im.w / im.h; }
        return { ...im, pw: w, ph: h };
      };
      const firstRowH = imgs.length ? Math.max(...imgs.slice(0, 2).map((im) => fit(im).ph)) : 0;
      const noteH = e.note ? Math.min(40, doc.splitTextToSize(pdfText(e.note), CW).length * lineH(10)) : 0;
      ensure(Math.min(BOTTOM - M, 24 + noteH + (e.links || []).length * 4.5 + (firstRowH ? firstRowH + 3 : 0)));
      doc.setDrawColor(...LINE); doc.setLineWidth(0.3); doc.line(M, y, W - M, y); y += 4;
      const col = e.type === 'in' ? POS : NEG;
      font(9); color(MUTED);
      doc.text(pdfText(`${fmtDate(e.date)} · ${e.type === 'in' ? 'Entrata' : 'Costo'}${e.cat ? ' · ' + e.cat : ''}`), M, y + 3);
      font(13, 'bold'); color(col);
      doc.text(pdfText((e.type === 'in' ? '+ ' : '- ') + fmtMoney(e.amount)), W - M, y + 4, { align: 'right' });
      y += 5;
      write(e.desc, 12, 'bold', INK, M, CW - 45);
      y += 1;
      if (e.note) { write(e.note, 10, 'normal', INK); y += 1; }
      for (const l of e.links || []) {
        const txt = pdfText((l.label ? l.label + ': ' : '') + l.url);
        font(9); color(ACC);
        const ln = doc.splitTextToSize(txt, CW)[0];
        ensure(5);
        doc.textWithLink(ln, M, y + 3.4, { url: l.url });
        y += 4.5;
      }
      // screenshot: due per riga, proporzioni rispettate
      if (imgs.length) {
        y += 2;
        for (let i = 0; i < imgs.length; i += 2) {
          const row = imgs.slice(i, i + 2).map(fit);
          const rh = Math.max(...row.map((r) => r.ph));
          ensure(rh + 3);
          row.forEach((r, j) => {
            const x = M + j * (colW + gap);
            doc.addImage(r.data, 'JPEG', x, y, r.pw, r.ph, undefined, 'FAST');
            doc.setDrawColor(...LINE); doc.rect(x, y, r.pw, r.ph);
          });
          y += rh + 3;
        }
      }
      y += 4;
    }

    // numeri di pagina
    const pages = doc.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i);
      font(8); color(MUTED);
      doc.text(pdfText('X2D Dmitrii · ' + periodLabel()), M, H - 8);
      doc.text(`Pagina ${i} di ${pages}`, W - M, H - 8, { align: 'right' });
    }

    const p = $('#flt-period').value || 'tutto';
    download(`x2d-dmitrii-report-${p}-${todayISO()}.pdf`, doc.output('blob'), 'application/pdf');
  } catch (err) {
    console.error(err);
    alert('PDF non riuscito: ' + (err.message || err));
  } finally {
    btn.disabled = false; btn.innerHTML = label;
    closeMore();
  }
}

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

async function backupFile(src, list, links, name) {
  const out = { app: 'x2d-dmitrii', version: 1, exported: new Date().toISOString(), entries: list, projectLinks: links, shots: {} };
  for (const id of list.flatMap((e) => e.shots || [])) {
    const blob = await src.getShotBlob(id);
    if (blob) out.shots[id] = await blobToDataURL(blob);
  }
  download(name, JSON.stringify(out), 'application/json');
}

async function exportJSON() {
  const btn = $('#btn-export-json');
  const html = btn.innerHTML;
  btn.disabled = true; btn.textContent = 'Preparo il backup…';
  try {
    await backupFile(store, entries, projectLinks, `x2d-dmitrii-backup-${todayISO()}.json`);
  } catch (err) {
    alert('Backup non riuscito: ' + (err.message || err));
  } finally {
    btn.disabled = false; btn.innerHTML = html;
    closeMore();
  }
}

/* ---- Dati salvati sul dispositivo prima del collegamento al server ---- */

async function readLocalData() {
  try {
    const ls = new LocalStore();
    ls.db = await idbOpen();
    const data = await ls.load();
    return { ls, ...data };
  } catch (err) {
    console.warn('Dati locali non leggibili', err);
    return null;
  }
}

// nella schermata di accesso: permette di scaricare subito un backup dei dati del telefono
async function offerLocalBackupOnLogin() {
  const loc = await readLocalData();
  if (!loc || (!loc.entries.length && !loc.projectLinks.length)) return;
  const box = $('#login-local');
  $('#login-local-text').textContent =
    `Su questo dispositivo ci sono ${loc.entries.length} movimenti salvati prima del collegamento al server. Sono al sicuro: puoi scaricarne un backup anche senza accedere.`;
  box.hidden = false;
  $('#login-local-btn').onclick = async () => {
    const b = $('#login-local-btn');
    b.disabled = true; b.textContent = 'Preparo…';
    try {
      await backupFile(loc.ls, loc.entries, loc.projectLinks, `x2d-dmitrii-backup-telefono-${todayISO()}.json`);
    } catch (err) {
      alert('Backup non riuscito: ' + (err.message || err));
    } finally {
      b.disabled = false; b.textContent = 'Scarica backup di questo dispositivo';
    }
  };
}

// dopo l'accesso: propone di caricare sul server i dati del telefono (senza cancellare nulla)
async function offerLocalUpload() {
  if (localStorage.getItem('x2d-local-uploaded') === '1') return;
  const loc = await readLocalData();
  if (!loc) return;
  const known = new Set(entries.map((e) => e.id));
  const missing = loc.entries.filter((e) => !known.has(e.id));
  const knownUrls = new Set(projectLinks.map((l) => l.url));
  const newLinks = loc.projectLinks.filter((l) => !knownUrls.has(l.url));
  if (!missing.length && !newLinks.length) return;
  $('#migrate-text').textContent =
    `Su questo dispositivo ci sono ${missing.length} movimenti${newLinks.length ? ` e ${newLinks.length} link` : ''} salvati prima del collegamento al server. Vuoi caricarli sul server?`;
  $('#migrate').hidden = false;
  $('#migrate-later').onclick = () => { $('#migrate').hidden = true; };
  $('#migrate-backup').onclick = () => backupFile(loc.ls, loc.entries, loc.projectLinks, `x2d-dmitrii-backup-telefono-${todayISO()}.json`)
    .catch((err) => alert('Backup non riuscito: ' + (err.message || err)));
  $('#migrate-go').onclick = async () => {
    const b = $('#migrate-go');
    b.disabled = true;
    let done = 0;
    try {
      for (const e of missing) {
        b.textContent = `Carico ${done + 1} di ${missing.length}…`;
        const added = [];
        for (const id of e.shots || []) {
          const blob = await loc.ls.getShotBlob(id);
          if (blob) added.push({ id, blob });
        }
        const entry = { ...e, shots: added.map((x) => x.id) };
        await store.saveEntry(entry, added, []);
        entries.push(entry);
        done++;
      }
      if (newLinks.length) {
        projectLinks = projectLinks.concat(newLinks);
        await store.saveProjectLinks(projectLinks);
      }
      localStorage.setItem('x2d-local-uploaded', '1');
      $('#migrate').hidden = true;
      renderProjectLinks(); renderAll();
      alert(`Fatto: ${done} movimenti caricati sul server.`);
    } catch (err) {
      console.error(err);
      renderAll();
      alert(`Caricamento interrotto dopo ${done} movimenti: ${err.message || err}\nRiprova: quelli già caricati non verranno duplicati.`);
    } finally {
      b.disabled = false; b.textContent = 'Carica sul server';
    }
  };
}

async function importJSON(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { alert('File non valido.'); return; }
  if (!data || data.app !== 'x2d-dmitrii' || !Array.isArray(data.entries)) { alert('Questo file non è un backup di X2D Dmitrii.'); return; }
  if (!confirm(`Ripristinare il backup del ${new Date(data.exported).toLocaleString('it-IT')}?\n` +
    `${data.entries.length} movimenti. I dati attuali ${store.mode === 'cloud' ? 'sul server ' : ''}verranno sostituiti.`)) return;

  const shotRecs = [];
  for (const [id, d] of Object.entries(data.shots || {})) {
    if (typeof d === 'string' && d.startsWith('data:image/')) shotRecs.push({ id, blob: await dataURLToBlob(d) });
  }
  const clean = data.entries.filter((e) => e && e.id && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && (e.type === 'in' || e.type === 'out') && Math.round(Number(e.amount)) > 0)
    .map((e) => ({
      ...e,
      amount: Math.round(Number(e.amount)),
      desc: String(e.desc || '').trim() || '(senza descrizione)',
      links: (e.links || []).map((l) => ({ url: normalizeURL(l.url), label: String(l.label || '') })).filter((l) => l.url),
      shots: (e.shots || []).filter((id) => shotRecs.some((s) => s.id === id)),
    }));
  const plinks = (data.projectLinks || []).map((l) => ({ url: normalizeURL(l.url), label: String(l.label || '') })).filter((l) => l.url);

  const used = new Set(clean.flatMap((e) => e.shots));
  const lbl = $('#import-label');
  const lblText = lbl.firstChild.textContent;
  lbl.classList.add('busy'); lbl.firstChild.textContent = 'Ripristino in corso…';
  try {
    await store.replaceAll(clean, shotRecs.filter((r) => used.has(r.id)), plinks, entries);
  } catch (err) {
    console.error(err);
    alert('Ripristino non riuscito: ' + (err.message || err));
    return;
  } finally {
    lbl.classList.remove('busy'); lbl.firstChild.textContent = lblText;
    closeMore();
  }
  shotURLs.forEach((u) => URL.revokeObjectURL(u)); shotURLs.clear();
  entries = clean; projectLinks = plinks;
  resetForm(); renderProjectLinks(); renderAll();
}

/* ---------------- Avvio ---------------- */

async function reload() {
  const data = await store.load();
  entries = data.entries;
  projectLinks = data.projectLinks;
  renderProjectLinks();
  renderAll();
}

async function init() {
  const cfg = window.X2D_CONFIG || {};
  if (cfg.supabaseUrl && cfg.supabaseAnonKey) {
    if (!window.supabase) throw new Error('libreria Supabase non caricata');
    store = new CloudStore(cfg);
  } else {
    store = new LocalStore();
  }
  await store.open();

  if (store.mode === 'cloud') {
    $('#user-email').textContent = store.user.email;
    $('#user-box').hidden = false;
    $('#btn-logout').addEventListener('click', () => store.logout());
    $('#footer-text').textContent = 'Dati salvati sul server: li vedi da tutti i dispositivi con cui accedi.';
    // quando l'app torna in primo piano (es. iPhone) ricarica i dati aggiornati da altri dispositivi
    let last = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && Date.now() - last > 30e3 && !editingId && !document.querySelector('dialog[open]')) {
        last = Date.now();
        reload().catch((e) => console.warn(e));
      }
    });
  }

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
  $('#btn-export-csv').addEventListener('click', () => { exportCSV(); closeMore(); });
  // menu "Altro": si chiude toccando fuori o con Esc
  document.addEventListener('click', (e) => { if (!e.target.closest('#more')) closeMore(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMore(); });
  $('#btn-export-pdf').addEventListener('click', exportPDF);
  $('#btn-export-json').addEventListener('click', exportJSON);
  $('#file-import').addEventListener('change', (e) => { if (e.target.files[0]) importJSON(e.target.files[0]); e.target.value = ''; });
  $('#viewer').addEventListener('click', (e) => { if (e.target.id === 'viewer' || e.target.id === 'viewer-img') $('#viewer').close(); });
  $('#detail').addEventListener('click', (e) => { if (e.target.id === 'detail') $('#detail').close(); });
  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(renderAll, 120); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', renderAll);

  resetForm();
  await reload();
  if (store.mode === 'cloud') offerLocalUpload();
}

init().catch((err) => {
  console.error(err);
  document.body.prepend(el('p', { class: 'fatal', text: 'Impossibile caricare i dati: ' + (err.message || err) + '. Controlla la connessione e ricarica la pagina.' }));
});

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service worker non registrato', e));
}
