/*
 * EasyDesk core — the shared engine behind every EasyDesk app.
 * Offline-first: data lives in the browser's IndexedDB on the user's own device.
 * Nothing is sent anywhere. Backups go to a file the user picks.
 *
 * An app calls ED.boot({...}) with its modules. See TEMPLATE.md in the repo.
 */
(function () {
  'use strict';
  const CFG = window.EASYDESK_CONFIG || {};
  const ED = (window.ED = {});
  let APP = null;
  let idb = null;
  let saveTimer = null, backupTimer = null;
  let fileHandle = null; // browser auto-backup file
  ED.role = 'owner';
  ED.data = null;

  /* ---------- small helpers ---------- */
  ED.uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  ED.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const esc = ED.esc;
  ED.num = (v) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
  ED.round = (n) => Math.round((ED.num(n) + Number.EPSILON) * 100) / 100;
  ED.money = (n) => {
    const s = (ED.data && ED.data.settings.currency) || '₹';
    const v = ED.round(n);
    return s + v.toLocaleString(undefined, { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });
  };
  const pad = (n) => String(n).padStart(2, '0');
  ED.iso = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  ED.today = () => ED.iso(new Date());
  ED.parse = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
  ED.addDays = (s, n) => { const d = ED.parse(s); d.setDate(d.getDate() + n); return ED.iso(d); };
  ED.diffDays = (a, b) => Math.round((ED.parse(b) - ED.parse(a)) / 86400000);
  ED.fmtDate = (s) => { if (!s) return ''; const d = ED.parse(s); return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }); };
  ED.fmtShort = (s) => { const d = ED.parse(s); return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short' }); };
  ED.monthStart = (s) => s.slice(0, 8) + '01';
  ED.monthEnd = (s) => { const d = ED.parse(s); return ED.iso(new Date(d.getFullYear(), d.getMonth() + 1, 0)); };
  ED.nowStamp = () => new Date().toISOString();
  ED.sum = (arr, f) => arr.reduce((a, x) => a + ED.num(f ? f(x) : x), 0);
  ED.byId = (col, id) => (ED.data[col] || []).find((x) => x.id === id);
  ED.inRange = (d, from, to) => (!from || d >= from) && (!to || d <= to);
  async function sha(s) {
    if (window.crypto && crypto.subtle) {
      const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
      return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
    }
    let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return 'x' + (h >>> 0).toString(16);
  }
  ED.sha = sha;

  /* ---------- storage (IndexedDB, falls back to localStorage) ---------- */
  function openIDB(name) {
    return new Promise((res) => {
      try {
        const r = indexedDB.open(name, 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => res(r.result);
        r.onerror = () => res(null);
      } catch (e) { res(null); }
    });
  }
  function kvGet(key) {
    if (!idb) return Promise.resolve(JSON.parse(localStorage.getItem(APP.id + ':' + key) || 'null'));
    return new Promise((res) => {
      const t = idb.transaction('kv').objectStore('kv').get(key);
      t.onsuccess = () => res(t.result == null ? null : t.result);
      t.onerror = () => res(null);
    });
  }
  function kvSet(key, val) {
    if (!idb) { try { localStorage.setItem(APP.id + ':' + key, JSON.stringify(val)); } catch (e) { ED.toast('Storage full. Export a backup now.', 'bad'); } return Promise.resolve(); }
    return new Promise((res) => {
      const t = idb.transaction('kv', 'readwrite');
      t.objectStore('kv').put(val, key);
      t.oncomplete = res; t.onerror = res;
    });
  }
  ED.save = function () {
    ED.data.meta.updatedAt = ED.nowStamp();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => kvSet('data', ED.data), 150);
    clearTimeout(backupTimer);
    backupTimer = setTimeout(autoBackup, 2500);
  };
  window.addEventListener('beforeunload', () => { if (saveTimer) { clearTimeout(saveTimer); kvSet('data', ED.data); } });

  function freshData() {
    const d = { meta: { app: APP.id, version: 1, createdAt: ED.nowStamp(), updatedAt: ED.nowStamp(), lastBackup: null, deviceCode: null, premiumKey: null }, settings: Object.assign({ currency: '₹', theme: 'light', accent: 'blue', setupDone: false }, JSON.parse(JSON.stringify(APP.defaults || {}))) };
    (APP.collections || []).forEach((c) => (d[c] = []));
    return d;
  }
  function normalize(d) {
    const f = freshData();
    d.meta = Object.assign(f.meta, d.meta || {});
    d.settings = Object.assign(f.settings, d.settings || {});
    (APP.collections || []).forEach((c) => { if (!Array.isArray(d[c])) d[c] = []; });
    return d;
  }

  /* ---------- backup ---------- */
  ED.native = window.easydeskNative || null; // provided by the Windows desktop app
  function backupJSON() { return JSON.stringify({ easydesk: true, app: APP.id, exportedAt: ED.nowStamp(), data: ED.data }, null, 1); }
  async function autoBackup() {
    try {
      if (ED.native && ED.data.settings.autoBackup !== false) {
        const r = await ED.native.writeBackup(APP.id, backupJSON());
        if (r && r.ok) { ED.data.meta.lastBackup = ED.nowStamp(); ED.data.meta.lastBackupPath = r.path; kvSet('data', ED.data); }
      } else if (fileHandle) {
        const p = await fileHandle.queryPermission({ mode: 'readwrite' });
        if (p !== 'granted') return;
        const w = await fileHandle.createWritable();
        await w.write(backupJSON()); await w.close();
        ED.data.meta.lastBackup = ED.nowStamp(); ED.data.meta.lastBackupPath = fileHandle.name; kvSet('data', ED.data);
      }
    } catch (e) { console.warn('auto-backup failed', e); }
  }
  ED.backupNow = autoBackup;
  ED.exportBackup = function () {
    const name = APP.id + '-backup-' + ED.today() + '.json';
    download(name, backupJSON(), 'application/json');
    ED.data.meta.lastBackup = ED.nowStamp(); ED.data.meta.lastBackupPath = name + ' (Downloads)'; ED.save();
    ED.toast('Backup saved as ' + name);
  };
  ED.importBackup = function (file) {
    const r = new FileReader();
    r.onload = async () => {
      try {
        const j = JSON.parse(r.result);
        const d = j.data || j;
        if (!d.settings || !d.meta) throw new Error('Not an EasyDesk backup');
        if (d.meta.app && d.meta.app !== APP.id) throw new Error('This backup is from a different EasyDesk app (' + d.meta.app + ')');
        if (!(await ED.confirm('Replace ALL current data with this backup from ' + (j.exportedAt ? new Date(j.exportedAt).toLocaleString() : 'file') + '?'))) return;
        ED.data = normalize(d); await kvSet('data', ED.data); ED.toast('Backup restored'); applyLook(); ED.go('dashboard');
      } catch (e) { ED.toast('Could not import: ' + e.message, 'bad'); }
    };
    r.readAsText(file);
  };
  async function pickBackupFile() {
    if (ED.native) {
      const r = await ED.native.chooseBackupFolder(APP.id);
      if (r && r.ok) { ED.data.settings.autoBackup = true; ED.save(); await autoBackup(); ED.toast('Auto-backup folder: ' + r.path); ED.render(); }
      return;
    }
    if (!window.showSaveFilePicker) { ED.toast('This browser cannot auto-save to a file. Use "Download backup" or the Windows app.', 'bad'); return; }
    try {
      fileHandle = await window.showSaveFilePicker({ suggestedName: APP.id + '-data.json', types: [{ description: 'EasyDesk data', accept: { 'application/json': ['.json'] } }] });
      await kvSet('fileHandle', fileHandle);
      await autoBackup(); ED.toast('Auto-backup is on: ' + fileHandle.name); ED.render();
    } catch (e) { /* cancelled */ }
  }
  async function reEnableHandle() {
    if (!fileHandle) return;
    const p = await fileHandle.requestPermission({ mode: 'readwrite' });
    if (p === 'granted') { await autoBackup(); ED.toast('Auto-backup resumed'); ED.render(); }
  }
  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/plain' }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  ED.download = download;
  ED.csv = function (name, cols, rows) {
    const q = (v) => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const lines = [cols.map((c) => q(c.label)).join(',')].concat(rows.map((r) => cols.map((c) => q(c.csv ? c.csv(r) : c.get ? c.get(r) : r[c.key])).join(',')));
    download(name + '-' + ED.today() + '.csv', '\ufeff' + lines.join('\r\n'), 'text/csv');
  };

  /* ---------- UI primitives ---------- */
  ED.toast = function (msg, kind) {
    let box = document.getElementById('toasts');
    if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.appendChild(box); }
    const t = document.createElement('div'); t.className = 'toast ' + (kind || ''); t.textContent = msg; box.appendChild(t);
    setTimeout(() => t.remove(), 3200);
  };
  ED.modal = function (o) {
    const bg = document.createElement('div'); bg.className = 'modal-bg no-print';
    bg.innerHTML = `<div class="modal ${o.wide ? 'wide' : ''}"><div class="modal-h"><h2>${esc(o.title)}</h2>${o.headExtra || ''}<button class="x" data-x>&times;</button></div><div class="modal-b">${o.body || ''}</div>${o.actions === false ? '' : '<div class="modal-f"></div>'}</div>`;
    const close = () => { bg.remove(); document.removeEventListener('keydown', onKey); o.onClose && o.onClose(); };
    const onKey = (e) => { if (e.key === 'Escape' && document.querySelectorAll('.modal-bg').length && document.querySelectorAll('.modal-bg')[document.querySelectorAll('.modal-bg').length - 1] === bg) close(); };
    document.addEventListener('keydown', onKey);
    bg.querySelector('[data-x]').onclick = close;
    bg.addEventListener('mousedown', (e) => { if (e.target === bg && !o.sticky) close(); });
    const foot = bg.querySelector('.modal-f');
    const m = { el: bg, body: bg.querySelector('.modal-b'), close };
    if (foot) {
      const acts = o.actions || [{ label: 'Close' }];
      const left = document.createElement('div'); left.className = 'left'; foot.appendChild(left);
      acts.forEach((a) => {
        const b = document.createElement('button'); b.className = 'btn ' + (a.cls || ''); b.textContent = a.label;
        b.onclick = async () => { if (a.onClick) { const r = await a.onClick(m); if (r === false) return; } if (a.keepOpen) return; close(); };
        (a.left ? left : foot).appendChild(b);
      });
    }
    document.body.appendChild(bg);
    const first = bg.querySelector('.modal-b input:not([type=hidden]):not([readonly]),.modal-b select');
    if (first && !o.noFocus) setTimeout(() => first.focus(), 30);
    o.onOpen && o.onOpen(m);
    return m;
  };
  ED.confirm = (msg, okLabel) => new Promise((res) => {
    let done = false;
    ED.modal({ title: 'Please confirm', body: `<p style="margin:0">${esc(msg)}</p>`, noFocus: true, onClose: () => { if (!done) res(false); },
      actions: [{ label: 'Cancel' }, { label: okLabel || 'Yes, continue', cls: 'primary', onClick: () => { done = true; res(true); } }] });
  });
  ED.prompt = (title, label, value) => new Promise((res) => {
    let done = false;
    ED.modal({ title, body: `<label class="f">${esc(label)}</label><input id="pv" value="${esc(value || '')}">`, onClose: () => { if (!done) res(null); },
      actions: [{ label: 'Cancel' }, { label: 'OK', cls: 'primary', onClick: (m) => { done = true; res(m.body.querySelector('#pv').value); } }] });
  });

  /* Form builder. field: {k,label,type,options,req,col,ph,step,min,help,attrs} */
  ED.form = function (fields, v) {
    v = v || {};
    return '<div class="form-grid">' + fields.map((f) => {
      if (f.type === 'html') return `<div class="${f.col || 'c6'}">${f.html}</div>`;
      const val = v[f.k] == null ? (f.def == null ? '' : f.def) : v[f.k];
      const id = 'f_' + f.k;
      const at = `id="${id}" name="${f.k}" ${f.req ? 'required' : ''} ${f.attrs || ''}`;
      let inp;
      if (f.type === 'select') {
        inp = `<select ${at}>` + (f.options || []).map((o) => { const ov = typeof o === 'object' ? o.v : o, ol = typeof o === 'object' ? o.l : o; return `<option value="${esc(ov)}" ${String(ov) === String(val) ? 'selected' : ''}>${esc(ol)}</option>`; }).join('') + '</select>';
      } else if (f.type === 'textarea') inp = `<textarea ${at} placeholder="${esc(f.ph || '')}">${esc(val)}</textarea>`;
      else if (f.type === 'checkbox') inp = `<label style="display:flex;gap:8px;align-items:center;padding-top:6px"><input type="checkbox" ${at} ${val ? 'checked' : ''}> ${esc(f.cbLabel || '')}</label>`;
      else inp = `<input type="${f.type || 'text'}" ${at} value="${esc(val)}" placeholder="${esc(f.ph || '')}" ${f.step ? 'step="' + f.step + '"' : ''} ${f.min != null ? 'min="' + f.min + '"' : ''} ${f.list ? 'list="' + f.list + '"' : ''} autocomplete="off">`;
      return `<div class="${f.col || ''}"><label class="f" for="${id}">${esc(f.label)}${f.req ? ' *' : ''}</label>${inp}${f.help ? `<div class="muted" style="font-size:11.5px;margin-top:3px">${f.help}</div>` : ''}</div>`;
    }).join('') + '</div>';
  };
  ED.readForm = function (root, fields) {
    const o = {}; let missing = null;
    root.querySelectorAll('[name]').forEach((el) => {
      if (el.type === 'checkbox') o[el.name] = el.checked;
      else if (el.type === 'number') o[el.name] = el.value === '' ? '' : ED.num(el.value);
      else o[el.name] = el.value.trim();
      if (el.required && (o[el.name] === '' || o[el.name] == null) && !missing) missing = el;
    });
    if (missing) { missing.focus(); ED.toast('Please fill: ' + (root.querySelector('label[for="' + missing.id + '"]') || {}).textContent, 'bad'); return null; }
    return o;
  };
  /* Table. cols: {label,key,get(r)->html,num,csv} */
  ED.table = function (cols, rows, o) {
    o = o || {};
    if (!rows.length) return `<div class="tbl-wrap"><div class="empty">${o.empty || 'Nothing here yet.'}</div></div>`;
    const head = '<tr>' + cols.map((c) => `<th class="${c.num ? 'num' : ''}">${esc(c.label)}</th>`).join('') + '</tr>';
    const body = rows.map((r, i) => `<tr class="${o.onRow ? 'click' : ''}" data-i="${i}">` + cols.map((c) => `<td class="${c.num ? 'num' : ''}">${c.get ? c.get(r) : esc(r[c.key])}</td>`).join('') + '</tr>').join('');
    const foot = o.foot ? '<tfoot><tr>' + o.foot.map((f, i) => `<td class="${cols[i] && cols[i].num ? 'num' : ''}">${f == null ? '' : f}</td>`).join('') + '</tr></tfoot>' : '';
    return `<div class="tbl-wrap"><table class="t">${'<thead>' + head + '</thead>'}<tbody>${body}</tbody>${foot}</table></div>`;
  };
  ED.bindRows = function (root, rows, fn) {
    root.querySelectorAll('tbody tr[data-i]').forEach((tr) => tr.addEventListener('click', (e) => { if (e.target.closest('button,a,input,select')) return; fn(rows[+tr.dataset.i]); }));
  };
  ED.print = function (html) {
    let pa = document.getElementById('print-area');
    if (!pa) { pa = document.createElement('div'); pa.id = 'print-area'; document.body.appendChild(pa); }
    pa.innerHTML = html;
    setTimeout(() => window.print(), 60);
  };
  ED.docFooter = () => ED.isPremium() ? '' : `<div class="foot">Made with ${esc(CFG.brand || 'EasyDesk')} — free offline business software</div>`;
  ED.docLogo = () => (ED.isPremium() && ED.data.settings.logo) ? `<img class="logo" src="${ED.data.settings.logo}" alt="">` : '';
  ED.bars = function (items) { // [{label, value}]
    const max = Math.max(1, ...items.map((x) => x.value));
    return '<div class="bars">' + items.map((x) => `<div class="bw" title="${esc(x.label)}: ${esc(ED.money(x.value))}"><div class="b" style="height:${Math.max(1, (x.value / max) * 100)}%"></div><div class="bl">${esc(x.label)}</div></div>`).join('') + '</div>';
  };
  ED.hbar = (v, max) => `<div class="hbar"><i style="width:${max ? Math.min(100, (v / max) * 100) : 0}%"></i></div>`;

  /* ---------- premium (honor-system unlock) ---------- */
  ED.isPremium = () => !!(ED.data && ED.data.meta.premiumOk);
  async function unlockCodeFor(device) { return (await sha((CFG.unlockSecret || '') + '|' + device)).slice(0, 12).toUpperCase().replace(/(.{4})(?=.)/g, '$1-'); }
  ED.unlockCodeFor = unlockCodeFor;
  function deviceCode() {
    if (!ED.data.meta.deviceCode) { ED.data.meta.deviceCode = Math.random().toString(36).slice(2, 6).toUpperCase() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase(); ED.save(); }
    return ED.data.meta.deviceCode;
  }

  function qrSvg(text) {
    if (!window.qrcode || !text) return '';
    try { const q = window.qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag(4, 2); } catch (e) { return ''; }
  }
  ED.qrSvg = qrSvg;

  /* ---------- look ---------- */
  function applyLook() {
    const s = ED.data.settings;
    document.documentElement.dataset.theme = s.theme === 'dark' ? 'dark' : 'light';
    const acc = ED.isPremium() ? s.accent : 'blue';
    if (acc && acc !== 'blue') document.documentElement.dataset.accent = acc; else delete document.documentElement.dataset.accent;
  }
  ED.applyLook = applyLook;

  /* ---------- shell & router ---------- */
  let current = null;
  function modules() {
    return APP.modules.concat(CORE_MODULES).filter((m) => !(m.ownerOnly && ED.role !== 'owner'));
  }
  ED.go = (r) => { if (location.hash === '#/' + r) ED.render(); else location.hash = '#/' + r; };
  ED.route = () => { const h = location.hash.replace(/^#\/?/, '').split('/'); return { id: h[0] || 'dashboard', arg: decodeURIComponent(h.slice(1).join('/')) }; };
  function shell() {
    const s = ED.data.settings;
    document.body.innerHTML = `<div class="app"><aside class="side" id="side">
      <div class="brand"><div class="logo">${APP.icon}</div><div>${esc(s.name || APP.name)}<small>${esc(APP.name)}${ED.isPremium() ? ' · Premium' : ''}</small></div></div>
      <nav class="nav" id="nav"></nav>
      <div class="side-foot"><div class="row"><span class="grow">${ED.role === 'owner' ? 'Owner' : 'Staff'} mode</span>${s.pinOwner ? '<button class="btn sm" id="lockBtn">🔒 Lock</button>' : ''}</div><div id="bkInfo" style="margin-top:6px"></div></div>
    </aside><div class="main"><div class="top no-print"><button class="btn menu-btn" id="menuBtn">☰</button><h1 id="title"></h1><input class="search" id="gsearch" placeholder="Search…  (press /)">${APP.topAction ? `<button class="btn primary" id="topAct">${APP.topAction.label}</button>` : ''}</div><div class="content" id="content"></div></div></div><div id="toasts"></div>`;
    const lb = document.getElementById('lockBtn'); if (lb) lb.onclick = () => lockScreen();
    document.getElementById('menuBtn').onclick = () => document.getElementById('side').classList.toggle('open');
    if (APP.topAction) document.getElementById('topAct').onclick = APP.topAction.onClick;
    const gs = document.getElementById('gsearch');
    gs.addEventListener('keydown', (e) => { if (e.key === 'Enter' && gs.value.trim()) { globalSearch(gs.value.trim()); gs.value = ''; } });
  }
  function renderNav() {
    const { id } = ED.route();
    let sec = null, html = '';
    modules().forEach((m) => {
      if (m.hidden) return;
      if (m.section && m.section !== sec) { sec = m.section; html += `<div class="sec">${esc(sec)}</div>`; }
      html += `<a href="#/${m.id}" class="${m.id === id ? 'on' : ''}"><span class="ic">${m.icon}</span>${esc(m.label)}</a>`;
    });
    document.getElementById('nav').innerHTML = html;
    const bi = document.getElementById('bkInfo');
    const lb = ED.data.meta.lastBackup;
    const days = lb ? Math.floor((Date.now() - new Date(lb)) / 86400000) : null;
    bi.innerHTML = lb ? `Backup: ${days === 0 ? 'today' : days + ' day(s) ago'}` : `<a href="#/data" style="color:var(--warn)">⚠ No backup yet</a>`;
  }
  ED.render = function () {
    if (!document.getElementById('content')) shell();
    const { id, arg } = ED.route();
    let m = modules().find((x) => x.id === id);
    if (!m) m = modules()[0];
    current = m;
    renderNav();
    document.getElementById('title').textContent = m.title || m.label;
    document.getElementById('side').classList.remove('open');
    const c = document.getElementById('content');
    c.innerHTML = '';
    try { m.render(c, arg); } catch (e) { console.error(e); c.innerHTML = `<div class="card"><b>Something went wrong on this page.</b><pre class="muted">${esc(e.stack || e)}</pre></div>`; }
    window.scrollTo(0, 0);
  };
  ED.refresh = () => ED.render();
  window.addEventListener('hashchange', () => { if (ED.data && document.getElementById('content')) ED.render(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !document.querySelector('.modal-bg')) { const g = document.getElementById('gsearch'); if (g && g.offsetParent) { e.preventDefault(); g.focus(); } }
  });
  function globalSearch(q) {
    const res = APP.search ? APP.search(q.toLowerCase()) : [];
    const m = ED.modal({ title: 'Search: ' + q, wide: true, body: res.length ? res.map((r, i) => `<div class="card" style="margin-bottom:8px;cursor:pointer;padding:10px 14px" data-i="${i}"><div class="row"><span class="badge b-acc">${esc(r.type)}</span><b>${esc(r.title)}</b><span class="muted">${esc(r.sub || '')}</span></div></div>`).join('') : '<div class="empty">No matches.</div>' });
    m.body.querySelectorAll('[data-i]').forEach((el) => (el.onclick = () => { m.close(); res[+el.dataset.i].open(); }));
  }

  /* ---------- lock screen & roles ---------- */
  function lockScreen() {
    const s = ED.data.settings;
    document.body.innerHTML = `<div class="center-screen"><div class="card lock"><div class="logo">${APP.icon}</div><h2 style="margin:4px 0">${esc(s.name || APP.name)}</h2><p class="muted">Enter your PIN</p><input class="pin-input" id="pin" type="password" inputmode="numeric" maxlength="8" autocomplete="off"><button class="btn primary mt" style="width:100%;justify-content:center" id="go">Unlock</button><p class="muted" style="font-size:12px;margin-top:14px">Owner PIN opens everything. Staff PIN hides money reports, expenses and settings.</p></div></div><div id="toasts"></div>`;
    const pin = document.getElementById('pin'); pin.focus();
    const go = async () => {
      const h = await sha(APP.id + ':' + pin.value);
      if (h === s.pinOwner) ED.role = 'owner';
      else if (s.pinStaff && h === s.pinStaff) ED.role = 'staff';
      else { ED.toast('Wrong PIN', 'bad'); pin.value = ''; return; }
      sessionStorage.setItem(APP.id + ':role', ED.role);
      document.body.innerHTML = ''; ED.render();
    };
    document.getElementById('go').onclick = go;
    pin.addEventListener('keydown', (e) => e.key === 'Enter' && go());
    sessionStorage.removeItem(APP.id + ':role');
  }

  /* ---------- built-in modules: data, security, premium, help ---------- */
  const CORE_MODULES = [
    { id: 'data', label: 'Backup & Data', icon: '💾', section: 'System', ownerOnly: true, render: renderData },
    { id: 'security', label: 'Security & Look', icon: '🔐', section: 'System', ownerOnly: true, render: renderSecurity },
    { id: 'premium', label: 'Premium', icon: '⭐', section: 'System', render: renderPremium },
    { id: 'help', label: 'Help', icon: '❓', section: 'System', render: renderHelp }
  ];
  function renderData(c) {
    const m = ED.data.meta;
    const native = !!ED.native;
    const canPick = native || !!window.showSaveFilePicker;
    const counts = (APP.collections || []).map((k) => `<span class="badge">${esc(k)}: ${ED.data[k].length}</span>`).join(' ');
    c.innerHTML = `<div class="grid g2">
      <div class="card"><h3>💾 Where your data lives</h3>
        <p>Your data is saved <b>on this ${native ? 'computer' : 'device, inside this browser'}</b>. Nothing is uploaded anywhere. It works with no internet.</p>
        <p class="muted">${counts}</p>
        <p>Last backup: <b>${m.lastBackup ? new Date(m.lastBackup).toLocaleString() : 'never'}</b>${m.lastBackupPath ? `<br><span class="muted">${esc(m.lastBackupPath)}</span>` : ''}</p>
        <div class="row"><button class="btn primary" id="dl">⬇ Download backup file</button><label class="btn">⬆ Restore from backup<input type="file" accept=".json,application/json" id="imp" hidden></label></div>
      </div>
      <div class="card"><h3>🔁 Automatic backup to a folder you choose</h3>
        ${canPick ? `<p>Pick a file or folder once. After that, every change is saved there automatically. Tip: choose a folder inside <b>OneDrive, Google Drive or Dropbox</b> on your computer and your data is also kept safe in your own cloud, with no extra sign-in.</p>
        <div class="row"><button class="btn primary" id="pick">${native ? '📁 Choose backup folder' : '📄 Choose backup file'}</button>${fileHandle && !native ? '<button class="btn" id="re">Resume auto-backup</button>' : ''}${native ? '<button class="btn" id="bn">Back up now</button>' : ''}</div>
        ${fileHandle && !native ? `<p class="muted">Current file: ${esc(fileHandle.name)}. After reopening the app, press “Resume auto-backup” once.</p>` : ''}`
        : `<p>This browser can't write to a file automatically. Use <b>Download backup file</b> regularly, or use the Windows app or Chrome/Edge, which can.</p>`}
      </div>
      <div class="card"><h3>☁ Cloud database (optional)</h3>
        <p>Cloud sync is <b>off</b>. No account or database is connected automatically.</p>
        <p class="muted">Easiest cloud option today: use automatic backup into your OneDrive / Google Drive folder (left). A built-in sync with your own database is planned as an opt-in feature.</p>
        <button class="btn" disabled>Connect cloud (coming soon)</button>
      </div>
      <div class="card"><h3>📊 Export to Excel</h3><p>Download any list as a CSV file that opens in Excel or Google Sheets.</p><div class="row" id="csvs"></div></div>
      <div class="card"><h3>🧪 Sample data & reset</h3><p class="muted">Load demo data to explore, or wipe everything to start fresh. Download a backup first.</p>
        <div class="row">${APP.sample ? '<button class="btn" id="smp">Load sample data</button>' : ''}<button class="btn danger" id="wipe">Erase all data</button></div></div>
    </div>`;
    c.querySelector('#dl').onclick = ED.exportBackup;
    c.querySelector('#imp').onchange = (e) => e.target.files[0] && ED.importBackup(e.target.files[0]);
    const p = c.querySelector('#pick'); if (p) p.onclick = pickBackupFile;
    const re = c.querySelector('#re'); if (re) re.onclick = reEnableHandle;
    const bn = c.querySelector('#bn'); if (bn) bn.onclick = async () => { await autoBackup(); ED.toast('Backed up'); ED.render(); };
    const csvs = c.querySelector('#csvs');
    (APP.exports || []).forEach((x) => { const b = document.createElement('button'); b.className = 'btn sm'; b.textContent = x.label; b.onclick = x.run; csvs.appendChild(b); });
    const smp = c.querySelector('#smp'); if (smp) smp.onclick = async () => { if (await ED.confirm('Add sample data to this app? (Existing data is kept.)')) { APP.sample(); ED.save(); ED.toast('Sample data added'); ED.go('dashboard'); } };
    c.querySelector('#wipe').onclick = async () => {
      const t = await ED.prompt('Erase all data', 'Type ERASE to delete everything on this device', '');
      if (t === 'ERASE') { const keep = { deviceCode: ED.data.meta.deviceCode, premiumOk: ED.data.meta.premiumOk }; ED.data = freshData(); Object.assign(ED.data.meta, keep); await kvSet('data', ED.data); ED.toast('All data erased'); start(); }
    };
  }
  function renderSecurity(c) {
    const s = ED.data.settings;
    const prem = ED.isPremium();
    c.innerHTML = `<div class="grid g2">
      <div class="card"><h3>🔐 PIN lock</h3><p class="muted">Set an owner PIN to lock the app. Add a staff PIN so staff can do bookings and check-ins without seeing money reports, expenses or settings.</p>
        <div class="form-grid"><div><label class="f">Owner PIN (4–8 digits)</label><input id="po" type="password" inputmode="numeric" maxlength="8" placeholder="${s.pinOwner ? '•••• (set)' : 'not set'}"></div>
        <div><label class="f">Staff PIN</label><input id="ps" type="password" inputmode="numeric" maxlength="8" placeholder="${s.pinStaff ? '•••• (set)' : 'not set'}"></div></div>
        <div class="row mt"><button class="btn primary" id="savePin">Save PINs</button>${s.pinOwner ? '<button class="btn danger" id="clrPin">Remove PIN lock</button>' : ''}</div></div>
      <div class="card"><h3>🎨 Look</h3>
        <label class="f">Theme</label><div class="row mb"><button class="btn ${s.theme !== 'dark' ? 'primary' : ''}" data-th="light">☀ Light</button><button class="btn ${s.theme === 'dark' ? 'primary' : ''}" data-th="dark">🌙 Dark</button></div>
        <label class="f">Accent colour ${prem ? '' : '<span class="badge premium-tag">Premium</span>'}</label>
        <div class="row">${['blue', 'green', 'purple', 'rose', 'amber'].map((a) => `<button class="btn sm ${s.accent === a ? 'primary' : ''}" data-ac="${a}" ${prem || a === 'blue' ? '' : 'disabled'}>${a}</button>`).join('')}</div>
        <label class="f mt">Business logo on invoices ${prem ? '' : '<span class="badge premium-tag">Premium</span>'}</label>
        ${prem ? `<div class="row"><label class="btn sm">Upload logo<input type="file" accept="image/*" id="logo" hidden></label>${s.logo ? `<img src="${s.logo}" style="height:36px"><button class="btn sm danger" id="nologo">Remove</button>` : ''}</div>` : '<p class="muted">Unlock Premium to add your logo and remove the footer line from invoices.</p>'}
      </div></div>`;
    c.querySelectorAll('[data-th]').forEach((b) => (b.onclick = () => { s.theme = b.dataset.th; ED.save(); applyLook(); ED.render(); }));
    c.querySelectorAll('[data-ac]').forEach((b) => (b.onclick = () => { s.accent = b.dataset.ac; ED.save(); applyLook(); ED.render(); }));
    c.querySelector('#savePin').onclick = async () => {
      const po = c.querySelector('#po').value.trim(), ps = c.querySelector('#ps').value.trim();
      if (po && !/^\d{4,8}$/.test(po)) return ED.toast('Owner PIN must be 4–8 digits', 'bad');
      if (ps && !/^\d{4,8}$/.test(ps)) return ED.toast('Staff PIN must be 4–8 digits', 'bad');
      if (ps && !po && !s.pinOwner) return ED.toast('Set an owner PIN first', 'bad');
      if (po && ps && po === ps) return ED.toast('Owner and staff PINs must differ', 'bad');
      if (po) s.pinOwner = await sha(APP.id + ':' + po);
      if (ps) s.pinStaff = await sha(APP.id + ':' + ps);
      ED.save(); ED.toast('PINs saved. Write them down — they cannot be recovered.'); document.body.innerHTML = ''; ED.render();
    };
    const cp = c.querySelector('#clrPin'); if (cp) cp.onclick = async () => { if (await ED.confirm('Remove PIN lock?')) { delete s.pinOwner; delete s.pinStaff; ED.save(); document.body.innerHTML = ''; ED.render(); } };
    const lg = c.querySelector('#logo'); if (lg) lg.onchange = (e) => { const f = e.target.files[0]; if (!f) return; const r = new FileReader(); r.onload = () => { s.logo = r.result; ED.save(); ED.render(); }; r.readAsDataURL(f); };
    const nl = c.querySelector('#nologo'); if (nl) nl.onclick = () => { delete s.logo; ED.save(); ED.render(); };
  }
  function renderPremium(c) {
    const prem = ED.isPremium();
    const dev = deviceCode();
    const upi = CFG.upiId ? `upi://pay?pa=${encodeURIComponent(CFG.upiId)}&pn=${encodeURIComponent(CFG.upiName || CFG.brand || '')}&am=${CFG.premiumPriceINR}&cu=INR&tn=${encodeURIComponent((CFG.brand || 'EasyDesk') + ' Premium ' + dev)}` : '';
    const wallets = (CFG.cryptoWallets || []).filter((w) => w && w.address);
    const anyPay = CFG.upiId || wallets.length;
    c.innerHTML = `<div class="grid g2">
      <div class="card"><h3>⭐ ${esc(CFG.brand || 'EasyDesk')} Premium ${prem ? '<span class="badge b-ok">Active</span>' : ''}</h3>
        <p style="font-size:28px;font-weight:800;margin:6px 0">$${CFG.premiumPriceUSD || 1} <span class="muted" style="font-size:14px;font-weight:500">one-time · about ₹${CFG.premiumPriceINR || 90}</span></p>
        <p><b>Everything for running your business stays free.</b> Premium is a small thank-you that adds:</p>
        <ul><li>Your logo on invoices and receipts</li><li>No “Made with ${esc(CFG.brand || 'EasyDesk')}” line on printouts</li><li>Five accent colours</li><li>Supports future free updates</li></ul>
      </div>
      <div class="card"><h3>💳 How to pay</h3>
        ${anyPay ? `${CFG.upiId ? `<p><b>UPI (₹${CFG.premiumPriceINR || 90}):</b> <span class="code">${esc(CFG.upiId)}</span> <button class="btn sm" data-copy="${esc(CFG.upiId)}">Copy</button></p><div class="row" style="align-items:flex-start"><div style="background:#fff;padding:6px;border-radius:8px">${qrSvg(upi)}</div><div class="muted" style="max-width:220px;font-size:12.5px">Scan with any UPI app (GPay, PhonePe, Paytm, BHIM). The amount and your device code are filled in for you.</div></div>` : ''}
          ${wallets.map((w) => `<p class="mt"><b>${esc(w.coin)}:</b><br><span class="code" style="font-size:12px;word-break:break-all">${esc(w.address)}</span> <button class="btn sm" data-copy="${esc(w.address)}">Copy</button></p><div style="background:#fff;padding:6px;border-radius:8px;display:inline-block">${qrSvg(w.address)}</div>`).join('')}
          <p>Then send your payment proof and this device code${CFG.contact ? ` to <b>${esc(CFG.contact)}</b>` : ''}:</p>`
        : `<p class="muted">Payment details haven't been set up in this copy yet.</p><p>Your device code:</p>`}
        <p><span class="code">${esc(dev)}</span></p>
        <label class="f">Unlock code</label><div class="row"><input id="uk" placeholder="XXXX-XXXX-XXXX" style="max-width:220px"><button class="btn primary" id="un">Unlock</button></div>
        ${prem ? '<p class="muted mt">Premium is active on this device. Thank you!</p>' : ''}
      </div></div>`;
    c.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = () => { navigator.clipboard && navigator.clipboard.writeText(b.dataset.copy).then(() => ED.toast('Copied'), () => ED.toast(b.dataset.copy)); }));
    c.querySelector('#un').onclick = async () => {
      const v = c.querySelector('#uk').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      const want = (await unlockCodeFor(dev)).replace(/-/g, '');
      if (v && v === want) { ED.data.meta.premiumOk = true; ED.data.meta.premiumKey = v; ED.save(); applyLook(); document.body.innerHTML = ''; ED.render(); ED.toast('Premium unlocked. Thank you!'); }
      else ED.toast('That code does not match this device', 'bad');
    };
  }
  function renderHelp(c) {
    c.innerHTML = `<div class="grid g2">${(APP.help || []).map((h) => `<div class="card"><h3>${h.q}</h3><div>${h.a}</div></div>`).join('')}
      <div class="card"><h3>⌨ Shortcuts</h3><p><span class="kbd">/</span> search · <span class="kbd">Esc</span> close a window</p></div>
      <div class="card"><h3>📲 Install</h3><p>On a phone or in Chrome/Edge, use the browser menu → <b>Install app</b> / <b>Add to Home screen</b>. It then opens like a normal app and works offline. A Windows .exe version is on the project's GitHub Releases page.</p></div></div>`;
  }

  /* ---------- first run ---------- */
  function welcome() {
    document.body.innerHTML = `<div class="center-screen"><div class="card" style="max-width:560px;width:100%"><div class="row"><div class="brand" style="padding:0"><div class="logo">${APP.icon}</div></div><h2 style="margin:0">Welcome to ${esc(APP.name)}</h2></div>
      <p class="muted">Free, offline and private. Your data stays on this device.</p><div id="wf"></div>
      <div class="row mt"><button class="btn primary" id="start">Start</button>${APP.sample ? '<button class="btn" id="demo">Explore with sample data</button>' : ''}<label class="btn">Restore a backup<input type="file" accept=".json" id="wimp" hidden></label></div></div></div><div id="toasts"></div>`;
    const wf = document.getElementById('wf');
    wf.innerHTML = APP.setupForm ? APP.setupForm.html() : '';
    document.getElementById('start').onclick = () => {
      if (APP.setupForm && APP.setupForm.save(wf) === false) return;
      ED.data.settings.setupDone = true; ED.save(); document.body.innerHTML = ''; location.hash = '#/dashboard'; ED.render();
    };
    const d = document.getElementById('demo');
    if (d) d.onclick = () => { if (APP.setupForm) APP.setupForm.save(wf, true); APP.sample(); ED.data.settings.setupDone = true; ED.save(); document.body.innerHTML = ''; location.hash = '#/dashboard'; ED.render(); };
    document.getElementById('wimp').onchange = (e) => e.target.files[0] && ED.importBackup(e.target.files[0]);
  }

  async function start() {
    document.body.innerHTML = '';
    applyLook();
    if (!ED.data.settings.setupDone) return welcome();
    if (ED.data.settings.pinOwner) {
      const r = sessionStorage.getItem(APP.id + ':role');
      if (r) ED.role = r; else return lockScreen();
    } else ED.role = 'owner';
    ED.render();
  }

  ED.boot = async function (app) {
    APP = app;
    ED.app = app;
    document.title = app.name;
    idb = await openIDB('easydesk-' + app.id);
    const d = await kvGet('data');
    ED.data = d ? normalize(d) : freshData();
    try { fileHandle = idb ? await kvGet('fileHandle') : null; } catch (e) { fileHandle = null; }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    if (!d) await kvSet('data', ED.data);
    if (app.migrate) app.migrate(ED.data);
    await start();
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
  };
})();
