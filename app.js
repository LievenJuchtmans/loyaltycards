/* Loyalty Cards – web version. Same JSON format as the Android app. */
'use strict';

const PALETTE = ['#1E5EFF', '#0B3D91', '#00897B', '#2E7D32', '#7CB342', '#F9A825',
  '#FB8C00', '#E53935', '#C2185B', '#8E24AA', '#5D4037', '#455A64', '#212121', '#FFFFFF'];

/* Android (ZXing) format name -> label and zxing-wasm writer format */
const FORMATS = [
  ['QR_CODE', 'QR code', 'QRCode'], ['CODE_128', 'Code 128', 'Code128'], ['EAN_13', 'EAN-13', 'EAN13'],
  ['EAN_8', 'EAN-8', 'EAN8'], ['UPC_A', 'UPC-A', 'UPCA'], ['UPC_E', 'UPC-E', 'UPCE'],
  ['CODE_39', 'Code 39', 'Code39'], ['CODE_93', 'Code 93', 'Code93'], ['CODABAR', 'Codabar', 'Codabar'],
  ['ITF', 'ITF', 'ITF'], ['PDF_417', 'PDF417', 'PDF417'], ['AZTEC', 'Aztec', 'AztecCode'],
  ['DATA_MATRIX', 'Data Matrix', 'DataMatrix'],
];
/* zxing-wasm reader format -> Android format name */
const READ_MAP = {
  QRCode: 'QR_CODE', QRCodeModel1: 'QR_CODE', QRCodeModel2: 'QR_CODE', MicroQRCode: 'QR_CODE', RMQRCode: 'QR_CODE',
  Code128: 'CODE_128', EAN13: 'EAN_13', EAN8: 'EAN_8', UPCA: 'UPC_A', UPCE: 'UPC_E', ISBN: 'EAN_13',
  Code39: 'CODE_39', Code39Std: 'CODE_39', Code39Ext: 'CODE_39', Code93: 'CODE_93', Codabar: 'CODABAR',
  ITF: 'ITF', ITF14: 'ITF', PDF417: 'PDF_417', CompactPDF417: 'PDF_417', MicroPDF417: 'PDF_417',
  Aztec: 'AZTEC', AztecCode: 'AZTEC', AztecRune: 'AZTEC', DataMatrix: 'DATA_MATRIX', MaxiCode: 'MAXICODE',
  DataBar: 'RSS_14', DataBarOmni: 'RSS_14', DataBarExp: 'RSS_EXPANDED', DataBarExpStk: 'RSS_EXPANDED',
};
const label = f => (FORMATS.find(x => x[0] === f) || [f, f])[1];
const is2D = f => ['QR_CODE', 'AZTEC', 'DATA_MATRIX'].includes(f);

/* ---------- storage ---------- */
const KEY = 'lc.cards', LOGO_KEY = 'lc.logos';
let cards = load(KEY, []);
let logos = load(LOGO_KEY, {}); // id -> { src, forUrl } | { none: true, forUrl, at }
function load(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } }
function saveCards() { localStorage.setItem(KEY, JSON.stringify(cards)); }
function saveLogos() { localStorage.setItem(LOGO_KEY, JSON.stringify(logos)); }
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

const uuid = () => (crypto.randomUUID ? crypto.randomUUID() :
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16);
  }));

function normalizeCard(raw) {
  return {
    id: String(raw.id || uuid()),
    name: String(raw.name ?? '').trim(),
    code: String(raw.code ?? '').trim(),
    format: String(raw.format || 'QR_CODE'),
    url: raw.url ? String(raw.url) : null,
    color: /^#[0-9a-fA-F]{6}$/.test(raw.color || '') ? raw.color.toUpperCase() : '#1E5EFF',
    useLogo: raw.useLogo !== false,
    updatedAt: Number(raw.updatedAt) || Date.now(),
  };
}
cards = cards.map(normalizeCard);

