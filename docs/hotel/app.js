/*
 * EasyDesk Hotel — free offline hotel / guest-house / homestay management.
 * Built on the shared EasyDesk core (../core/core.js).
 */
(function () {
  'use strict';
  const { esc, money, num, round, today, addDays, diffDays, fmtDate, fmtShort, sum } = ED;
  const D = () => ED.data;
  const S = () => ED.data.settings;

  const STATUS = {
    reserved: { l: 'Reserved', c: 'b-info' },
    checked_in: { l: 'Checked in', c: 'b-ok' },
    checked_out: { l: 'Checked out', c: '' },
    cancelled: { l: 'Cancelled', c: 'b-bad' },
    no_show: { l: 'No-show', c: 'b-warn' }
  };
  const HK = {
    clean: { l: 'Clean', c: 'b-ok', ic: '✅' },
    dirty: { l: 'Dirty', c: 'b-warn', ic: '🧹' },
    inspected: { l: 'Inspected', c: 'b-acc', ic: '🔎' },
    ooo: { l: 'Out of order', c: 'b-bad', ic: '⛔' }
  };
  const ACTIVE = ['reserved', 'checked_in'];
  const SOURCES = ['Walk-in', 'Phone', 'WhatsApp', 'Website', 'Booking.com', 'MakeMyTrip', 'Goibibo', 'Agoda', 'Airbnb', 'Expedia', 'OYO', 'Travel agent', 'Corporate', 'Other'];
  const METHODS = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Cheque', 'OTA collected', 'Other'];
  const ID_TYPES = ['Aadhaar', 'Passport', 'Driving licence', 'Voter ID', 'PAN', 'Other'];

  /* ---------------- calculations ---------------- */
  const roomOf = (b) => ED.byId('rooms', b.roomId);
  const typeOf = (r) => r && ED.byId('roomTypes', r.typeId);
  const roomLabel = (id) => { const r = ED.byId('rooms', id); return r ? r.number : '—'; };
  const roomRate = (r) => { if (!r) return 0; if (num(r.rate)) return num(r.rate); const t = typeOf(r); return t ? num(t.rate) : 0; };
  function taxRateFor(nightly) {
    const s = S();
    if (s.taxMode === 'none') return 0;
    if (s.taxMode === 'slab') return nightly > num(s.slabLimit) ? num(s.slabHigh) : num(s.slabLow);
    return num(s.taxRate);
  }
  function totals(b) {
    const nights = Math.max(1, diffDays(b.checkIn, b.checkOut));
    const room = round(num(b.rate) * nights);
    const extras = round(sum(b.extras || [], (x) => num(x.qty || 1) * num(x.price)));
    const discount = round(num(b.discount));
    const sub = Math.max(0, round(room + extras - discount));
    const effNightly = nights ? (room - Math.min(discount, room)) / nights : 0;
    const rate = taxRateFor(effNightly);
    const tax = S().taxInclusive ? round(sub - sub / (1 + rate / 100)) : round(sub * rate / 100);
    const total = S().taxInclusive ? sub : round(sub + tax);
    const paid = round(sum(b.payments || [], (p) => p.amount));
    return { nights, room, extras, discount, sub, taxRate: rate, tax, total, paid, balance: round(total - paid) };
  }
  function overlaps(b, from, to) { return b.checkIn < to && from < b.checkOut; }
  function conflicts(roomId, from, to, exceptId) {
    return D().bookings.filter((b) => b.roomId === roomId && b.id !== exceptId && ACTIVE.includes(b.status) && overlaps(b, from, to));
  }
  function freeRooms(from, to, exceptId) {
    return D().rooms.filter((r) => r.status !== 'ooo' && !conflicts(r.id, from, to, exceptId).length);
  }
  function stayingOn(day) { return D().bookings.filter((b) => ACTIVE.concat('checked_out').includes(b.status) && b.checkIn <= day && day < b.checkOut); }
  function paymentsIn(from, to) {
    const out = [];
    D().bookings.forEach((b) => (b.payments || []).forEach((p) => { if (ED.inRange(p.date, from, to)) out.push(Object.assign({ booking: b }, p)); }));
    return out;
  }
  function nextNo(kind) {
    const s = S();
    if (kind === 'inv') { const n = s.nextInvoice || 1; s.nextInvoice = n + 1; return (s.invoicePrefix || 'INV-') + String(n).padStart(4, '0'); }
    const n = s.nextBooking || 1; s.nextBooking = n + 1; return (s.bookingPrefix || 'BK-') + String(n).padStart(4, '0');
  }
  const statusBadge = (b) => `<span class="badge ${STATUS[b.status].c}">${STATUS[b.status].l}</span>`;
  const guestOf = (b) => ED.byId('guests', b.guestId);

  /* ---------------- guests ---------------- */
  function findGuest(q) {
    q = (q || '').trim().toLowerCase();
    if (!q) return null;
    const digits = q.replace(/\D/g, '');
    return D().guests.find((g) => (digits.length >= 6 && (g.phone || '').replace(/\D/g, '').endsWith(digits.slice(-10))) || (g.name || '').toLowerCase() + ' — ' + (g.phone || '') === q);
  }
  function upsertGuest(info) {
    let g = info.guestId ? ED.byId('guests', info.guestId) : findGuest(info.phone) || null;
    if (!g) {
      g = { id: ED.uid(), name: info.name, phone: info.phone || '', email: info.email || '', idType: info.idType || '', idNumber: info.idNumber || '', address: info.address || '', city: '', country: '', company: '', gstin: '', vip: false, blacklist: false, notes: '', createdAt: ED.nowStamp() };
      D().guests.push(g);
    } else {
      ['name', 'phone', 'email', 'idType', 'idNumber', 'address'].forEach((k) => { if (info[k]) g[k] = info[k]; });
    }
    return g;
  }
  function guestStats(g) {
    const bs = D().bookings.filter((b) => b.guestId === g.id && b.status !== 'cancelled');
    return { visits: bs.filter((b) => b.status === 'checked_out').length, bookings: bs, spent: round(sum(bs.filter((b) => b.status === 'checked_out'), (b) => totals(b).total)), last: bs.map((b) => b.checkIn).sort().pop() };
  }

  /* ---------------- booking form ---------------- */
  function bookingForm(b, preset) {
    const isNew = !b;
    preset = preset || {};
    b = b ? JSON.parse(JSON.stringify(b)) : { id: ED.uid(), status: 'reserved', checkIn: preset.checkIn || today(), checkOut: preset.checkOut || addDays(preset.checkIn || today(), 1), roomId: preset.roomId || '', adults: 2, children: 0, source: 'Walk-in', discount: 0, extras: [], payments: [], notes: '', rate: '' };
    const g = b.guestId ? ED.byId('guests', b.guestId) : null;
    const gl = D().guests.filter((x) => !x.blacklist || x.id === b.guestId).map((x) => `<option value="${esc(x.name + ' — ' + (x.phone || ''))}">`).join('');
    const body = `<datalist id="gl">${gl}</datalist>
      <div class="form-grid">
        <div class="c4"><label class="f">Guest name * <span class="muted">(type to find a returning guest)</span></label><input id="g_name" list="gl" value="${esc(g ? g.name : b.guestName || '')}" autocomplete="off" required></div>
        <div class="c2"><label class="f">Phone</label><input id="g_phone" type="tel" value="${esc(g ? g.phone : b.guestPhone || '')}"></div>
        <div class="c2"><label class="f">ID type</label><select id="g_idType">${ID_TYPES.map((t) => `<option ${g && g.idType === t ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
        <div class="c2"><label class="f">ID number</label><input id="g_idNumber" value="${esc(g ? g.idNumber : '')}"></div>
        <div class="c2"><label class="f">Email</label><input id="g_email" type="email" value="${esc(g ? g.email : '')}"></div>
        <div class="c6" id="g_hint"></div>
        <div class="c2"><label class="f">Check-in *</label><input id="b_in" type="date" value="${b.checkIn}" required></div>
        <div class="c2"><label class="f">Check-out *</label><input id="b_out" type="date" value="${b.checkOut}" required></div>
        <div class="c2"><label class="f">Nights</label><input id="b_n" type="number" min="1" value="${Math.max(1, diffDays(b.checkIn, b.checkOut))}"></div>
        <div class="c2"><label class="f">Room * <span class="muted">(only free rooms)</span></label><select id="b_room"></select></div>
        <div class="c2"><label class="f">Rate / night</label><input id="b_rate" type="number" min="0" step="0.01" value="${b.rate}"></div>
        <div class="c1"><label class="f">Adults</label><input id="b_ad" type="number" min="1" value="${b.adults}"></div>
        <div class="c1"><label class="f">Kids</label><input id="b_ch" type="number" min="0" value="${b.children}"></div>
        <div class="c2"><label class="f">Booking source</label><select id="b_src">${SOURCES.map((x) => `<option ${x === b.source ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
        <div class="c2"><label class="f">Discount (${esc(S().currency)})</label><input id="b_disc" type="number" min="0" step="0.01" value="${b.discount || 0}"></div>
        <div class="c2"><label class="f">OTA / reference no.</label><input id="b_ref" value="${esc(b.ref || '')}"></div>
        ${isNew ? `<div class="c2"><label class="f">Advance paid now</label><input id="b_adv" type="number" min="0" step="0.01" value="0"></div><div class="c2"><label class="f">Advance method</label><select id="b_advm">${METHODS.map((x) => `<option>${x}</option>`).join('')}</select></div><div class="c2"><label class="f">Status</label><select id="b_st"><option value="reserved">Reserved</option><option value="checked_in" ${preset.checkInNow ? 'selected' : ''}>Check in now</option></select></div>` : ''}
        <div class="c6"><label class="f">Notes / special requests</label><textarea id="b_notes" style="min-height:50px">${esc(b.notes || '')}</textarea></div>
      </div><div class="sumbox mt" id="b_sum"></div>`;
    const m = ED.modal({
      title: isNew ? 'New booking' : 'Edit booking ' + (b.no || ''), wide: true, body,
      actions: [{ label: 'Cancel' }, { label: isNew ? 'Save booking' : 'Save changes', cls: 'primary', onClick: () => save() }]
    });
    const $ = (id) => m.body.querySelector('#' + id);
    let rateTouched = !isNew;
    function fillRooms() {
      const from = $('b_in').value, to = $('b_out').value;
      const free = from && to && to > from ? freeRooms(from, to, b.id) : [];
      const cur = $('b_room').value || b.roomId;
      const opts = free.map((r) => { const t = typeOf(r); return `<option value="${r.id}" ${r.id === cur ? 'selected' : ''}>${esc(r.number)} · ${esc(t ? t.name : '')} · ${money(roomRate(r))}${r.status === 'dirty' ? ' · needs cleaning' : ''}</option>`; });
      $('b_room').innerHTML = opts.length ? '<option value="">— choose a room —</option>' + opts.join('') : '<option value="">No free room for these dates</option>';
      if (cur && free.find((r) => r.id === cur)) $('b_room').value = cur;
    }
    function upd() {
      const from = $('b_in').value, to = $('b_out').value;
      const r = ED.byId('rooms', $('b_room').value);
      if (!rateTouched && r) $('b_rate').value = roomRate(r);
      const tmp = Object.assign({}, b, { checkIn: from, checkOut: to > from ? to : addDays(from, 1), rate: num($('b_rate').value), discount: num($('b_disc').value), payments: (b.payments || []).concat(isNew && num(($('b_adv') || {}).value) ? [{ amount: num($('b_adv').value) }] : []) });
      const t = totals(tmp);
      $('b_sum').innerHTML = `<div class="l"><span>Room: ${t.nights} night(s) × ${money(tmp.rate)}</span><b>${money(t.room)}</b></div>${t.extras ? `<div class="l"><span>Extras</span><b>${money(t.extras)}</b></div>` : ''}${t.discount ? `<div class="l"><span>Discount</span><b>− ${money(t.discount)}</b></div>` : ''}<div class="l"><span>Tax ${t.taxRate}%${S().taxInclusive ? ' (included)' : ''}</span><b>${money(t.tax)}</b></div><div class="l tot"><span>Total</span><span>${money(t.total)}</span></div><div class="l"><span>Paid</span><b>${money(t.paid)}</b></div><div class="l"><span>Balance</span><b style="color:${t.balance > 0 ? 'var(--bad)' : 'var(--ok)'}">${money(t.balance)}</b></div>`;
    }
    $('b_in').addEventListener('change', () => { const n = Math.max(1, num($('b_n').value)); $('b_out').value = addDays($('b_in').value, n); fillRooms(); upd(); });
    $('b_out').addEventListener('change', () => { const n = diffDays($('b_in').value, $('b_out').value); if (n < 1) { $('b_out').value = addDays($('b_in').value, 1); } $('b_n').value = Math.max(1, diffDays($('b_in').value, $('b_out').value)); fillRooms(); upd(); });
    $('b_n').addEventListener('input', () => { const n = Math.max(1, num($('b_n').value)); $('b_out').value = addDays($('b_in').value, n); fillRooms(); upd(); });
    $('b_room').addEventListener('change', () => { rateTouched = false; upd(); });
    $('b_rate').addEventListener('input', () => { rateTouched = true; upd(); });
    ['b_disc', 'b_adv'].forEach((id) => $(id) && $(id).addEventListener('input', upd));
    let gid = b.guestId || null;
    const hint = () => {
      const gg = gid && ED.byId('guests', gid);
      if (!gg) { $('g_hint').innerHTML = ''; return; }
      const st = guestStats(gg);
      $('g_hint').innerHTML = `<div class="row">${gg.vip ? '<span class="badge b-pur">VIP</span>' : ''}${gg.blacklist ? '<span class="badge b-bad">Blacklisted</span>' : ''}<span class="badge b-acc">Returning guest</span><span class="muted">${st.visits} past stay(s) · spent ${money(st.spent)}${gg.notes ? ' · ' + esc(gg.notes) : ''}</span></div>`;
    };
    $('g_name').addEventListener('change', () => {
      const v = $('g_name').value;
      const gg = D().guests.find((x) => x.name + ' — ' + (x.phone || '') === v);
      if (gg) { gid = gg.id; $('g_name').value = gg.name; $('g_phone').value = gg.phone || ''; $('g_email').value = gg.email || ''; $('g_idNumber').value = gg.idNumber || ''; if (gg.idType) $('g_idType').value = gg.idType; }
      hint();
    });
    $('g_phone').addEventListener('change', () => {
      const gg = findGuest($('g_phone').value);
      if (gg && !gid) { gid = gg.id; $('g_name').value = gg.name; $('g_email').value = gg.email || ''; $('g_idNumber').value = gg.idNumber || ''; if (gg.idType) $('g_idType').value = gg.idType; ED.toast('Returning guest found: ' + gg.name); }
      hint();
    });
    fillRooms(); upd(); hint();
    function save() {
      const name = $('g_name').value.trim();
      if (!name) { ED.toast('Enter the guest name', 'bad'); $('g_name').focus(); return false; }
      const from = $('b_in').value, to = $('b_out').value;
      if (!from || !to || to <= from) { ED.toast('Check-out must be after check-in', 'bad'); return false; }
      const roomId = $('b_room').value;
      if (!roomId) { ED.toast('Choose a room', 'bad'); return false; }
      if (conflicts(roomId, from, to, b.id).length) { ED.toast('That room is already booked for those dates', 'bad'); return false; }
      const gg = upsertGuest({ guestId: gid, name, phone: $('g_phone').value.trim(), email: $('g_email').value.trim(), idType: $('g_idType').value, idNumber: $('g_idNumber').value.trim() });
      if (gg.blacklist && isNew && !confirm(gg.name + ' is marked as blacklisted. Book anyway?')) return false;
      Object.assign(b, { guestId: gg.id, guestName: gg.name, guestPhone: gg.phone, checkIn: from, checkOut: to, roomId, rate: num($('b_rate').value), adults: num($('b_ad').value) || 1, children: num($('b_ch').value), source: $('b_src').value, discount: num($('b_disc').value), ref: $('b_ref').value.trim(), notes: $('b_notes').value.trim() });
      if (isNew) {
        b.no = nextNo('bk'); b.createdAt = ED.nowStamp();
        const adv = num($('b_adv').value);
        if (adv > 0) b.payments.push({ id: ED.uid(), date: today(), amount: adv, method: $('b_advm').value, note: 'Advance' });
        if ($('b_st').value === 'checked_in') { b.status = 'checked_in'; b.checkedInAt = ED.nowStamp(); }
        D().bookings.push(b);
      } else {
        const i = D().bookings.findIndex((x) => x.id === b.id); D().bookings[i] = b;
      }
      ED.save(); ED.toast(isNew ? 'Booking ' + b.no + ' saved' : 'Booking updated'); ED.refresh();
      if (isNew) setTimeout(() => bookingView(b.id), 50);
    }
  }

  /* ---------------- booking view (folio) ---------------- */
  function bookingView(id) {
    const b = ED.byId('bookings', id);
    if (!b) return;
    const t = totals(b);
    const r = roomOf(b), g = guestOf(b);
    const owner = ED.role === 'owner';
    const extrasRows = (b.extras || []).map((x) => `<tr><td>${fmtShort(x.date)}</td><td>${esc(x.desc)}</td><td class="num">${num(x.qty || 1)}</td><td class="num">${money(x.price)}</td><td class="num">${money(num(x.qty || 1) * num(x.price))}</td><td>${b.status !== 'checked_out' || owner ? `<button class="btn sm ghost" data-delx="${x.id}">✕</button>` : ''}</td></tr>`).join('');
    const payRows = (b.payments || []).map((p) => `<tr><td>${fmtShort(p.date)}</td><td>${esc(p.method)}</td><td>${esc(p.note || '')}</td><td class="num">${money(p.amount)}</td><td>${owner ? `<button class="btn sm ghost" data-delp="${p.id}">✕</button>` : ''}</td></tr>`).join('');
    const quick = (S().extrasCatalog || []).map((x, i) => `<button class="btn sm" data-q="${i}">+ ${esc(x.name)} ${money(x.price)}</button>`).join(' ');
    const isLateOut = b.status === 'checked_in' && b.checkOut < today();
    const body = `<div class="row mb">${statusBadge(b)}<span class="badge">${esc(b.source || '')}</span>${b.ref ? `<span class="badge">Ref ${esc(b.ref)}</span>` : ''}${b.invoiceNo ? `<span class="badge b-acc">${esc(b.invoiceNo)}</span>` : ''}${isLateOut ? '<span class="badge b-bad">Check-out overdue</span>' : ''}</div>
      <div class="grid g3 mb">
        <div class="card" style="padding:12px"><div class="stat"><span class="k">Guest</span><span style="font-weight:700">${esc(b.guestName)}</span><span class="s">${esc(b.guestPhone || '')}${g && g.idNumber ? ' · ' + esc(g.idType) + ' ' + esc(g.idNumber) : ''}</span></div></div>
        <div class="card" style="padding:12px"><div class="stat"><span class="k">Room ${esc(r ? r.number : '—')} · ${esc(typeOf(r) ? typeOf(r).name : '')}</span><span style="font-weight:700">${fmtShort(b.checkIn)} → ${fmtShort(b.checkOut)}</span><span class="s">${t.nights} night(s) · ${b.adults} adult(s)${b.children ? ', ' + b.children + ' kid(s)' : ''}</span></div></div>
        <div class="card" style="padding:12px"><div class="stat"><span class="k">Balance due</span><span class="v" style="color:${t.balance > 0 ? 'var(--bad)' : 'var(--ok)'}">${money(t.balance)}</span><span class="s">Total ${money(t.total)} · paid ${money(t.paid)}</span></div></div>
      </div>
      ${b.notes ? `<p class="muted">📝 ${esc(b.notes)}</p>` : ''}
      <h3 style="margin:8px 0">Extra charges</h3>
      ${b.status === 'cancelled' ? '' : `<div class="row mb">${quick}</div>`}
      <div class="tbl-wrap"><table class="t"><thead><tr><th>Date</th><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th><th></th></tr></thead><tbody>${extrasRows || '<tr><td colspan="6" class="muted">No extras yet</td></tr>'}</tbody></table></div>
      ${b.status === 'cancelled' ? '' : `<div class="form-grid mt"><div class="c2"><input id="x_desc" placeholder="Item (food, laundry…)"></div><div class="c1"><input id="x_qty" type="number" min="1" value="1"></div><div class="c1"><input id="x_price" type="number" min="0" step="0.01" placeholder="Price"></div><div class="c2"><button class="btn" id="x_add">Add charge</button></div></div>`}
      <h3 style="margin:16px 0 8px">Payments</h3>
      <div class="tbl-wrap"><table class="t"><thead><tr><th>Date</th><th>Method</th><th>Note</th><th class="num">Amount</th><th></th></tr></thead><tbody>${payRows || '<tr><td colspan="5" class="muted">No payments yet</td></tr>'}</tbody></table></div>
      <div class="form-grid mt"><div class="c2"><input id="p_amt" type="number" min="0" step="0.01" value="${t.balance > 0 ? t.balance : ''}" placeholder="Amount"></div><div class="c2"><select id="p_m">${METHODS.map((x) => `<option>${x}</option>`).join('')}</select></div><div class="c2"><button class="btn ok" id="p_add">Record payment</button></div></div>
      <div class="sumbox mt"><div class="l"><span>Room (${t.nights} × ${money(b.rate)})</span><b>${money(t.room)}</b></div><div class="l"><span>Extras</span><b>${money(t.extras)}</b></div>${t.discount ? `<div class="l"><span>Discount</span><b>− ${money(t.discount)}</b></div>` : ''}<div class="l"><span>Tax ${t.taxRate}%</span><b>${money(t.tax)}</b></div><div class="l tot"><span>Total</span><span>${money(t.total)}</span></div></div>`;
    const acts = [];
    if (b.status === 'reserved') {
      acts.push({ label: 'Cancel booking', cls: 'danger', left: true, onClick: async () => { if (await ED.confirm('Cancel booking ' + b.no + '?')) { b.status = 'cancelled'; b.cancelledAt = ED.nowStamp(); ED.save(); ED.refresh(); } else return false; } });
      if (b.checkIn <= today()) acts.push({ label: 'Mark no-show', left: true, onClick: () => { b.status = 'no_show'; ED.save(); ED.refresh(); } });
    }
    if (owner && ['cancelled', 'no_show'].includes(b.status)) acts.push({ label: 'Delete', cls: 'danger', left: true, onClick: async () => { if (await ED.confirm('Delete this booking forever?')) { D().bookings = D().bookings.filter((x) => x.id !== b.id); ED.save(); ED.refresh(); } else return false; } });
    if (['cancelled', 'no_show'].includes(b.status)) acts.push({ label: 'Restore booking', left: true, onClick: () => { if (conflicts(b.roomId, b.checkIn, b.checkOut, b.id).length) { ED.toast('Room is taken for those dates now. Edit the booking first.', 'bad'); } b.status = 'reserved'; ED.save(); ED.refresh(); } });
    if (b.status !== 'checked_out' || owner) acts.push({ label: 'Edit', left: true, onClick: () => { setTimeout(() => bookingForm(b), 0); } });
    acts.push({ label: 'Registration card', onClick: () => { printRegCard(b); return false; } });
    acts.push({ label: b.status === 'checked_out' ? 'Print invoice' : 'Print bill', onClick: () => { printInvoice(b); return false; } });
    if (b.status === 'reserved') acts.push({ label: '✔ Check in', cls: 'primary', onClick: () => checkIn(b) });
    if (b.status === 'checked_in') acts.push({ label: '✔ Check out', cls: 'primary', onClick: () => { setTimeout(() => checkOut(b), 0); } });
    const m = ED.modal({ title: 'Booking ' + (b.no || ''), wide: true, body, actions: acts, noFocus: true });
    const $ = (s) => m.body.querySelector(s);
    const reopen = () => { m.close(); ED.refresh(); bookingView(b.id); };
    m.body.querySelectorAll('[data-q]').forEach((el) => (el.onclick = () => { const x = S().extrasCatalog[+el.dataset.q]; b.extras.push({ id: ED.uid(), date: today(), desc: x.name, qty: 1, price: num(x.price) }); ED.save(); reopen(); }));
    const xa = $('#x_add'); if (xa) xa.onclick = () => { const d = $('#x_desc').value.trim(), p = num($('#x_price').value); if (!d || !p) return ED.toast('Enter item and price', 'bad'); b.extras.push({ id: ED.uid(), date: today(), desc: d, qty: num($('#x_qty').value) || 1, price: p }); ED.save(); reopen(); };
    m.body.querySelectorAll('[data-delx]').forEach((el) => (el.onclick = () => { b.extras = b.extras.filter((x) => x.id !== el.dataset.delx); ED.save(); reopen(); }));
    m.body.querySelectorAll('[data-delp]').forEach((el) => (el.onclick = async () => { if (await ED.confirm('Delete this payment?')) { b.payments = b.payments.filter((x) => x.id !== el.dataset.delp); ED.save(); reopen(); } }));
    $('#p_add').onclick = () => { const a = num($('#p_amt').value); if (a <= 0) return ED.toast('Enter an amount', 'bad'); b.payments.push({ id: ED.uid(), date: today(), amount: round(a), method: $('#p_m').value, note: '' }); ED.save(); ED.toast('Payment recorded'); reopen(); };
  }
  function checkIn(b) {
    const r = roomOf(b);
    if (b.checkIn > today()) { ED.toast('This booking starts on ' + fmtDate(b.checkIn) + '. Edit the date to check in early.', 'bad'); return false; }
    if (r && r.status === 'dirty') ED.toast('Note: room ' + r.number + ' is marked dirty');
    b.status = 'checked_in'; b.checkedInAt = ED.nowStamp();
    ED.save(); ED.toast(b.guestName + ' checked in to room ' + roomLabel(b.roomId)); ED.refresh();
  }
  async function checkOut(b) {
    const t0 = today();
    if (b.checkOut !== t0 && t0 > b.checkIn) {
      const early = t0 < b.checkOut;
      if (await ED.confirm(`${early ? 'Early' : 'Late'} check-out. Bill for the actual stay (${Math.max(1, diffDays(b.checkIn, t0))} night(s), ending today) instead of ${fmtDate(b.checkOut)}?`, 'Bill actual nights')) {
        if (!early && conflicts(b.roomId, b.checkIn, t0, b.id).length) ED.toast('Room has another booking in that period; check the calendar', 'bad');
        b.checkOut = t0;
      }
    }
    const t = totals(b);
    if (t.balance > 0.009) {
      const ok = await ED.confirm(`Balance of ${money(t.balance)} is still due. Record it as paid in cash and check out?`, 'Paid in cash, check out');
      if (ok) b.payments.push({ id: ED.uid(), date: t0, amount: t.balance, method: 'Cash', note: 'At check-out' });
      else if (!(await ED.confirm('Check out with ' + money(t.balance) + ' still unpaid?', 'Check out unpaid'))) return;
    }
    b.status = 'checked_out'; b.checkedOutAt = ED.nowStamp();
    if (!b.invoiceNo) b.invoiceNo = nextNo('inv');
    const r = roomOf(b); if (r && r.status !== 'ooo') r.status = 'dirty';
    ED.save(); ED.toast('Checked out. Room ' + roomLabel(b.roomId) + ' marked dirty for housekeeping.'); ED.refresh();
    printInvoicePrompt(b);
  }
  function printInvoicePrompt(b) {
    ED.modal({ title: 'Checked out ✔', body: `<p>Invoice <b>${esc(b.invoiceNo)}</b> is ready for ${esc(b.guestName)}.</p>`, actions: [{ label: 'Done' }, { label: 'Print invoice', cls: 'primary', onClick: () => printInvoice(b) }] });
  }

  /* ---------------- documents ---------------- */
  function hotelHead(title, right) {
    const s = S();
    return `<div class="head"><div>${ED.docLogo()}<h1>${esc(s.name || 'Hotel')}</h1><div>${esc(s.address || '')}</div><div>${esc(s.phone || '')}${s.email ? ' · ' + esc(s.email) : ''}</div>${s.taxId ? `<div>Tax ID / GSTIN: ${esc(s.taxId)}</div>` : ''}</div><div style="text-align:right"><h1 style="font-size:18px">${title}</h1>${right}</div></div>`;
  }
  function printInvoice(b) {
    const t = totals(b), g = guestOf(b) || {}, r = roomOf(b), ty = typeOf(r);
    const rows = [`<tr><td>Room ${esc(r ? r.number : '')} ${esc(ty ? ty.name : '')} (${fmtShort(b.checkIn)} – ${fmtShort(b.checkOut)})</td><td class="r">${t.nights}</td><td class="r">${money(b.rate)}</td><td class="r">${money(t.room)}</td></tr>`]
      .concat((b.extras || []).map((x) => `<tr><td>${esc(x.desc)} (${fmtShort(x.date)})</td><td class="r">${num(x.qty || 1)}</td><td class="r">${money(x.price)}</td><td class="r">${money(num(x.qty || 1) * num(x.price))}</td></tr>`)).join('');
    const pays = (b.payments || []).map((p) => `<tr><td>${fmtDate(p.date)}</td><td>${esc(p.method)}</td><td class="r">${money(p.amount)}</td></tr>`).join('');
    const no = b.invoiceNo || 'PROFORMA';
    ED.print(`<div class="doc">${hotelHead(b.invoiceNo ? 'TAX INVOICE' : 'BILL (PROVISIONAL)', `<div><b>${esc(no)}</b></div><div>Date: ${fmtDate(b.checkedOutAt ? b.checkedOutAt.slice(0, 10) : today())}</div><div>Booking: ${esc(b.no)}</div>`)}
      <div style="margin-top:12px"><b>Bill to:</b> ${esc(b.guestName)}${g.company ? ', ' + esc(g.company) : ''}<br>${esc(b.guestPhone || '')}${g.email ? ' · ' + esc(g.email) : ''}${g.address ? '<br>' + esc(g.address) : ''}${g.gstin ? '<br>GSTIN: ' + esc(g.gstin) : ''}</div>
      <table><thead><tr><th>Description</th><th class="r">Qty/Nights</th><th class="r">Rate</th><th class="r">Amount</th></tr></thead><tbody>${rows}
      ${t.discount ? `<tr><td colspan="3">Discount</td><td class="r">− ${money(t.discount)}</td></tr>` : ''}
      <tr><td colspan="3">Taxable amount</td><td class="r">${money(S().taxInclusive ? t.sub - t.tax : t.sub)}</td></tr>
      ${t.taxRate ? (S().taxSplit ? `<tr><td colspan="3">CGST ${t.taxRate / 2}%</td><td class="r">${money(t.tax / 2)}</td></tr><tr><td colspan="3">SGST ${t.taxRate / 2}%</td><td class="r">${money(t.tax / 2)}</td></tr>` : `<tr><td colspan="3">Tax ${t.taxRate}%</td><td class="r">${money(t.tax)}</td></tr>`) : ''}
      <tr class="tot"><td colspan="3">TOTAL</td><td class="r">${money(t.total)}</td></tr></tbody></table>
      ${pays ? `<table><thead><tr><th>Payment date</th><th>Method</th><th class="r">Amount</th></tr></thead><tbody>${pays}<tr class="tot"><td colspan="2">Balance due</td><td class="r">${money(t.balance)}</td></tr></tbody></table>` : ''}
      ${S().invoiceNote ? `<p style="margin-top:16px">${esc(S().invoiceNote)}</p>` : ''}
      <div style="display:flex;justify-content:space-between;margin-top:40px"><span>Guest signature</span><span>For ${esc(S().name || '')}</span></div>${ED.docFooter()}</div>`);
  }
  function printRegCard(b) {
    const g = guestOf(b) || {}, r = roomOf(b);
    const line = (k, v) => `<tr><th style="width:35%">${k}</th><td>${esc(v || '')}</td></tr>`;
    ED.print(`<div class="doc">${hotelHead('GUEST REGISTRATION CARD', `<div>${esc(b.no)}</div>`)}<table>
      ${line('Guest name', b.guestName)}${line('Phone', b.guestPhone)}${line('Email', g.email)}${line('Address', g.address)}${line('ID proof', (g.idType || '') + ' ' + (g.idNumber || ''))}${line('Nationality', g.country)}${line('Company / GSTIN', [g.company, g.gstin].filter(Boolean).join(' / '))}
      ${line('Room', r ? r.number : '')}${line('Arrival', fmtDate(b.checkIn) + ' ' + (S().checkInTime || ''))}${line('Departure', fmtDate(b.checkOut) + ' ' + (S().checkOutTime || ''))}${line('Guests', b.adults + ' adult(s), ' + (b.children || 0) + ' child(ren)')}${line('Purpose of visit', '')}${line('Coming from / going to', '')}
      </table><p style="margin-top:14px">${esc(S().houseRules || '')}</p><div style="display:flex;justify-content:space-between;margin-top:50px"><span>Guest signature</span><span>Front desk</span></div>${ED.docFooter()}</div>`);
  }

  /* ---------------- pages ---------------- */
  function dashboard(c) {
    const d0 = today();
    const rooms = D().rooms.filter((r) => r.status !== 'ooo');
    const inHouse = D().bookings.filter((b) => b.status === 'checked_in');
    const arrivals = D().bookings.filter((b) => b.status === 'reserved' && b.checkIn === d0);
    const departures = D().bookings.filter((b) => b.status === 'checked_in' && b.checkOut === d0);
    const overdue = D().bookings.filter((b) => b.status === 'checked_in' && b.checkOut < d0);
    const noShows = D().bookings.filter((b) => b.status === 'reserved' && b.checkIn < d0);
    const occ = rooms.length ? Math.round((inHouse.length / rooms.length) * 100) : 0;
    const todayPay = sum(paymentsIn(d0, d0), (p) => p.amount);
    const ms = ED.monthStart(d0);
    const monthPay = sum(paymentsIn(ms, d0), (p) => p.amount);
    const monthExp = sum(D().expenses.filter((e) => ED.inRange(e.date, ms, d0)), (e) => e.amount);
    const dues = D().bookings.filter((b) => ['checked_in', 'checked_out'].includes(b.status)).map((b) => ({ b, t: totals(b) })).filter((x) => x.t.balance > 0.009);
    const owner = ED.role === 'owner';
    const chart = [];
    for (let i = 13; i >= 0; i--) { const d = addDays(d0, -i); chart.push({ label: String(ED.parse(d).getDate()), value: sum(paymentsIn(d, d), (p) => p.amount) }); }
    const lb = D().meta.lastBackup; const days = lb ? (Date.now() - new Date(lb)) / 86400000 : 99;
    const listB = (arr, empty, act) => arr.length ? arr.map((b) => `<div class="row" style="padding:7px 0;border-bottom:1px solid var(--border)"><span class="grow"><b>${esc(b.guestName)}</b> <span class="muted">· Room ${esc(roomLabel(b.roomId))} · ${esc(b.no)}</span></span>${act ? `<button class="btn sm primary" data-act="${act}" data-id="${b.id}">${act === 'in' ? 'Check in' : 'Check out'}</button>` : ''}<button class="btn sm" data-open="${b.id}">Open</button></div>`).join('') : `<div class="muted">${empty}</div>`;
    c.innerHTML = `${owner && days > 7 ? `<div class="card mb" style="border-color:var(--warn);background:var(--warn-soft)"><div class="row"><span class="grow">⚠ ${lb ? 'Your last backup was ' + Math.floor(days) + ' days ago.' : "You haven't backed up yet."} Keep a copy of your data safe.</span><a class="btn sm" href="#/data">Back up now</a></div></div>` : ''}
      ${!D().rooms.length ? `<div class="card mb"><div class="row"><span class="grow">👋 Start by adding your rooms.</span><a class="btn primary sm" href="#/rooms">Add rooms</a></div></div>` : ''}
      <div class="grid g4 mb">
        <div class="card stat"><span class="k">Occupancy now</span><span class="v">${occ}%</span><span class="s">${inHouse.length} of ${rooms.length} rooms occupied</span>${ED.hbar(inHouse.length, rooms.length)}</div>
        <div class="card stat"><span class="k">Arrivals today</span><span class="v">${arrivals.length}</span><span class="s">Departures today: ${departures.length}</span></div>
        <div class="card stat"><span class="k">Available tonight</span><span class="v">${freeRooms(d0, addDays(d0, 1)).length}</span><span class="s">${D().rooms.filter((r) => r.status === 'dirty').length} room(s) need cleaning</span></div>
        ${owner ? `<div class="card stat"><span class="k">Collected today</span><span class="v">${money(todayPay)}</span><span class="s">This month: ${money(monthPay)}</span></div>` : `<div class="card stat"><span class="k">In house</span><span class="v">${inHouse.length}</span><span class="s">guests checked in</span></div>`}
      </div>
      ${overdue.length || noShows.length ? `<div class="card mb" style="border-color:var(--bad)"><h3>⏰ Needs attention</h3>${overdue.length ? `<p><b>Check-out overdue:</b></p>${listB(overdue, '', 'out')}` : ''}${noShows.length ? `<p><b>Did not arrive (check in or mark no-show):</b></p>${listB(noShows, '', 'in')}` : ''}</div>` : ''}
      <div class="grid g2 mb">
        <div class="card"><h3>🛬 Arrivals today<span class="sp"></span><button class="btn sm" id="nb">+ Booking</button></h3>${listB(arrivals, 'No arrivals today.', 'in')}</div>
        <div class="card"><h3>🛫 Departures today</h3>${listB(departures, 'No departures today.', 'out')}</div>
      </div>
      <div class="grid g2 mb">
        <div class="card"><h3>🛏 Room status<span class="sp"></span><a class="btn sm" href="#/housekeeping">Housekeeping</a></h3><div class="row">${D().rooms.map((r) => { const occd = inHouse.find((b) => b.roomId === r.id); return `<span class="badge ${occd ? 'b-pur' : HK[r.status].c}" title="${occd ? esc(occd.guestName) : HK[r.status].l}" style="font-size:13px;padding:5px 10px">${esc(r.number)} ${occd ? '👤' : HK[r.status].ic}</span>`; }).join('') || '<span class="muted">No rooms yet</span>'}</div><p class="muted" style="font-size:12px">👤 occupied · ✅ clean · 🧹 dirty · 🔎 inspected · ⛔ out of order</p></div>
        ${owner ? `<div class="card"><h3>💰 Money collected, last 14 days</h3>${ED.bars(chart)}<div class="row mt"><span class="grow muted">This month: collected ${money(monthPay)} · expenses ${money(monthExp)}</span><b>Net ${money(monthPay - monthExp)}</b></div></div>` : `<div class="card"><h3>🏨 In house</h3>${listB(inHouse, 'Nobody checked in.', 'out')}</div>`}
      </div>
      ${dues.length ? `<div class="card"><h3>💳 Pending balances</h3>${ED.table([{ label: 'Booking', get: (x) => esc(x.b.no) }, { label: 'Guest', get: (x) => esc(x.b.guestName) }, { label: 'Status', get: (x) => statusBadge(x.b) }, { label: 'Balance', num: 1, get: (x) => `<b style="color:var(--bad)">${money(x.t.balance)}</b>` }], dues, { onRow: 1 })}</div>` : ''}`;
    c.querySelector('#nb').onclick = () => bookingForm();
    c.querySelectorAll('[data-open]').forEach((el) => (el.onclick = () => bookingView(el.dataset.open)));
    c.querySelectorAll('[data-act]').forEach((el) => (el.onclick = () => { const b = ED.byId('bookings', el.dataset.id); el.dataset.act === 'in' ? checkIn(b) : checkOut(b); }));
    ED.bindRows(c, dues, (x) => bookingView(x.b.id));
  }

  let calStart = null, calDays = 14;
  function calendar(c) {
    if (!calStart) calStart = addDays(today(), -1);
    const days = []; for (let i = 0; i < calDays; i++) days.push(addDays(calStart, i));
    const end = addDays(calStart, calDays);
    const rooms = D().rooms.slice().sort((a, b) => String(a.number).localeCompare(String(b.number), undefined, { numeric: true }));
    const colW = `minmax(${calDays > 14 ? 34 : 56}px,1fr)`;
    const t0 = today();
    let html = `<div class="toolbar"><button class="btn" data-n="-7">◀ Week</button><button class="btn" id="tdy">Today</button><button class="btn" data-n="7">Week ▶</button><input type="date" id="jump" value="${calStart}" style="min-width:150px"><select id="span"><option value="14" ${calDays === 14 ? 'selected' : ''}>14 days</option><option value="30" ${calDays === 30 ? 'selected' : ''}>30 days</option><option value="7" ${calDays === 7 ? 'selected' : ''}>7 days</option></select><span class="grow"></span><span class="muted">Click an empty cell to book · click a bar to open</span></div>`;
    if (!rooms.length) { c.innerHTML = html + '<div class="card empty">Add rooms first.</div>'; bindCal(); return; }
    html += `<div class="tbl-wrap" style="padding:0"><div style="display:grid;grid-template-columns:90px repeat(${calDays},${colW});min-width:${90 + calDays * (calDays > 14 ? 34 : 56)}px">`;
    html += `<div style="position:sticky;left:0;background:var(--panel-2);padding:8px;font-weight:700;border-bottom:1px solid var(--border);z-index:2">Room</div>`;
    days.forEach((d) => { const dt = ED.parse(d); const we = dt.getDay() === 0 || dt.getDay() === 6; const free = freeRooms(d, addDays(d, 1)).length; html += `<div style="text-align:center;padding:6px 2px;border-bottom:1px solid var(--border);border-left:1px solid var(--border);background:${d === t0 ? 'var(--accent-soft)' : we ? 'var(--panel-2)' : 'var(--panel)'};font-size:11.5px"><b>${dt.getDate()}</b><br><span class="muted">${dt.toLocaleDateString(undefined, { weekday: 'short' })}</span><br><span class="muted" title="free rooms">${free} free</span></div>`; });
    rooms.forEach((r) => {
      const bs = D().bookings.filter((b) => b.roomId === r.id && b.status !== 'cancelled' && b.status !== 'no_show' && overlaps(b, calStart, end));
      html += `<div style="position:sticky;left:0;background:var(--panel);padding:8px;border-bottom:1px solid var(--border);z-index:2;font-weight:600">${esc(r.number)} <span class="badge ${HK[r.status].c}" style="font-size:9px;padding:1px 5px" title="${HK[r.status].l}">${HK[r.status].ic}</span><div class="muted" style="font-size:11px;font-weight:400">${esc(typeOf(r) ? typeOf(r).name : '')}</div></div>`;
      html += `<div style="grid-column:span ${calDays};position:relative;display:grid;grid-template-columns:repeat(${calDays},1fr);border-bottom:1px solid var(--border);min-height:46px">`;
      days.forEach((d) => (html += `<div class="calcell" data-room="${r.id}" data-day="${d}" style="border-left:1px solid var(--border);cursor:${r.status === 'ooo' ? 'not-allowed' : 'cell'};background:${r.status === 'ooo' ? 'repeating-linear-gradient(45deg,transparent,transparent 5px,var(--bad-soft) 5px,var(--bad-soft) 10px)' : d === t0 ? 'var(--accent-soft)' : ''}"></div>`));
      bs.forEach((b) => {
        const s = Math.max(0, diffDays(calStart, b.checkIn)), e = Math.min(calDays, diffDays(calStart, b.checkOut));
        if (e <= s) return;
        const col = { reserved: 'var(--info)', checked_in: 'var(--ok)', checked_out: '#94a3b8' }[b.status];
        const tt = totals(b);
        html += `<div class="calbar" data-b="${b.id}" title="${esc(b.guestName)} · ${fmtShort(b.checkIn)}→${fmtShort(b.checkOut)} · ${STATUS[b.status].l}${tt.balance > 0 ? ' · due ' + money(tt.balance) : ''}" style="position:absolute;top:6px;bottom:6px;left:calc(${(s / calDays) * 100}% + ${diffDays(calStart, b.checkIn) >= 0 ? '40%/' + calDays : '0px'});width:calc(${((e - s) / calDays) * 100}% - 4px);background:${col};color:#fff;border-radius:7px;padding:4px 8px;font-size:12px;font-weight:600;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;cursor:pointer;box-shadow:var(--shadow)">${tt.balance > 0.009 && b.status !== 'reserved' ? '● ' : ''}${esc(b.guestName)}</div>`;
      });
      html += `</div>`;
    });
    html += `</div></div><div class="row mt muted" style="font-size:12px"><span class="badge b-info">Reserved</span><span class="badge b-ok">Checked in</span><span class="badge">Checked out</span><span>● = balance due</span></div>`;
    c.innerHTML = html;
    bindCal();
    function bindCal() {
      c.querySelectorAll('[data-n]').forEach((b) => (b.onclick = () => { calStart = addDays(calStart, +b.dataset.n); ED.refresh(); }));
      c.querySelector('#tdy').onclick = () => { calStart = addDays(today(), -1); ED.refresh(); };
      c.querySelector('#jump').onchange = (e) => { if (e.target.value) { calStart = e.target.value; ED.refresh(); } };
      c.querySelector('#span').onchange = (e) => { calDays = +e.target.value; ED.refresh(); };
      c.querySelectorAll('.calbar').forEach((el) => (el.onclick = (e) => { e.stopPropagation(); bookingView(el.dataset.b); }));
      c.querySelectorAll('.calcell').forEach((el) => (el.onclick = () => {
        const r = ED.byId('rooms', el.dataset.room); if (r.status === 'ooo') return ED.toast('Room ' + r.number + ' is out of order', 'bad');
        if (conflicts(r.id, el.dataset.day, addDays(el.dataset.day, 1)).length) return ED.toast('Room ' + r.number + ' is taken that night', 'bad');
        bookingForm(null, { roomId: el.dataset.room, checkIn: el.dataset.day, checkOut: addDays(el.dataset.day, 1) });
      }));
    }
  }

  let bkFilter = { q: '', st: 'active', from: '', to: '' };
  function bookings(c) {
    const f = bkFilter;
    let rows = D().bookings.slice();
    if (f.st === 'active') rows = rows.filter((b) => ACTIVE.includes(b.status));
    else if (f.st !== 'all') rows = rows.filter((b) => b.status === f.st);
    if (f.from) rows = rows.filter((b) => b.checkOut >= f.from);
    if (f.to) rows = rows.filter((b) => b.checkIn <= f.to);
    if (f.q) { const q = f.q.toLowerCase(); rows = rows.filter((b) => [b.no, b.guestName, b.guestPhone, roomLabel(b.roomId), b.ref, b.source, b.invoiceNo].join(' ').toLowerCase().includes(q)); }
    rows.sort((a, b) => (f.st === 'checked_out' || f.st === 'all' ? b.checkIn.localeCompare(a.checkIn) : a.checkIn.localeCompare(b.checkIn)));
    const cols = [
      { label: 'No.', get: (b) => esc(b.no) },
      { label: 'Guest', get: (b) => `<b>${esc(b.guestName)}</b><div class="muted" style="font-size:12px">${esc(b.guestPhone || '')}</div>`, csv: (b) => b.guestName },
      { label: 'Room', get: (b) => esc(roomLabel(b.roomId)), csv: (b) => roomLabel(b.roomId) },
      { label: 'Check-in', get: (b) => fmtShort(b.checkIn), csv: (b) => b.checkIn },
      { label: 'Check-out', get: (b) => fmtShort(b.checkOut), csv: (b) => b.checkOut },
      { label: 'Nights', num: 1, get: (b) => totals(b).nights },
      { label: 'Source', key: 'source' },
      { label: 'Status', get: statusBadge, csv: (b) => STATUS[b.status].l },
      { label: 'Total', num: 1, get: (b) => money(totals(b).total), csv: (b) => totals(b).total },
      { label: 'Balance', num: 1, get: (b) => { const x = totals(b).balance; return x > 0.009 ? `<b style="color:var(--bad)">${money(x)}</b>` : `<span class="muted">${money(x)}</span>`; }, csv: (b) => totals(b).balance }
    ];
    c.innerHTML = `<div class="toolbar"><input id="q" placeholder="Search name, phone, room, no." value="${esc(f.q)}" class="grow"><select id="st">${[['active', 'Upcoming & in house'], ['reserved', 'Reserved'], ['checked_in', 'Checked in'], ['checked_out', 'Checked out'], ['cancelled', 'Cancelled'], ['no_show', 'No-show'], ['all', 'All']].map(([v, l]) => `<option value="${v}" ${f.st === v ? 'selected' : ''}>${l}</option>`).join('')}</select><input type="date" id="from" value="${f.from}" title="From"><input type="date" id="to" value="${f.to}" title="To"><button class="btn" id="csv">⬇ Excel</button><button class="btn primary" id="nb">+ New booking</button></div>
      <div id="tbl">${ED.table(cols, rows, { onRow: 1, empty: 'No bookings match. Press “+ New booking”.' })}</div>
      <p class="muted">${rows.length} booking(s)</p>`;
    ED.bindRows(c, rows, (b) => bookingView(b.id));
    const rer = () => { bkFilter.q = c.querySelector('#q').value; bkFilter.st = c.querySelector('#st').value; bkFilter.from = c.querySelector('#from').value; bkFilter.to = c.querySelector('#to').value; ED.refresh(); setTimeout(() => { const q = document.querySelector('#q'); if (q && document.activeElement !== q && bkFilter.q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }, 0); };
    let tm; c.querySelector('#q').addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(rer, 300); });
    ['st', 'from', 'to'].forEach((id) => (c.querySelector('#' + id).onchange = rer));
    c.querySelector('#nb').onclick = () => bookingForm();
    c.querySelector('#csv').onclick = () => ED.csv('bookings', cols, rows);
  }

  function guests(c, arg) {
    let q = arg || '';
    const draw = () => {
      let rows = D().guests.slice().sort((a, b) => a.name.localeCompare(b.name));
      if (q) { const ql = q.toLowerCase(); rows = rows.filter((g) => [g.name, g.phone, g.email, g.idNumber, g.company, g.city].join(' ').toLowerCase().includes(ql)); }
      const cols = [
        { label: 'Name', get: (g) => `<b>${esc(g.name)}</b> ${g.vip ? '<span class="badge b-pur">VIP</span>' : ''}${g.blacklist ? '<span class="badge b-bad">Blacklist</span>' : ''}`, csv: (g) => g.name },
        { label: 'Phone', key: 'phone' }, { label: 'Email', key: 'email' },
        { label: 'ID', get: (g) => esc((g.idType || '') + ' ' + (g.idNumber || '')), csv: (g) => (g.idType || '') + ' ' + (g.idNumber || '') },
        { label: 'Stays', num: 1, get: (g) => guestStats(g).visits },
        { label: 'Spent', num: 1, get: (g) => money(guestStats(g).spent), csv: (g) => guestStats(g).spent },
        { label: 'Last visit', get: (g) => { const l = guestStats(g).last; return l ? fmtShort(l) : ''; } }
      ];
      c.querySelector('#tbl').innerHTML = ED.table(cols, rows, { onRow: 1, empty: 'No guests yet. Guests are added automatically when you make a booking.' });
      ED.bindRows(c, rows, guestForm);
      c.querySelector('#csv').onclick = () => ED.csv('guests', cols, rows);
      c.querySelector('#cnt').textContent = rows.length + ' guest(s)';
    };
    c.innerHTML = `<div class="toolbar"><input id="q" class="grow" placeholder="Search guests" value="${esc(q)}"><button class="btn" id="csv">⬇ Excel</button><button class="btn primary" id="ng">+ Guest</button></div><div id="tbl"></div><p class="muted" id="cnt"></p>`;
    c.querySelector('#q').addEventListener('input', (e) => { q = e.target.value; draw(); });
    c.querySelector('#ng').onclick = () => guestForm(null);
    draw();
  }
  function guestForm(g) {
    const isNew = !g;
    const st = g ? guestStats(g) : null;
    const fields = [
      { k: 'name', label: 'Full name', req: 1, col: 'c4' }, { k: 'phone', label: 'Phone', type: 'tel', col: 'c2' },
      { k: 'email', label: 'Email', type: 'email' }, { k: 'dob', label: 'Date of birth', type: 'date' },
      { k: 'idType', label: 'ID type', type: 'select', options: ID_TYPES, col: 'c2' }, { k: 'idNumber', label: 'ID number', col: 'c2' }, { k: 'country', label: 'Nationality', col: 'c2', def: '' },
      { k: 'address', label: 'Address', col: 'c4' }, { k: 'city', label: 'City', col: 'c2' },
      { k: 'company', label: 'Company' }, { k: 'gstin', label: 'Company GSTIN / tax ID' },
      { k: 'vip', label: 'VIP', type: 'checkbox', cbLabel: 'VIP guest', col: 'c2' }, { k: 'blacklist', label: 'Blacklist', type: 'checkbox', cbLabel: 'Do not rent', col: 'c2' }, { type: 'html', col: 'c2', html: '' },
      { k: 'notes', label: 'Notes / preferences', type: 'textarea', col: 'c6' }
    ];
    const hist = st && st.bookings.length ? '<h3 class="mt">Stay history</h3>' + ED.table([{ label: 'No.', key: 'no' }, { label: 'Room', get: (b) => esc(roomLabel(b.roomId)) }, { label: 'Dates', get: (b) => fmtShort(b.checkIn) + ' → ' + fmtShort(b.checkOut) }, { label: 'Status', get: statusBadge }, { label: 'Total', num: 1, get: (b) => money(totals(b).total) }], st.bookings, {}) : '';
    const acts = [{ label: 'Cancel' }, { label: 'Save', cls: 'primary', onClick: (m) => { const v = ED.readForm(m.body.querySelector('.form-grid')); if (!v) return false; if (isNew) D().guests.push(Object.assign({ id: ED.uid(), createdAt: ED.nowStamp() }, v)); else Object.assign(g, v); ED.save(); ED.refresh(); } }];
    if (!isNew) acts.unshift({ label: 'New booking', left: true, onClick: () => setTimeout(() => bookingForm({ guestId: g.id, guestName: g.name, guestPhone: g.phone, id: undefined }), 0) });
    if (!isNew && ED.role === 'owner' && !st.bookings.length) acts.unshift({ label: 'Delete', cls: 'danger', left: true, onClick: async () => { if (await ED.confirm('Delete guest ' + g.name + '?')) { D().guests = D().guests.filter((x) => x.id !== g.id); ED.save(); ED.refresh(); } else return false; } });
    ED.modal({ title: isNew ? 'New guest' : g.name, wide: true, body: (st ? `<div class="row mb"><span class="badge b-acc">${st.visits} stay(s)</span><span class="badge">Spent ${money(st.spent)}</span></div>` : '') + ED.form(fields, g || {}) + hist, actions: acts });
  }
  // A "new booking" from the guest page passes a half booking; treat it as new with that guest.
  const _bf = bookingForm;
  bookingForm = function (b, preset) {
    if (b && !b.id) { const g = ED.byId('guests', b.guestId); _bf(null, preset); setTimeout(() => { const n = document.querySelector('#g_name'); if (n && g) { n.value = g.name + ' — ' + (g.phone || ''); n.dispatchEvent(new Event('change')); } }, 30); return; }
    return _bf(b, preset);
  };

  function rooms(c) {
    const rs = D().rooms.slice().sort((a, b) => String(a.number).localeCompare(String(b.number), undefined, { numeric: true }));
    const types = D().roomTypes;
    c.innerHTML = `<div class="grid g2"><div class="card"><h3>🏷 Room types<span class="sp"></span><button class="btn sm primary" id="nt">+ Type</button></h3>
      ${ED.table([{ label: 'Type', get: (t) => `<b>${esc(t.name)}</b>` }, { label: 'Base rate', num: 1, get: (t) => money(t.rate) }, { label: 'Max guests', num: 1, key: 'capacity' }, { label: 'Rooms', num: 1, get: (t) => D().rooms.filter((r) => r.typeId === t.id).length }], types, { onRow: 1, empty: 'Add a room type like “Deluxe” or “Standard”.' })}</div>
      <div class="card"><h3>⚡ Add many rooms at once</h3><div class="form-grid"><div class="c2"><label class="f">From no.</label><input id="bf" type="number" value="101"></div><div class="c2"><label class="f">To no.</label><input id="bt" type="number" value="110"></div><div class="c2"><label class="f">Type</label><select id="bty">${types.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></div></div><button class="btn mt" id="bulk" ${types.length ? '' : 'disabled'}>Create rooms</button></div></div>
      <div class="toolbar mt"><span class="grow"><b>${rs.length}</b> room(s)</span><button class="btn primary" id="nr" ${types.length ? '' : 'disabled'}>+ Room</button></div><div id="rt"></div>`;
    const tcards = c.querySelector('.card .tbl-wrap');
    ED.bindRows(c.querySelector('.card'), types, typeForm);
    c.querySelector('#rt').innerHTML = ED.table([{ label: 'Room', get: (r) => `<b>${esc(r.number)}</b>` }, { label: 'Type', get: (r) => esc(typeOf(r) ? typeOf(r).name : '') }, { label: 'Floor', key: 'floor' }, { label: 'Rate', num: 1, get: (r) => money(roomRate(r)) + (num(r.rate) ? '' : ' <span class="muted">(type)</span>') }, { label: 'Housekeeping', get: (r) => `<span class="badge ${HK[r.status].c}">${HK[r.status].l}</span>` }, { label: 'Features', key: 'features' }], rs, { onRow: 1, empty: 'No rooms yet.' });
    ED.bindRows(c.querySelector('#rt'), rs, roomForm);
    c.querySelector('#nt').onclick = () => typeForm(null);
    c.querySelector('#nr').onclick = () => roomForm(null);
    c.querySelector('#bulk').onclick = () => {
      const a = num(c.querySelector('#bf').value), z = num(c.querySelector('#bt').value), ty = c.querySelector('#bty').value;
      if (!a || z < a || z - a > 500) return ED.toast('Check the room numbers', 'bad');
      let n = 0; for (let i = a; i <= z; i++) { if (D().rooms.find((r) => String(r.number) === String(i))) continue; D().rooms.push({ id: ED.uid(), number: String(i), typeId: ty, floor: String(i).length > 2 ? String(i).slice(0, -2) : '', rate: '', status: 'clean', features: '' }); n++; }
      ED.save(); ED.toast(n + ' room(s) created'); ED.refresh();
    };
    void tcards;
  }
  function typeForm(t) {
    const isNew = !t;
    const acts = [{ label: 'Cancel' }, { label: 'Save', cls: 'primary', onClick: (m) => { const v = ED.readForm(m.body); if (!v) return false; if (isNew) D().roomTypes.push(Object.assign({ id: ED.uid() }, v)); else Object.assign(t, v); ED.save(); ED.refresh(); } }];
    if (!isNew && !D().rooms.some((r) => r.typeId === t.id)) acts.unshift({ label: 'Delete', cls: 'danger', left: true, onClick: () => { D().roomTypes = D().roomTypes.filter((x) => x.id !== t.id); ED.save(); ED.refresh(); } });
    ED.modal({ title: isNew ? 'New room type' : 'Room type', body: ED.form([{ k: 'name', label: 'Name', req: 1, ph: 'Deluxe AC' }, { k: 'rate', label: 'Base rate per night', type: 'number', req: 1, min: 0, step: '0.01' }, { k: 'capacity', label: 'Max guests', type: 'number', def: 2 }, { k: 'desc', label: 'Description', col: 'c6' }], t || {}), actions: acts });
  }
  function roomForm(r) {
    const isNew = !r;
    const acts = [{ label: 'Cancel' }, { label: 'Save', cls: 'primary', onClick: (m) => { const v = ED.readForm(m.body); if (!v) return false; if (D().rooms.find((x) => String(x.number) === String(v.number) && (!r || x.id !== r.id))) { ED.toast('Room ' + v.number + ' already exists', 'bad'); return false; } if (isNew) D().rooms.push(Object.assign({ id: ED.uid() }, v)); else Object.assign(r, v); ED.save(); ED.refresh(); } }];
    if (!isNew && ED.role === 'owner') acts.unshift({ label: 'Delete', cls: 'danger', left: true, onClick: async () => { if (D().bookings.some((b) => b.roomId === r.id)) { ED.toast('This room has bookings. Mark it out of order instead.', 'bad'); return false; } if (await ED.confirm('Delete room ' + r.number + '?')) { D().rooms = D().rooms.filter((x) => x.id !== r.id); ED.save(); ED.refresh(); } else return false; } });
    ED.modal({ title: isNew ? 'New room' : 'Room ' + r.number, body: ED.form([{ k: 'number', label: 'Room number / name', req: 1, col: 'c2' }, { k: 'typeId', label: 'Type', type: 'select', options: D().roomTypes.map((t) => ({ v: t.id, l: t.name })), col: 'c2' }, { k: 'floor', label: 'Floor', col: 'c2' }, { k: 'rate', label: 'Own rate (leave empty to use type rate)', type: 'number', min: 0, step: '0.01' }, { k: 'status', label: 'Housekeeping status', type: 'select', options: Object.keys(HK).map((k) => ({ v: k, l: HK[k].l })), def: 'clean' }, { k: 'features', label: 'Features (AC, balcony, sea view…)', col: 'c6' }], r || {}), actions: acts });
  }

  function housekeeping(c) {
    const inHouse = D().bookings.filter((b) => b.status === 'checked_in');
    const t0 = today();
    const rs = D().rooms.slice().sort((a, b) => String(a.number).localeCompare(String(b.number), undefined, { numeric: true }));
    c.innerHTML = `<p class="muted">Tap a status to change it. Rooms turn <b>dirty</b> automatically at check-out.</p><div class="row mb">${Object.keys(HK).map((k) => `<span class="badge ${HK[k].c}">${HK[k].ic} ${HK[k].l}: ${rs.filter((r) => r.status === k).length}</span>`).join('')}<span class="grow"></span><button class="btn sm" id="allc">Mark all dirty as clean</button><button class="btn sm" id="pr">🖨 Print list</button></div>
      <div class="grid g4">${rs.map((r) => { const b = inHouse.find((x) => x.roomId === r.id); const arr = D().bookings.find((x) => x.roomId === r.id && x.status === 'reserved' && x.checkIn === t0); return `<div class="card" style="padding:12px"><div class="row"><b style="font-size:18px">${esc(r.number)}</b><span class="muted">${esc(typeOf(r) ? typeOf(r).name : '')}</span><span class="grow"></span>${b ? '<span class="badge b-pur">Occupied</span>' : ''}${arr ? '<span class="badge b-info">Arrival today</span>' : ''}</div><div class="muted" style="font-size:12px;min-height:16px">${b ? esc(b.guestName) + ' · out ' + fmtShort(b.checkOut) : ''}</div><div class="row mt">${Object.keys(HK).map((k) => `<button class="btn sm ${r.status === k ? 'primary' : ''}" data-r="${r.id}" data-s="${k}" title="${HK[k].l}">${HK[k].ic}</button>`).join('')}</div></div>`; }).join('') || '<div class="card empty">No rooms yet.</div>'}</div>`;
    c.querySelectorAll('[data-r]').forEach((el) => (el.onclick = () => { const r = ED.byId('rooms', el.dataset.r); r.status = el.dataset.s; ED.save(); ED.refresh(); }));
    c.querySelector('#allc').onclick = () => { rs.forEach((r) => { if (r.status === 'dirty') r.status = 'clean'; }); ED.save(); ED.refresh(); };
    c.querySelector('#pr').onclick = () => ED.print(`<div class="doc"><h1>Housekeeping — ${fmtDate(t0)}</h1><table><thead><tr><th>Room</th><th>Status</th><th>Guest</th><th>Note</th><th>Done</th></tr></thead><tbody>${rs.map((r) => { const b = inHouse.find((x) => x.roomId === r.id); return `<tr><td>${esc(r.number)}</td><td>${HK[r.status].l}</td><td>${b ? esc(b.guestName) : ''}</td><td>${b && b.checkOut === t0 ? 'Departure' : ''}</td><td>☐</td></tr>`; }).join('')}</tbody></table>${ED.docFooter()}</div>`);
  }

  function expenses(c) {
    const s = S();
    let from = ED.monthStart(today()), to = today(), cat = '';
    const draw = () => {
      let rows = D().expenses.filter((e) => ED.inRange(e.date, from, to) && (!cat || e.category === cat)).sort((a, b) => b.date.localeCompare(a.date));
      const cols = [{ label: 'Date', get: (e) => fmtShort(e.date), csv: (e) => e.date }, { label: 'Category', get: (e) => `<span class="badge">${esc(e.category)}</span>`, csv: (e) => e.category }, { label: 'Paid to', key: 'paidTo' }, { label: 'Method', key: 'method' }, { label: 'Note', key: 'note' }, { label: 'Amount', num: 1, get: (e) => money(e.amount), csv: (e) => e.amount }];
      const byCat = {}; rows.forEach((e) => (byCat[e.category] = (byCat[e.category] || 0) + num(e.amount)));
      const total = sum(rows, (e) => e.amount); const max = Math.max(0, ...Object.values(byCat));
      c.querySelector('#out').innerHTML = `<div class="grid g2 mb"><div class="card stat"><span class="k">Total expenses</span><span class="v">${money(total)}</span><span class="s">${rows.length} entries</span></div><div class="card">${Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="row" style="margin:3px 0"><span style="width:120px">${esc(k)}</span><span class="grow">${ED.hbar(v, max)}</span><b>${money(v)}</b></div>`).join('') || '<span class="muted">No expenses in this period</span>'}</div></div>` + ED.table(cols, rows, { onRow: 1, foot: ['', '', '', '', 'Total', money(total)], empty: 'No expenses in this period.' });
      ED.bindRows(c.querySelector('#out'), rows, expenseForm);
      c.querySelector('#csv').onclick = () => ED.csv('expenses', cols, rows);
    };
    c.innerHTML = `<div class="toolbar"><input type="date" id="f" value="${from}"><input type="date" id="t" value="${to}"><select id="cat"><option value="">All categories</option>${(s.expenseCategories || []).map((x) => `<option>${esc(x)}</option>`).join('')}</select><span class="grow"></span><button class="btn" id="csv">⬇ Excel</button><button class="btn primary" id="ne">+ Expense</button></div><div id="out"></div>`;
    c.querySelector('#f').onchange = (e) => { from = e.target.value; draw(); };
    c.querySelector('#t').onchange = (e) => { to = e.target.value; draw(); };
    c.querySelector('#cat').onchange = (e) => { cat = e.target.value; draw(); };
    c.querySelector('#ne').onclick = () => expenseForm(null);
    draw();
  }
  function expenseForm(e, preset) {
    const isNew = !e;
    const acts = [{ label: 'Cancel' }, { label: 'Save', cls: 'primary', onClick: (m) => { const v = ED.readForm(m.body); if (!v) return false; if (num(v.amount) <= 0) { ED.toast('Enter an amount', 'bad'); return false; } if (isNew) D().expenses.push(Object.assign({ id: ED.uid() }, v)); else Object.assign(e, v); ED.save(); ED.toast('Expense saved'); ED.refresh(); } }];
    if (!isNew) acts.unshift({ label: 'Delete', cls: 'danger', left: true, onClick: async () => { if (await ED.confirm('Delete this expense?')) { D().expenses = D().expenses.filter((x) => x.id !== e.id); ED.save(); ED.refresh(); } else return false; } });
    ED.modal({ title: isNew ? 'New expense' : 'Expense', body: ED.form([{ k: 'date', label: 'Date', type: 'date', req: 1, def: today(), col: 'c2' }, { k: 'category', label: 'Category', type: 'select', options: S().expenseCategories, col: 'c2' }, { k: 'amount', label: 'Amount', type: 'number', req: 1, min: 0, step: '0.01', col: 'c2' }, { k: 'paidTo', label: 'Paid to (vendor / person)' }, { k: 'method', label: 'Paid by', type: 'select', options: METHODS }, { k: 'note', label: 'Note / bill no.', col: 'c6' }], e || preset || {}), actions: acts });
  }

  function staff(c) {
    const rows = D().staff.slice().sort((a, b) => (b.active !== false) - (a.active !== false) || a.name.localeCompare(b.name));
    const t0 = today();
    const att = D().attendance || (D().attendance = {});
    const todayAtt = att[t0] || {};
    const cols = [{ label: 'Name', get: (s) => `<b>${esc(s.name)}</b> ${s.active === false ? '<span class="badge">Left</span>' : ''}`, csv: (s) => s.name }, { label: 'Role', key: 'role' }, { label: 'Phone', key: 'phone' }, { label: 'Shift', key: 'shift' }, { label: 'Joined', get: (s) => s.joinDate ? fmtShort(s.joinDate) : '', csv: (s) => s.joinDate }, { label: 'Salary', num: 1, get: (s) => money(s.salary), csv: (s) => s.salary },
      { label: 'Today', get: (s) => s.active === false ? '' : ['P', 'A', 'L'].map((k) => `<button class="btn sm ${todayAtt[s.id] === k ? 'primary' : ''}" data-att="${s.id}" data-k="${k}" title="${{ P: 'Present', A: 'Absent', L: 'Leave' }[k]}">${k}</button>`).join(' '), csv: (s) => todayAtt[s.id] || '' }];
    const ms = ED.monthStart(t0);
    const monthDays = Object.keys(att).filter((d) => d >= ms && d <= t0);
    c.innerHTML = `<div class="toolbar"><span class="grow"><b>${rows.filter((s) => s.active !== false).length}</b> active staff · monthly salary ${money(sum(rows.filter((s) => s.active !== false), (s) => s.salary))}</span><button class="btn" id="csv">⬇ Excel</button><button class="btn primary" id="ns">+ Staff</button></div><div id="tbl">${ED.table(cols, rows, { onRow: 1, empty: 'Add your team: managers, front desk, housekeeping, cooks.' })}</div>
      <div class="card mt"><h3>📅 Attendance this month</h3>${rows.filter((s) => s.active !== false).map((s) => { const p = monthDays.filter((d) => att[d][s.id] === 'P').length, a = monthDays.filter((d) => att[d][s.id] === 'A').length, l = monthDays.filter((d) => att[d][s.id] === 'L').length; return `<div class="row" style="padding:4px 0"><span style="width:160px">${esc(s.name)}</span><span class="badge b-ok">Present ${p}</span><span class="badge b-bad">Absent ${a}</span><span class="badge b-warn">Leave ${l}</span></div>`; }).join('') || '<span class="muted">No staff yet.</span>'}</div>`;
    ED.bindRows(c.querySelector('#tbl'), rows, staffForm);
    c.querySelectorAll('[data-att]').forEach((b) => (b.onclick = () => { (att[t0] = att[t0] || {})[b.dataset.att] = b.dataset.k; ED.save(); ED.refresh(); }));
    c.querySelector('#ns').onclick = () => staffForm(null);
    c.querySelector('#csv').onclick = () => ED.csv('staff', cols, rows);
  }
  function staffForm(s) {
    const isNew = !s;
    const acts = [{ label: 'Cancel' }, { label: 'Save', cls: 'primary', onClick: (m) => { const v = ED.readForm(m.body); if (!v) return false; v.active = !v.left; delete v.left; if (isNew) D().staff.push(Object.assign({ id: ED.uid() }, v)); else Object.assign(s, v); ED.save(); ED.refresh(); } }];
    if (!isNew) {
      acts.unshift({ label: 'Pay salary', left: true, onClick: () => { setTimeout(() => expenseForm(null, { date: today(), category: 'Salaries', amount: s.salary, paidTo: s.name, method: 'Cash', note: 'Salary ' + ED.parse(today()).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) }), 0); } });
      acts.unshift({ label: 'Delete', cls: 'danger', left: true, onClick: async () => { if (await ED.confirm('Delete ' + s.name + '? (Tip: tick “Has left” to keep history.)')) { D().staff = D().staff.filter((x) => x.id !== s.id); ED.save(); ED.refresh(); } else return false; } });
    }
    const v = s ? Object.assign({}, s, { left: s.active === false }) : {};
    ED.modal({ title: isNew ? 'New staff member' : s.name, body: ED.form([{ k: 'name', label: 'Name', req: 1, col: 'c4' }, { k: 'role', label: 'Role', type: 'select', options: ['Manager', 'Front desk', 'Housekeeping', 'Cook', 'Waiter', 'Security', 'Driver', 'Maintenance', 'Accountant', 'Other'], col: 'c2' }, { k: 'phone', label: 'Phone', type: 'tel', col: 'c2' }, { k: 'shift', label: 'Shift', type: 'select', options: ['Morning', 'Evening', 'Night', 'General', 'Rotating'], col: 'c2' }, { k: 'salary', label: 'Monthly salary', type: 'number', min: 0, col: 'c2' }, { k: 'joinDate', label: 'Joining date', type: 'date', col: 'c2' }, { k: 'idNumber', label: 'ID number', col: 'c2' }, { k: 'left', label: 'Status', type: 'checkbox', cbLabel: 'Has left', col: 'c2' }, { k: 'address', label: 'Address', col: 'c6' }, { k: 'notes', label: 'Notes', type: 'textarea', col: 'c6' }], v), actions: acts });
  }

  function reports(c) {
    let from = ED.monthStart(today()), to = today();
    const draw = () => {
      const days = Math.max(1, diffDays(from, to) + 1);
      const rooms = D().rooms.filter((r) => r.status !== 'ooo').length;
      const stays = D().bookings.filter((b) => !['cancelled', 'no_show'].includes(b.status) && overlaps(b, from, addDays(to, 1)));
      let soldNights = 0, roomRev = 0;
      stays.forEach((b) => { const n = Math.max(1, diffDays(b.checkIn, b.checkOut)); const s = b.checkIn > from ? b.checkIn : from, e = b.checkOut < addDays(to, 1) ? b.checkOut : addDays(to, 1); const inN = Math.max(0, diffDays(s, e)); soldNights += inN; const t = totals(b); roomRev += (t.room - Math.min(t.discount, t.room)) * (inN / n); });
      const out = D().bookings.filter((b) => b.status === 'checked_out' && ED.inRange((b.checkedOutAt || b.checkOut).slice(0, 10), from, to));
      const billed = sum(out, (b) => totals(b).total), taxes = sum(out, (b) => totals(b).tax), extras = sum(out, (b) => totals(b).extras);
      const pays = paymentsIn(from, to); const collected = sum(pays, (p) => p.amount);
      const byMethod = {}; pays.forEach((p) => (byMethod[p.method] = (byMethod[p.method] || 0) + num(p.amount)));
      const exps = D().expenses.filter((e) => ED.inRange(e.date, from, to)); const expTotal = sum(exps, (e) => e.amount);
      const byCat = {}; exps.forEach((e) => (byCat[e.category] = (byCat[e.category] || 0) + num(e.amount)));
      const created = D().bookings.filter((b) => ED.inRange((b.createdAt || '').slice(0, 10), from, to));
      const bySrc = {}; stays.forEach((b) => (bySrc[b.source] = (bySrc[b.source] || 0) + 1));
      const occ = rooms ? (soldNights / (rooms * days)) * 100 : 0;
      const dues = D().bookings.filter((b) => ['checked_in', 'checked_out'].includes(b.status)).reduce((a, b) => a + Math.max(0, totals(b).balance), 0);
      const list = (o) => { const max = Math.max(0, ...Object.values(o)); return Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="row" style="margin:4px 0"><span style="width:130px">${esc(k)}</span><span class="grow">${ED.hbar(v, max)}</span><b>${typeof v === 'number' && v % 1 === 0 && v < 10000 && o === bySrc ? v : money(v)}</b></div>`).join('') || '<span class="muted">No data</span>'; };
      c.querySelector('#out').innerHTML = `<div class="grid g4 mb">
        <div class="card stat"><span class="k">Money collected</span><span class="v">${money(collected)}</span><span class="s">${pays.length} payments</span></div>
        <div class="card stat"><span class="k">Expenses</span><span class="v">${money(expTotal)}</span><span class="s">${exps.length} entries</span></div>
        <div class="card stat"><span class="k">Profit (cash)</span><span class="v" style="color:${collected - expTotal >= 0 ? 'var(--ok)' : 'var(--bad)'}">${money(collected - expTotal)}</span><span class="s">collected − expenses</span></div>
        <div class="card stat"><span class="k">Unpaid balances (all time)</span><span class="v">${money(dues)}</span><span class="s">from checked-in / out guests</span></div>
        <div class="card stat"><span class="k">Occupancy</span><span class="v">${occ.toFixed(1)}%</span><span class="s">${soldNights} of ${rooms * days} room-nights</span></div>
        <div class="card stat"><span class="k">ADR (avg room rate)</span><span class="v">${money(soldNights ? roomRev / soldNights : 0)}</span><span class="s">room revenue ÷ nights sold</span></div>
        <div class="card stat"><span class="k">RevPAR</span><span class="v">${money(rooms ? roomRev / (rooms * days) : 0)}</span><span class="s">room revenue ÷ available nights</span></div>
        <div class="card stat"><span class="k">Invoiced (checked out)</span><span class="v">${money(billed)}</span><span class="s">tax ${money(taxes)} · extras ${money(extras)}</span></div></div>
        <div class="grid g3"><div class="card"><h3>💳 Payments by method</h3>${list(byMethod)}</div><div class="card"><h3>🧾 Expenses by category</h3>${list(byCat)}</div><div class="card"><h3>📣 Stays by source</h3>${list(bySrc)}<p class="muted">${created.length} new booking(s) made in this period</p></div></div>
        <div class="card mt"><h3>🧾 Invoices in this period<span class="sp"></span><button class="btn sm" id="icsv">⬇ Excel (tax report)</button></h3>${ED.table(invCols, out, { onRow: 1, empty: 'No check-outs in this period.', foot: ['', '', '', 'Total', money(sum(out, (b) => totals(b).sub - (S().taxInclusive ? totals(b).tax : 0))), money(taxes), money(billed)] })}</div>`;
      ED.bindRows(c.querySelector('#out .card.mt'), out, (b) => bookingView(b.id));
      c.querySelector('#icsv').onclick = () => ED.csv('invoices', invCols, out);
    };
    const invCols = [{ label: 'Invoice', key: 'invoiceNo' }, { label: 'Date', get: (b) => fmtShort((b.checkedOutAt || b.checkOut).slice(0, 10)), csv: (b) => (b.checkedOutAt || b.checkOut).slice(0, 10) }, { label: 'Guest', key: 'guestName' }, { label: 'GSTIN', get: (b) => esc((guestOf(b) || {}).gstin || ''), csv: (b) => (guestOf(b) || {}).gstin || '' }, { label: 'Taxable', num: 1, get: (b) => { const t = totals(b); return money(S().taxInclusive ? t.sub - t.tax : t.sub); }, csv: (b) => { const t = totals(b); return round(S().taxInclusive ? t.sub - t.tax : t.sub); } }, { label: 'Tax', num: 1, get: (b) => money(totals(b).tax), csv: (b) => totals(b).tax }, { label: 'Total', num: 1, get: (b) => money(totals(b).total), csv: (b) => totals(b).total }];
    const preset = (k) => { const t0 = today(); if (k === 'today') return [t0, t0]; if (k === 'yest') return [addDays(t0, -1), addDays(t0, -1)]; if (k === 'week') return [addDays(t0, -6), t0]; if (k === 'month') return [ED.monthStart(t0), t0]; if (k === 'lmonth') { const e = addDays(ED.monthStart(t0), -1); return [ED.monthStart(e), e]; } if (k === 'year') return [t0.slice(0, 4) + '-01-01', t0]; };
    c.innerHTML = `<div class="toolbar">${[['today', 'Today'], ['yest', 'Yesterday'], ['week', '7 days'], ['month', 'This month'], ['lmonth', 'Last month'], ['year', 'This year']].map(([k, l]) => `<button class="btn sm" data-p="${k}">${l}</button>`).join('')}<input type="date" id="f" value="${from}"><input type="date" id="t" value="${to}"><span class="grow"></span><button class="btn" id="day">🖨 Day-end report</button></div><div id="out"></div>`;
    c.querySelectorAll('[data-p]').forEach((b) => (b.onclick = () => { [from, to] = preset(b.dataset.p); c.querySelector('#f').value = from; c.querySelector('#t').value = to; draw(); }));
    c.querySelector('#f').onchange = (e) => { from = e.target.value; draw(); };
    c.querySelector('#t').onchange = (e) => { to = e.target.value; draw(); };
    c.querySelector('#day').onclick = () => dayEnd(to);
    draw();
  }
  function dayEnd(day) {
    const pays = paymentsIn(day, day), exps = D().expenses.filter((e) => e.date === day);
    const byM = {}; pays.forEach((p) => (byM[p.method] = (byM[p.method] || 0) + num(p.amount)));
    const arr = D().bookings.filter((b) => b.checkIn === day && b.status !== 'cancelled'), dep = D().bookings.filter((b) => b.checkOut === day && ['checked_in', 'checked_out'].includes(b.status));
    const inH = stayingOn(day).filter((b) => b.status !== 'reserved');
    const cash = byM.Cash || 0, cashExp = sum(exps.filter((e) => e.method === 'Cash'), (e) => e.amount);
    ED.print(`<div class="doc">${hotelHead('DAY-END REPORT', `<div>${fmtDate(day)}</div><div>Printed ${new Date().toLocaleString()}</div>`)}
      <table><tr><th>Rooms occupied</th><td class="r">${inH.length} / ${D().rooms.length}</td><th>Arrivals</th><td class="r">${arr.length}</td><th>Departures</th><td class="r">${dep.length}</td></tr></table>
      <table><thead><tr><th>Collections by method</th><th class="r">Amount</th></tr></thead><tbody>${Object.entries(byM).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="r">${money(v)}</td></tr>`).join('') || '<tr><td colspan="2">None</td></tr>'}<tr class="tot"><td>Total collected</td><td class="r">${money(sum(pays, (p) => p.amount))}</td></tr></tbody></table>
      <table><thead><tr><th>Expenses</th><th>Method</th><th class="r">Amount</th></tr></thead><tbody>${exps.map((e) => `<tr><td>${esc(e.category)} ${esc(e.paidTo || '')}</td><td>${esc(e.method || '')}</td><td class="r">${money(e.amount)}</td></tr>`).join('') || '<tr><td colspan="3">None</td></tr>'}<tr class="tot"><td colspan="2">Total expenses</td><td class="r">${money(sum(exps, (e) => e.amount))}</td></tr></tbody></table>
      <table><tr class="tot"><td>Cash in drawer change (cash in − cash expenses)</td><td class="r">${money(cash - cashExp)}</td></tr></table>
      <table><thead><tr><th>In house</th><th>Room</th><th>Out</th><th class="r">Balance</th></tr></thead><tbody>${inH.map((b) => `<tr><td>${esc(b.guestName)}</td><td>${esc(roomLabel(b.roomId))}</td><td>${fmtShort(b.checkOut)}</td><td class="r">${money(totals(b).balance)}</td></tr>`).join('') || '<tr><td colspan="4">None</td></tr>'}</tbody></table>
      <div style="display:flex;justify-content:space-between;margin-top:40px"><span>Prepared by</span><span>Checked by</span></div>${ED.docFooter()}</div>`);
  }

  function settings(c) {
    const s = S();
    const f = [
      { type: 'html', col: 'c6', html: '<h3 style="margin:0">🏨 Business details</h3>' },
      { k: 'name', label: 'Hotel name', req: 1, col: 'c4' }, { k: 'phone', label: 'Phone', col: 'c2' },
      { k: 'address', label: 'Address', col: 'c4' }, { k: 'email', label: 'Email', col: 'c2' },
      { k: 'taxId', label: 'GSTIN / tax ID', col: 'c2' }, { k: 'currency', label: 'Currency symbol', col: 'c2' }, { type: 'html', col: 'c2', html: '' },
      { k: 'checkInTime', label: 'Standard check-in time', type: 'time', col: 'c2' }, { k: 'checkOutTime', label: 'Standard check-out time', type: 'time', col: 'c2' }, { type: 'html', col: 'c2', html: '' },
      { type: 'html', col: 'c6', html: '<hr class="sep"><h3 style="margin:0">🧾 Tax & invoices</h3>' },
      { k: 'taxMode', label: 'Tax rule', type: 'select', options: [{ v: 'none', l: 'No tax' }, { v: 'flat', l: 'One rate for all rooms' }, { v: 'slab', l: 'Two rates by room price (e.g. GST slabs)' }], col: 'c2' },
      { k: 'taxRate', label: 'Tax % (one rate)', type: 'number', step: '0.01', col: 'c2' }, { k: 'taxInclusive', label: 'Prices', type: 'checkbox', cbLabel: 'Room rates already include tax', col: 'c2' },
      { k: 'slabLimit', label: 'Slab: room price limit per night', type: 'number', col: 'c2' }, { k: 'slabLow', label: 'Tax % at or below limit', type: 'number', step: '0.01', col: 'c2' }, { k: 'slabHigh', label: 'Tax % above limit', type: 'number', step: '0.01', col: 'c2' },
      { k: 'taxSplit', label: 'Invoice', type: 'checkbox', cbLabel: 'Show tax as CGST + SGST halves', col: 'c2' }, { k: 'invoicePrefix', label: 'Invoice no. prefix', col: 'c2' }, { k: 'nextInvoice', label: 'Next invoice no.', type: 'number', col: 'c2' },
      { k: 'bookingPrefix', label: 'Booking no. prefix', col: 'c2' }, { k: 'nextBooking', label: 'Next booking no.', type: 'number', col: 'c2' }, { type: 'html', col: 'c2', html: '' },
      { k: 'invoiceNote', label: 'Note printed on every invoice (bank details, thank-you…)', type: 'textarea', col: 'c6' },
      { k: 'houseRules', label: 'House rules printed on the registration card', type: 'textarea', col: 'c6' }
    ];
    c.innerHTML = `<div class="card">${ED.form(f, s)}<p class="muted" style="font-size:12px">Check your local tax rules and set the rates that apply to you. The app does the maths; it does not decide your tax.</p><button class="btn primary mt" id="sv">Save settings</button></div>
      <div class="grid g2 mt"><div class="card"><h3>➕ Quick extra charges</h3><p class="muted">One-tap buttons on every booking.</p><div id="xc"></div><div class="row mt"><input id="xn" placeholder="Item" style="max-width:180px"><input id="xp" type="number" placeholder="Price" style="max-width:110px"><button class="btn" id="xa">Add</button></div></div>
      <div class="card"><h3>🧾 Expense categories</h3><div id="ec"></div><div class="row mt"><input id="en" placeholder="New category" style="max-width:220px"><button class="btn" id="ea">Add</button></div></div></div>`;
    const drawLists = () => {
      c.querySelector('#xc').innerHTML = (s.extrasCatalog || []).map((x, i) => `<span class="badge" style="margin:2px;font-size:13px">${esc(x.name)} ${money(x.price)} <a href="#" data-dx="${i}" style="color:var(--bad);text-decoration:none">✕</a></span>`).join('') || '<span class="muted">None</span>';
      c.querySelector('#ec').innerHTML = (s.expenseCategories || []).map((x, i) => `<span class="badge" style="margin:2px;font-size:13px">${esc(x)} <a href="#" data-de="${i}" style="color:var(--bad);text-decoration:none">✕</a></span>`).join('');
      c.querySelectorAll('[data-dx]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); s.extrasCatalog.splice(+a.dataset.dx, 1); ED.save(); drawLists(); }));
      c.querySelectorAll('[data-de]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); s.expenseCategories.splice(+a.dataset.de, 1); ED.save(); drawLists(); }));
    };
    drawLists();
    c.querySelector('#xa').onclick = () => { const n = c.querySelector('#xn').value.trim(), p = num(c.querySelector('#xp').value); if (!n) return; (s.extrasCatalog = s.extrasCatalog || []).push({ name: n, price: p }); ED.save(); drawLists(); c.querySelector('#xn').value = ''; c.querySelector('#xp').value = ''; };
    c.querySelector('#ea').onclick = () => { const n = c.querySelector('#en').value.trim(); if (!n || s.expenseCategories.includes(n)) return; s.expenseCategories.push(n); ED.save(); drawLists(); c.querySelector('#en').value = ''; };
    c.querySelector('#sv').onclick = () => { const v = ED.readForm(c.querySelector('.card .form-grid')); if (!v) return; Object.assign(s, v); ED.save(); ED.toast('Settings saved'); document.body.innerHTML = ''; ED.render(); };
  }

  /* ---------------- sample data ---------------- */
  function sample() {
    const d = D();
    if (!num(d.settings.taxRate) && d.settings.taxMode === 'flat') d.settings.taxRate = 5;
    const mk = (name, rate, cap) => { const t = { id: ED.uid(), name, rate, capacity: cap }; d.roomTypes.push(t); return t; };
    const std = mk('Standard', 1500, 2), dlx = mk('Deluxe AC', 2500, 3), ste = mk('Family Suite', 4200, 5);
    const nums = [['101', std], ['102', std], ['103', std], ['104', dlx], ['201', dlx], ['202', dlx], ['203', dlx], ['301', ste]];
    const rs = nums.map(([n, t]) => { const r = { id: ED.uid(), number: n, typeId: t.id, floor: n[0], rate: '', status: 'clean', features: t === ste ? 'AC, balcony, 2 beds' : t === dlx ? 'AC, TV' : 'Fan, TV' }; d.rooms.push(r); return r; });
    const names = [['Rahul Sharma', '9876500011'], ['Priya Verma', '9876500022'], ['Amit Patel', '9876500033'], ['Sneha Gupta', '9876500044'], ['John Miller', '+44 7700 900123'], ['Anjali Singh', '9876500066'], ['Vikram Rao', '9876500077'], ['Fatima Khan', '9876500088']];
    const gs = names.map(([n, p], i) => { const g = { id: ED.uid(), name: n, phone: p, email: n.split(' ')[0].toLowerCase() + '@example.com', idType: i === 4 ? 'Passport' : 'Aadhaar', idNumber: i === 4 ? 'X1234567' : 'XXXX-XXXX-' + (1000 + i * 111), address: '', city: ['Delhi', 'Patna', 'Ahmedabad', 'Pune', 'London', 'Lucknow', 'Bengaluru', 'Hyderabad'][i], country: i === 4 ? 'UK' : 'India', company: '', gstin: '', vip: i === 1, blacklist: false, notes: i === 1 ? 'Prefers ground floor' : '', createdAt: ED.nowStamp() }; d.guests.push(g); return g; });
    const t0 = today();
    const add = (g, r, inOff, nights, status, paidFrac, src) => {
      const b = { id: ED.uid(), no: nextNo('bk'), guestId: g.id, guestName: g.name, guestPhone: g.phone, roomId: r.id, checkIn: addDays(t0, inOff), checkOut: addDays(t0, inOff + nights), adults: 2, children: 0, rate: roomRate(r), source: src, discount: 0, extras: [], payments: [], notes: '', status, createdAt: new Date(Date.now() - 86400000 * 10).toISOString() };
      if (status !== 'reserved') b.extras.push({ id: ED.uid(), date: b.checkIn, desc: 'Breakfast', qty: 2, price: 150 });
      const t = totals(b);
      if (paidFrac) b.payments.push({ id: ED.uid(), date: status === 'reserved' ? addDays(t0, -2) : b.checkIn, amount: round(t.total * paidFrac), method: ['UPI', 'Cash', 'Card'][nights % 3], note: paidFrac < 1 ? 'Advance' : '' });
      if (status === 'checked_in') b.checkedInAt = b.checkIn + 'T12:00:00.000Z';
      if (status === 'checked_out') { b.checkedOutAt = b.checkOut + 'T11:00:00.000Z'; b.invoiceNo = nextNo('inv'); }
      d.bookings.push(b); return b;
    };
    add(gs[0], rs[0], -9, 2, 'checked_out', 1, 'Walk-in'); add(gs[1], rs[3], -8, 3, 'checked_out', 1, 'Booking.com'); add(gs[2], rs[7], -6, 2, 'checked_out', 1, 'Phone');
    add(gs[3], rs[4], -5, 4, 'checked_out', 1, 'MakeMyTrip'); add(gs[5], rs[1], -4, 1, 'checked_out', 1, 'Walk-in'); add(gs[6], rs[2], -3, 2, 'checked_out', 1, 'Website');
    add(gs[4], rs[3], -2, 4, 'checked_in', 0.5, 'Booking.com'); add(gs[7], rs[5], -1, 2, 'checked_in', 0.3, 'Walk-in'); add(gs[2], rs[0], -1, 1, 'checked_in', 1, 'Phone');
    add(gs[0], rs[6], 0, 2, 'reserved', 0.2, 'WhatsApp'); add(gs[1], rs[7], 0, 3, 'reserved', 0, 'Corporate'); add(gs[5], rs[4], 2, 2, 'reserved', 0.5, 'Goibibo'); add(gs[6], rs[1], 4, 3, 'reserved', 0, 'Agoda');
    rs[1].status = 'dirty'; rs[2].status = 'dirty';
    [['Electricity', 6400, -12, 'Bank transfer'], ['Groceries & kitchen', 2350, -7, 'Cash'], ['Laundry', 900, -5, 'UPI'], ['Repairs & maintenance', 1800, -3, 'Cash'], ['Groceries & kitchen', 1650, -1, 'Cash'], ['Internet & phone', 799, -2, 'UPI']].forEach(([c, a, off, m]) => d.expenses.push({ id: ED.uid(), date: addDays(t0, off), category: c, amount: a, paidTo: '', method: m, note: '' }));
    [['Suresh Kumar', 'Manager', 18000, 'General'], ['Meena Devi', 'Housekeeping', 9000, 'Morning'], ['Ravi', 'Front desk', 11000, 'Evening'], ['Ramesh', 'Cook', 12000, 'Morning']].forEach(([n, r, s, sh]) => d.staff.push({ id: ED.uid(), name: n, role: r, phone: '', salary: s, shift: sh, joinDate: addDays(t0, -200), active: true }));
    if (!d.settings.name) d.settings.name = 'Hotel Sunrise (sample)';
  }

  /* ---------------- boot ---------------- */
  ED.boot({
    id: 'hotel', name: 'EasyDesk Hotel', icon: '🏨',
    collections: ['roomTypes', 'rooms', 'guests', 'bookings', 'expenses', 'staff'],
    defaults: {
      name: '', address: '', phone: '', email: '', taxId: '', currency: '₹', checkInTime: '12:00', checkOutTime: '11:00',
      taxMode: 'flat', taxRate: 0, taxInclusive: false, slabLimit: 7500, slabLow: 5, slabHigh: 18, taxSplit: false,
      invoicePrefix: 'INV-', nextInvoice: 1, bookingPrefix: 'BK-', nextBooking: 1, invoiceNote: 'Thank you for staying with us!', houseRules: 'Valid photo ID is required for every adult guest. Check-out time must be followed; late check-out may be charged.',
      extrasCatalog: [{ name: 'Breakfast', price: 150 }, { name: 'Lunch', price: 250 }, { name: 'Dinner', price: 300 }, { name: 'Tea / coffee', price: 30 }, { name: 'Laundry', price: 100 }, { name: 'Extra bed', price: 500 }, { name: 'Late check-out', price: 500 }, { name: 'Airport pickup', price: 800 }],
      expenseCategories: ['Salaries', 'Electricity', 'Water', 'Groceries & kitchen', 'Laundry', 'Repairs & maintenance', 'Cleaning supplies', 'Internet & phone', 'Rent', 'OTA commission', 'Marketing', 'Taxes & fees', 'Other']
    },
    topAction: { label: '+ New booking', onClick: () => bookingForm() },
    modules: [
      { id: 'dashboard', label: 'Dashboard', icon: '📊', section: 'Front desk', render: dashboard },
      { id: 'calendar', label: 'Room calendar', icon: '🗓', section: 'Front desk', render: calendar },
      { id: 'bookings', label: 'Bookings', icon: '📒', section: 'Front desk', render: bookings },
      { id: 'guests', label: 'Guests', icon: '👥', section: 'Front desk', render: guests },
      { id: 'housekeeping', label: 'Housekeeping', icon: '🧹', section: 'Front desk', render: housekeeping },
      { id: 'rooms', label: 'Rooms & rates', icon: '🛏', section: 'Manage', render: rooms, ownerOnly: true },
      { id: 'expenses', label: 'Expenses', icon: '💸', section: 'Manage', render: expenses, ownerOnly: true },
      { id: 'staff', label: 'Staff', icon: '🧑‍💼', section: 'Manage', render: staff, ownerOnly: true },
      { id: 'reports', label: 'Reports', icon: '📈', section: 'Manage', render: reports, ownerOnly: true },
      { id: 'settings', label: 'Hotel settings', icon: '⚙', section: 'System', render: settings, ownerOnly: true }
    ],
    setupForm: {
      html: () => ED.form([{ k: 'name', label: 'Hotel / guest house name', req: 1, ph: 'Hotel Sunrise' }, { k: 'phone', label: 'Phone' }, { k: 'currency', label: 'Currency symbol', def: '₹', col: 'c2' }, { k: 'rooms', label: 'How many rooms? (optional)', type: 'number', min: 0, col: 'c2' }, { k: 'rate', label: 'Usual rate per night', type: 'number', min: 0, col: 'c2' }], {}),
      save: (el, demo) => {
        const v = {}; el.querySelectorAll('[name]').forEach((i) => (v[i.name] = i.value.trim()));
        if (!v.name && !demo) { ED.toast('Enter your hotel name', 'bad'); return false; }
        const s = S(); if (v.name) s.name = v.name; if (v.phone) s.phone = v.phone; if (v.currency) s.currency = v.currency;
        const n = Math.min(300, num(v.rooms));
        if (n && !demo) { const t = { id: ED.uid(), name: 'Standard', rate: num(v.rate) || 1000, capacity: 2 }; D().roomTypes.push(t); for (let i = 1; i <= n; i++) D().rooms.push({ id: ED.uid(), number: String(100 + i), typeId: t.id, floor: '1', rate: '', status: 'clean', features: '' }); }
      }
    },
    sample,
    search: (q) => {
      const out = [];
      D().bookings.forEach((b) => { if ([b.no, b.guestName, b.guestPhone, b.invoiceNo, b.ref, roomLabel(b.roomId)].join(' ').toLowerCase().includes(q)) out.push({ type: 'Booking', title: b.no + ' · ' + b.guestName, sub: 'Room ' + roomLabel(b.roomId) + ' · ' + fmtShort(b.checkIn) + ' → ' + fmtShort(b.checkOut) + ' · ' + STATUS[b.status].l, open: () => bookingView(b.id) }); });
      D().guests.forEach((g) => { if ([g.name, g.phone, g.email, g.idNumber].join(' ').toLowerCase().includes(q)) out.push({ type: 'Guest', title: g.name, sub: g.phone, open: () => guestForm(g) }); });
      D().rooms.forEach((r) => { if (String(r.number).toLowerCase() === q) out.push({ type: 'Room', title: 'Room ' + r.number, sub: HK[r.status].l, open: () => roomForm(r) }); });
      return out.slice(0, 40);
    },
    exports: [
      { label: 'Bookings', run: () => ED.csv('bookings', [{ label: 'No', key: 'no' }, { label: 'Guest', key: 'guestName' }, { label: 'Phone', key: 'guestPhone' }, { label: 'Room', csv: (b) => roomLabel(b.roomId) }, { label: 'Check-in', key: 'checkIn' }, { label: 'Check-out', key: 'checkOut' }, { label: 'Status', csv: (b) => STATUS[b.status].l }, { label: 'Source', key: 'source' }, { label: 'Total', csv: (b) => totals(b).total }, { label: 'Paid', csv: (b) => totals(b).paid }, { label: 'Balance', csv: (b) => totals(b).balance }, { label: 'Invoice', key: 'invoiceNo' }], D().bookings) },
      { label: 'Guests', run: () => ED.csv('guests', ['name', 'phone', 'email', 'idType', 'idNumber', 'address', 'city', 'country', 'company', 'gstin', 'notes'].map((k) => ({ label: k, key: k })), D().guests) },
      { label: 'Payments', run: () => ED.csv('payments', [{ label: 'Date', key: 'date' }, { label: 'Booking', csv: (p) => p.booking.no }, { label: 'Guest', csv: (p) => p.booking.guestName }, { label: 'Method', key: 'method' }, { label: 'Amount', key: 'amount' }, { label: 'Note', key: 'note' }], paymentsIn('', '')) },
      { label: 'Expenses', run: () => ED.csv('expenses', ['date', 'category', 'amount', 'paidTo', 'method', 'note'].map((k) => ({ label: k, key: k })), D().expenses) },
      { label: 'Staff', run: () => ED.csv('staff', ['name', 'role', 'phone', 'shift', 'salary', 'joinDate'].map((k) => ({ label: k, key: k })), D().staff) },
      { label: 'Rooms', run: () => ED.csv('rooms', [{ label: 'Room', key: 'number' }, { label: 'Type', csv: (r) => (typeOf(r) || {}).name }, { label: 'Rate', csv: roomRate }, { label: 'Status', csv: (r) => HK[r.status].l }], D().rooms) }
    ],
    help: [
      { q: '🚀 First steps', a: '<ol><li>Hotel settings: add your name, address and tax rule.</li><li>Rooms & rates: add room types, then rooms (use “Add many rooms at once”).</li><li>Press <b>+ New booking</b>. Returning guests are found by name or phone and their details fill in.</li></ol>' },
      { q: '🗓 Room calendar', a: 'See every room for the next 7, 14 or 30 days. Click an empty cell to book that room for that night. Double bookings are blocked automatically.' },
      { q: '🔑 Check-in and check-out', a: 'Open a booking and press Check in. At check-out the app bills the actual nights, asks about any balance, creates the invoice number and marks the room dirty for housekeeping.' },
      { q: '🧾 Bills, extras and payments', a: 'Add food, laundry and other extras with one tap. Take part payments in cash, UPI, card or bank. Print a tax invoice or a guest registration card.' },
      { q: '👥 Staff access', a: 'In Security & Look, set an owner PIN and a staff PIN. Staff can handle bookings, guests and housekeeping but not money reports, expenses or settings.' },
      { q: '💾 Is my data safe?', a: 'Everything stays on this device. Use Backup & Data to download a backup or turn on automatic backup into a folder you choose (a OneDrive/Google Drive folder keeps a cloud copy).' }
    ]
  });
})();