function upsert(card) {
  const c = { ...card, updatedAt: Date.now() };
  const i = cards.findIndex(x => x.id === c.id);
  if (i >= 0) cards[i] = c; else cards.push(c);
  saveCards();
}
function removeCard(id) {
  cards = cards.filter(c => c.id !== id); saveCards();
  delete logos[id]; saveLogos();
}
const sameExceptTime = (a, b) => JSON.stringify({ ...a, updatedAt: 0 }) === JSON.stringify({ ...b, updatedAt: 0 });

function exportJson(ids) {
  const selected = cards.filter(c => ids.has(c.id))
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  return JSON.stringify({ app: 'loyalty-cards', version: 1, exportedAt: Date.now(), cards: selected }, null, 4);
}

/** Adds new cards and updates existing ones. Never removes cards. */
function importJson(text) {
  const data = JSON.parse(text);
  let incoming;
  if (Array.isArray(data)) incoming = data;
  else if (data && typeof data === 'object') {
    if (!Array.isArray(data.cards)) throw new Error('No cards found in this file');
    incoming = data.cards;
  } else throw new Error('Not a loyalty card file');
  let added = 0, updated = 0, same = 0;
  for (const raw of incoming) {
    if (!raw || typeof raw !== 'object' || raw.name == null || raw.code == null) throw new Error('Invalid card in file');
    const inc = normalizeCard(raw);
    if (!inc.name || !inc.code) continue;
    let i = cards.findIndex(c => c.id === inc.id);
    if (i < 0) i = cards.findIndex(c => c.name.toLowerCase() === inc.name.toLowerCase() && c.code === inc.code);
    if (i < 0) { cards.push(inc); added++; continue; }
    const existing = cards[i];
    const merged = { ...inc, id: existing.id };
    if (sameExceptTime(merged, existing)) same++;
    else if (inc.updatedAt >= existing.updatedAt) {
      if (existing.url !== merged.url) delete logos[existing.id];
      cards[i] = merged; updated++;
    } else same++;
  }
  saveCards(); saveLogos();
  return { added, updated, same };
}

/* ---------- barcodes (zxing-wasm, runs locally) ---------- */
const Z = window.ZXingWASM;
Z.prepareZXingModule({
  overrides: { locateFile: (p, prefix) => p.endsWith('.wasm') ? new URL('zxing_full.wasm', location.href).href : prefix + p },
});

async function renderCode(code, format) {
  const tryWrite = async f => {
    const zf = (FORMATS.find(x => x[0] === f) || [])[2];
    if (!zf) return null;
    const len = { EAN_13: [12, 13], EAN_8: [7, 8], UPC_A: [11, 12], UPC_E: [6, 7, 8] }[f];
    if (len && !(/^\d+$/.test(code) && len.includes(code.length))) return null;
    const r = await Z.writeBarcode(code, { format: zf, withQuietZones: true, withHRT: false, scale: 0 });
    return (!r.error && r.svg) ? r.svg : null;
  };
  try {
    let svg = await tryWrite(format);
    if (svg) return { svg, used: format };
    if (format !== 'CODE_128') {
      svg = await tryWrite('CODE_128');
      if (svg) return { svg, used: 'CODE_128' };
    }
  } catch (e) { console.warn(e); }
  return null;
}

async function decodePhoto(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const opts = { tryHarder: true, tryRotate: true, tryInvert: true, tryDownscale: true, maxNumberOfSymbols: 1 };
  try {
    for (const size of [1600, 2400, 1000, 700]) {
      const s = Math.min(1, size / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * s)), h = Math.max(1, Math.round(bmp.height * s));
      const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0, w, h);
      const res = await Z.readBarcodes(ctx.getImageData(0, 0, w, h), opts);
      const hit = res.find(r => r.isValid && r.text);
      if (hit) {
        let format = READ_MAP[hit.format] || 'CODE_128', text = hit.text;
        if (format === 'EAN_13' && text.length === 13 && text[0] === '0' && hit.format === 'EAN13') { format = 'UPC_A'; text = text.slice(1); }
        return { text, format };
      }
      if (s === 1) break;
    }
  } finally { bmp.close && bmp.close(); }
  return null;
}

/* ---------- logos: only from the store's own website ---------- */
function normalizeUrl(t) { t = t.trim(); return /^https?:\/\//i.test(t) ? t.replace(/^http:/i, 'https:') : 'https://' + t; }
function loadImg(src) {
  return new Promise(res => {
    const img = new Image(); let done = false;
    const end = v => { if (!done) { done = true; res(v); } };
    img.onload = () => end(img.naturalWidth ? img : null);
    img.onerror = () => end(null);
    setTimeout(() => end(null), 8000);
    img.src = src;
  });
}
const pending = new Set();
async function fetchLogo(card, force = false) {
  if (!card.url) return false;
  const cur = logos[card.id];
  if (!force && cur && cur.forUrl === card.url && (cur.src || Date.now() - (cur.at || 0) < 864e5)) return !!cur.src;
  if (pending.has(card.id) || !navigator.onLine) return false;
  pending.add(card.id);
  try {
    let origin; try { origin = new URL(normalizeUrl(card.url)).origin; } catch { return false; }
    const cands = ['/apple-touch-icon.png', '/apple-touch-icon-precomposed.png', '/apple-touch-icon-180x180.png',
      '/favicon-196x196.png', '/android-chrome-192x192.png', '/favicon.png', '/favicon.ico'].map(p => origin + p);
    let best = null;
    for (const c of cands) {
      const img = await loadImg(c);
      if (!img) continue;
      if (Math.min(img.naturalWidth, img.naturalHeight) >= 96) { best = img; break; }
      if (!best || img.naturalWidth > best.naturalWidth) best = img;
    }
    if (best && Math.min(best.naturalWidth, best.naturalHeight) >= 32) {
      logos[card.id] = { src: best.src, forUrl: card.url };
    } else logos[card.id] = { none: true, forUrl: card.url, at: Date.now() };
    saveLogos();
    return !!logos[card.id].src;
  } finally { pending.delete(card.id); }
}
function logoFor(card) {
  const l = logos[card.id];
  return card.useLogo && l && l.src && l.forUrl === card.url ? l.src : null;
}
async function fetchMissingLogos() {
  let changed = false;
  for (const c of cards) if (c.url && !logoFor(c) && await fetchLogo(c)) changed = true;
  if (changed && route().view === 'home') render();
}

/* ---------- ui helpers ---------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ICON = {
  settings: 'M19.14 12.94a7.07 7.07 0 0 0 0-1.88l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7 7 0 0 0-1.63-.94l-.36-2.54A.5.5 0 0 0 13.9 2h-3.84a.5.5 0 0 0-.49.42l-.36 2.54a7.3 7.3 0 0 0-1.63.94l-2.39-.96a.5.5 0 0 0-.6.22L2.67 8.48a.5.5 0 0 0 .12.64l2.03 1.58a7.07 7.07 0 0 0 0 1.88l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32c.13.22.39.3.6.22l2.39-.96c.5.38 1.05.7 1.63.94l.36 2.54c.05.24.25.42.49.42h3.84c.24 0 .44-.18.49-.42l.36-2.54a7.3 7.3 0 0 0 1.63-.94l2.39.96c.22.08.47 0 .6-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58zM12 15.6a3.6 3.6 0 1 1 0-7.2 3.6 3.6 0 0 1 0 7.2z',
  back: 'M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z',
  close: 'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
  search: 'M15.5 14h-.79l-.28-.27a6.5 6.5 0 1 0-.7.7l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9z',
  add: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
  edit: 'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z',
  del: 'M6 19c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z',
  copy: 'M16 1H4a2 2 0 0 0-2 2v14h2V3h12V1zm3 4H8a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm0 16H8V7h11v14z',
  check: 'M9 16.17 4.83 12l-1.42 1.42L9 19 21 7l-1.41-1.41z',
};
const icon = n => `<svg viewBox="0 0 24 24"><path d="${ICON[n]}"/></svg>`;
function lum(hex) {
  const n = parseInt(hex.slice(1), 16), ch = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * ch(n >> 16 & 255) + 0.7152 * ch(n >> 8 & 255) + 0.0722 * ch(n & 255);
}
function cardArt(card, large = false) {
  const logo = logoFor(card), bg = card.color, l = lum(bg);
  const fg = l > 0.55 ? '#1A1A1A' : '#FFFFFF';
  const len = card.name.length;
  const size = len <= 8 ? (large ? 38 : 22) : len <= 14 ? (large ? 30 : 18) : (large ? 24 : 15);
  const bordered = logo || l > 0.9 ? ' bordered' : '';
  const inner = logo
    ? `<img src="${esc(logo)}" alt="${esc(card.name)}" onerror="this.parentNode.dataset.fail=1">`
    : `<div class="label" style="color:${fg};font-size:${size}px">${esc(card.name || 'Store name')}</div>`;
  return `<div class="card-art${large ? ' large' : ''}${bordered}" style="background:${logo ? '#FFFFFF' : bg}">${inner}</div>`;
}
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}
function confirmDialog(title, text, okLabel, danger = false) {
  return new Promise(res => {
    const d = document.createElement('dialog');
    d.innerHTML = `<h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}<div class="row">
      ${okLabel ? '<button class="btn secondary" value="no">Cancel</button>' : ''}
      <button class="btn${danger ? ' danger' : ''}" value="ok">${esc(okLabel || 'OK')}</button></div>`;
    document.body.appendChild(d);
    d.querySelectorAll('button').forEach(b => b.onclick = () => { d.close(); d.remove(); res(b.value === 'ok'); });
    d.showModal();
  });
}
function go(hash) { location.hash = hash; }
function back() { if (history.length > 1 && sessionStorage.getItem('lc.nav')) history.back(); else go('#/'); }
function route() {
  const p = location.hash.replace(/^#\/?/, '').split('/');
  return { view: p[0] || 'home', id: p[1] ? decodeURIComponent(p[1]) : null };
}

/* ---------- views ---------- */
let query = '';
const app = $('#app');

function viewHome() {
  app.innerHTML = `
    <div class="bar"><h1>Loyalty Cards</h1>
      <button class="icon-btn" id="settings" aria-label="Settings">${icon('settings')}</button></div>
    <div class="search"><svg class="lead" viewBox="0 0 24 24"><path d="${ICON.search}"/></svg>
      <input id="q" type="search" placeholder="Search store" autocomplete="off" value="${esc(query)}">
      <button class="icon-btn clear${query ? '' : ' hidden'}" id="clear" aria-label="Clear search">${icon('close')}</button></div>
    <div id="list"></div>
    <button class="fab" id="add">${icon('add')}Add card</button>`;
  const fill = () => {
    const ql = query.trim().toLowerCase();
    const l = cards.filter(c => c.name.toLowerCase().includes(ql))
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    $('#list').innerHTML = !cards.length
      ? '<div class="empty">No cards yet.<br>Tap <b>Add card</b> to scan a photo of your loyalty card or type the number.</div>'
      : !l.length ? `<div class="empty">No store matches "${esc(query)}".</div>`
        : `<div class="grid">${l.map(c => `<button class="tile" data-id="${esc(c.id)}">${cardArt(c)}<div class="name">${esc(c.name)}</div></button>`).join('')}</div>`;
    app.querySelectorAll('.tile').forEach(t => t.onclick = () => go('#/card/' + encodeURIComponent(t.dataset.id)));
  };
  fill();
  $('#q').oninput = e => { query = e.target.value; $('#clear').classList.toggle('hidden', !query); fill(); };
  $('#clear').onclick = () => { query = ''; $('#q').value = ''; $('#clear').classList.add('hidden'); fill(); };
  $('#settings').onclick = () => go('#/settings');
  $('#add').onclick = () => go('#/new');
}

async function viewDetail(id) {
  const card = cards.find(c => c.id === id);
  if (!card) return go('#/');
  app.innerHTML = `
    <div class="bar"><button class="icon-btn" id="back" aria-label="Back">${icon('back')}</button>
      <h1>${esc(card.name)}</h1>
      <button class="icon-btn" id="edit" aria-label="Edit">${icon('edit')}</button>
      <button class="icon-btn" id="del" aria-label="Delete">${icon('del')}</button></div>
    <div class="page">
      ${cardArt(card, true)}
      <div class="code-box${is2D(card.format) ? ' square' : ''}" id="code"><div class="note">Drawing code…</div></div>
      <div id="fallback"></div>
      <div class="number">${esc(card.code)}</div>
      <button class="btn block" id="copy">${icon('copy')}Copy number</button>
    </div>`;
  $('#back').onclick = back;
  $('#edit').onclick = () => go('#/edit/' + encodeURIComponent(id));
  $('#del').onclick = async () => {
    if (await confirmDialog(`Delete ${card.name}?`, 'This card is removed from this device.', 'Delete', true)) {
      removeCard(id); go('#/');
    }
  };
  $('#copy').onclick = async () => {
    try { await navigator.clipboard.writeText(card.code); toast('Copied'); }
    catch {
      const r = document.createRange(); r.selectNodeContents($('.number'));
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      toast(document.execCommand('copy') ? 'Copied' : 'Select the number to copy it');
    }
  };
  const r = await renderCode(card.code, card.format);
  if (route().id !== id) return;
  if (!r) { $('#code').innerHTML = '<div class="note">This code cannot be drawn. Show the number at the till.</div>'; return; }
  $('#code').className = 'code-box' + (is2D(r.used) ? ' square' : '');
  $('#code').innerHTML = `<img alt="Barcode" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(r.svg)}">`;
  if (r.used !== card.format) $('#fallback').innerHTML =
    `<p class="note">This number does not fit ${esc(label(card.format))}, so it is shown as ${esc(label(r.used))}.</p>`;
}

function viewEdit(id) {
  const existing = id ? cards.find(c => c.id === id) : null;
  if (id && !existing) return go('#/');
  const d = existing ? { ...existing } : { id: uuid(), name: '', code: '', format: 'QR_CODE', url: null, color: '#1E5EFF', useLogo: true };
  const fmts = FORMATS.some(f => f[0] === d.format) ? FORMATS : [...FORMATS, [d.format, d.format]];
  app.innerHTML = `
    <div class="bar"><button class="icon-btn" id="cancel" aria-label="Cancel">${icon('close')}</button>
      <h1>${existing ? 'Edit card' : 'New card'}</h1>
      <button class="btn" id="save" style="padding:10px 18px">Save</button></div>
    <div class="page">
      <div id="preview"></div>
      <h2>Scan the code from a photo</h2>
      <div class="row">
        <button class="btn secondary" id="cam">Take photo</button>
        <button class="btn secondary" id="gal">From photos</button>
      </div>
      <input type="file" id="camIn" accept="image/*" capture="environment" hidden>
      <input type="file" id="galIn" accept="image/*" hidden>
      <div class="status" id="status"></div>
      <label class="field"><span>Store name</span><input id="name" value="${esc(d.name)}" autocapitalize="words"></label>
      <label class="field"><span>Card number or code</span><input id="code" value="${esc(d.code)}" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
      <label class="field"><span>Code type</span><select id="format">
        ${fmts.map(f => `<option value="${esc(f[0])}"${f[0] === d.format ? ' selected' : ''}>${esc(f[1])}</option>`).join('')}</select></label>
      <label class="field"><span>Store website (optional)</span>
        <input id="url" type="url" inputmode="url" placeholder="e.g. www.store.com" value="${esc(d.url || '')}" autocapitalize="off" autocorrect="off">
        <small>Used to look up the store logo when you are online.</small></label>
      <label class="switch" id="logoRow"><span>Show store logo when found</span><input type="checkbox" id="useLogo"${d.useLogo ? ' checked' : ''}></label>
      <h2>Card colour</h2>
      <div class="palette">${PALETTE.map(c => `<button class="swatch" data-c="${c}" style="background:${c}" aria-label="${c}"></button>`).join('')}</div>
    </div>`;
  const read = () => {
    d.name = $('#name').value; d.code = $('#code').value; d.format = $('#format').value;
    d.url = $('#url').value.trim() || null; d.useLogo = $('#useLogo').checked;
  };
  const refresh = () => {
    read();
    $('#preview').innerHTML = cardArt({ ...d, name: d.name.trim(), url: d.url ? normalizeUrl(d.url) : null }, true);
    $('#logoRow').classList.toggle('hidden', !d.url);
    app.querySelectorAll('.swatch').forEach(s => {
      s.classList.toggle('sel', s.dataset.c === d.color);
      s.innerHTML = s.dataset.c === d.color ? `<svg viewBox="0 0 24 24" width="18" height="18" fill="${lum(s.dataset.c) > 0.55 ? '#111' : '#fff'}"><path d="${ICON.check}"/></svg>` : '';
    });
  };
  refresh();
  ['name', 'code', 'format', 'url', 'useLogo'].forEach(k => $('#' + k).addEventListener('input', refresh));
  app.querySelectorAll('.swatch').forEach(s => s.onclick = () => { d.color = s.dataset.c; refresh(); });
  $('#cancel').onclick = back;
  $('#cam').onclick = () => $('#camIn').click();
  $('#gal').onclick = () => $('#galIn').click();
  const onPhoto = async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    $('#status').textContent = 'Reading code…';
    try {
      const r = await decodePhoto(f);
      if (r) {
        $('#code').value = r.text; $('#format').value = FORMATS.some(x => x[0] === r.format) ? r.format : 'CODE_128';
        $('#status').textContent = `Found a ${label(r.format)}.`; refresh();
      } else $('#status').textContent = 'No code found in this photo. Try a sharper, closer photo, or type the number.';
    } catch (err) { console.error(err); $('#status').textContent = 'This photo could not be read: ' + err.message; }
  };
  $('#camIn').onchange = onPhoto; $('#galIn').onchange = onPhoto;
  $('#save').onclick = async () => {
    read();
    const name = d.name.trim(), code = d.code.trim();
    if (!name || !code) { toast('Fill in the store name and the number.'); return; }
    const url = d.url ? normalizeUrl(d.url) : null;
    const card = { id: d.id, name, code, format: d.format, url, color: d.color, useLogo: d.useLogo, updatedAt: Date.now() };
    upsert(card);
    if (existing && existing.url !== url) { delete logos[card.id]; saveLogos(); }
    location.replace('#/card/' + encodeURIComponent(card.id));
    if (url && !logoFor(card)) { if (await fetchLogo(card) && route().id === card.id) render(); }
  };
}

function viewSettings() {
  const sorted = [...cards].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  const sel = new Set(cards.map(c => c.id));
  app.innerHTML = `
    <div class="bar"><button class="icon-btn" id="back" aria-label="Back">${icon('back')}</button><h1>Settings</h1></div>
    <div class="page">
      <h2>Export cards</h2>
      <p class="note">Choose the cards to send, then share them (WhatsApp, Mail, AirDrop, …) or save them as a file.
        The file also works in the Android app.</p>
      ${cards.length ? `<div class="check-list">
        <label><input type="checkbox" id="all" checked><span id="allLabel"></span></label>
        ${sorted.map(c => `<label><input type="checkbox" class="pick" value="${esc(c.id)}" checked>
          <span class="dot" style="background:${c.color}"></span><span>${esc(c.name)}</span></label>`).join('')}
      </div>
      <div class="row"><button class="btn" id="share">Share</button><button class="btn secondary" id="saveFile">Save to file</button></div>`
      : '<p class="note">There are no cards to export yet.</p>'}
      <h2>Import cards</h2>
      <p class="note">Pick a .json file exported from this app or from the Android app. New cards are added and changed
        cards are updated. Cards on this device that are not in the file are kept.</p>
      <button class="btn secondary block" id="import">Import from file</button>
      <input type="file" id="importIn" accept=".json,application/json,text/plain" hidden>
      <h2>Store logos</h2>
      <p class="note">Logos are loaded only from each store's own website, when a website is filled in.</p>
      <button class="btn secondary block" id="logos">Refresh logos</button>
      <h2>About</h2>
      <p class="note">Loyalty Cards for iPhone (web version) 1.0<br>Works offline and without Google services.
        Your cards are stored only in this app on this device, so keep an export as a backup.</p>
    </div>`;
  $('#back').onclick = back;
  const upd = () => {
    if (!cards.length) return;
    $('#allLabel').textContent = `Select all (${sel.size} of ${cards.length})`;
    $('#all').checked = sel.size === cards.length;
    $('#all').indeterminate = sel.size > 0 && sel.size < cards.length;
    $('#share').disabled = $('#saveFile').disabled = !sel.size;
  };
  if (cards.length) {
    upd();
    app.querySelectorAll('.pick').forEach(p => p.onchange = () => { p.checked ? sel.add(p.value) : sel.delete(p.value); upd(); });
    $('#all').onchange = e => {
      app.querySelectorAll('.pick').forEach(p => { p.checked = e.target.checked; p.checked ? sel.add(p.value) : sel.delete(p.value); });
      upd();
    };
    const fileName = () => 'loyalty-cards-' + new Date().toISOString().slice(0, 10) + '.json';
    const download = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([exportJson(sel)], { type: 'application/json' }));
      a.download = fileName(); document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    };
    $('#share').onclick = async () => {
      const file = new File([exportJson(sel)], fileName(), { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: 'Loyalty cards' }); }
        catch (e) { if (e.name !== 'AbortError') toast('Sharing failed: ' + e.message); }
      } else download();
    };
    $('#saveFile').onclick = download;
  }
  $('#import').onclick = () => $('#importIn').click();
  $('#importIn').onchange = async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    let msg;
    try {
      if (f.size > 5 * 1024 * 1024) throw new Error('File too large');
      const r = importJson(await f.text());
      msg = `${r.added} added, ${r.updated} updated, ${r.same} unchanged.`;
      fetchMissingLogos();
    } catch (err) { msg = 'This file could not be read: ' + err.message; }
    await confirmDialog('Cards', msg);
    render();
  };
  $('#logos').onclick = async () => {
    toast('Looking up logos…');
    let found = 0;
    for (const c of cards) if (c.url && await fetchLogo(c, true)) found++;
    toast(`${found} logo(s) found`);
  };
}

function render() {
  const r = route();
  window.scrollTo(0, 0);
  if (r.view === 'card' && r.id) viewDetail(r.id);
  else if (r.view === 'edit' && r.id) viewEdit(r.id);
  else if (r.view === 'new') viewEdit(null);
  else if (r.view === 'settings') viewSettings();
  else viewHome();
}
window.addEventListener('hashchange', () => { sessionStorage.setItem('lc.nav', '1'); render(); });
window.addEventListener('online', fetchMissingLogos);
window.addEventListener('storage', e => { if (e.key === KEY) { cards = load(KEY, []).map(normalizeCard); render(); } });
render();
fetchMissingLogos();
if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') {
  navigator.serviceWorker && navigator.serviceWorker.register('sw.js').catch(() => {});
}
