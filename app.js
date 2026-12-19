// PassDesk client: issue passes online, check people in at the door even with no network.
const KEY = 'passdesk.v1';
let db = { passes: [], checkins: [], queue: [] };

function load() {
  try { const raw = localStorage.getItem(KEY); if (raw) db = Object.assign(db, JSON.parse(raw)); } catch (e) {}
  db.passes = db.passes || []; db.checkins = db.checkins || []; db.queue = db.queue || [];
}
function save() { localStorage.setItem(KEY, JSON.stringify(db)); }

const $ = s => document.querySelector(s);
const uuid = () => 'ci-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
const hhmm = iso => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function setNet() {
  const on = navigator.onLine;
  const el = $('#net');
  el.textContent = on ? 'Online' : 'Offline';
  el.className = 'chip ' + (on ? 'chip-on' : 'chip-off');
}
function setQueue() {
  const n = db.queue.length;
  $('#queuechip').textContent = 'Queue ' + n;
}

async function refresh() {
  try {
    const r = await fetch('/api/state', { cache: 'no-store' });
    if (!r.ok) throw new Error('state ' + r.status);
    const s = await r.json();
    db.passes = s.passes || [];
    const serverCheckins = (s.checkins || []).map(c => ({
      client_checkin_id: c.client_checkin_id, pass_code: c.pass_code, gate: c.gate,
      checked_at: c.checked_at, sync: 'synced'
    }));
    const queued = db.checkins.filter(c => c.sync !== 'synced');
    const seen = new Set(serverCheckins.map(c => c.client_checkin_id));
    db.checkins = serverCheckins.concat(queued.filter(c => !seen.has(c.client_checkin_id)));
    save(); render();
  } catch (e) { /* offline: keep the local copy */ }
}

async function flush() {
  if (!navigator.onLine || db.queue.length === 0) { setQueue(); return; }
  const remaining = [];
  for (const item of db.queue) {
    try {
      const r = await fetch('/api/checkins', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(item)
      });
      const body = await r.json().catch(() => ({}));
      if (r.ok || (r.status === 409 && body.status === 'duplicate')) {
        const rec = db.checkins.find(c => c.client_checkin_id === item.client_checkin_id);
        if (rec) { rec.sync = (r.status === 409) ? 'conflict' : 'synced'; if (r.status === 409) rec.conflict_with = body.existing; }
      } else if (r.status === 404) {
        const rec = db.checkins.find(c => c.client_checkin_id === item.client_checkin_id);
        if (rec) rec.sync = 'conflict';
      } else {
        remaining.push(item);
      }
    } catch (e) { remaining.push(item); }
  }
  db.queue = remaining;
  save(); render();
}

function render() {
  setNet(); setQueue();
  const body = $('#ledger-body');
  body.innerHTML = '';
  const rows = db.checkins.slice().sort((a, b) => (b.checked_at || '').localeCompare(a.checked_at || ''));
  $('#ledger-count').textContent = rows.length ? '(' + rows.length + ')' : '';
  for (const c of rows) {
    const tr = document.createElement('tr');
    const pass = db.passes.find(p => p.code === c.pass_code);
    tr.innerHTML = '<td>' + hhmm(c.checked_at) + '</td>' +
      '<td><strong>' + c.pass_code + '</strong> ' + (pass ? '<span class="muted">' + pass.name + '</span>' : '') + '</td>' +
      '<td>' + (c.gate || '') + '</td>' +
      '<td><span class="pill pill-' + (c.sync || 'synced') + '">' + (c.sync || 'synced') + '</span></td>';
    body.appendChild(tr);
  }
}

function showResult(el, kind, title, lines) {
  el.className = 'result ' + kind;
  el.innerHTML = '<h3>' + title + '</h3>' + lines.map(l => '<p class="kv">' + l + '</p>').join('');
  el.classList.remove('hidden');
}

document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.remove('active'));
  t.classList.add('active');
  ['issue', 'gate', 'ledger'].forEach(n => $('#tab-' + n).classList.toggle('hidden', n !== t.dataset.tab));
}));

$('#issue-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const out = $('#issue-result');
  const payload = { name: $('#f-name').value.trim(), roll: $('#f-roll').value.trim(), workshop: $('#f-workshop').value };
  if (!payload.name || !payload.roll) return;
  $('#issue-btn').disabled = true;
  try {
    const r = await fetch('/api/passes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const body = await r.json();
    if (!r.ok) { showResult(out, 'bad', 'Not issued', [body.error || ('HTTP ' + r.status)]); return; }
    const p = body.pass;
    db.passes.push(p); save(); render();
    showResult(out, 'ok', 'Pass issued',
      ['<span class="bigcode">' + p.code + '</span>', p.name + ' &middot; ' + p.roll, p.workshop]);
    $('#issue-form').reset();
  } catch (err) {
    showResult(out, 'warn', 'No network at the desk', ['Passes need a connection to get a unique code. Check-in at the door still works offline.']);
  } finally { $('#issue-btn').disabled = false; }
});

$('#checkin-btn').addEventListener('click', async () => {
  const out = $('#gate-result');
  const code = $('#f-code').value.trim().toUpperCase();
  const gate = $('#f-gate').value;
  $('#f-code').value = '';
  if (!code) return;
  const pass = db.passes.find(p => p.code === code);
  if (!pass) {
    showResult(out, 'bad', 'Unknown pass', ['No pass with code ' + code + ' in this device\'s list.',
      navigator.onLine ? 'Ask the desk to issue a pass.' : 'Device is offline, so only passes already synced here can be checked.']);
    return;
  }
  const used = db.checkins.find(c => c.pass_code === code && c.sync !== 'conflict');
  if (used) {
    showResult(out, 'bad', 'Duplicate entry blocked',
      ['Pass ' + code + ' was already used at <strong>' + hhmm(used.checked_at) + '</strong> at ' + used.gate + '.',
       pass.name + ' &middot; ' + pass.roll, 'Sync state: ' + used.sync]);
    return;
  }
  const record = { client_checkin_id: uuid(), pass_code: code, gate, checked_at: new Date().toISOString() };
  const local = Object.assign({}, record, { sync: 'queued' });
  db.checkins.push(local);
  db.queue.push(record);
  save(); render();

  if (!navigator.onLine) {
    showResult(out, 'warn', 'Checked in offline - saved on this device',
      [pass.name + ' &middot; ' + pass.roll, 'Pass ' + code + ' at ' + gate + ', ' + hhmm(record.checked_at),
       'Queued for sync. It will post when the connection returns, and a repeat scan of this code is refused meanwhile.']);
    $('#f-code').value = '';
    return;
  }
  try {
    const r = await fetch('/api/checkins', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(record) });
    const body = await r.json().catch(() => ({}));
    if (r.ok) {
      local.sync = 'synced';
      db.queue = db.queue.filter(q => q.client_checkin_id !== record.client_checkin_id);
      save(); render();
      showResult(out, 'ok', 'Checked in', [pass.name + ' &middot; ' + pass.roll, 'Pass ' + code + ' at ' + gate + ', ' + hhmm(record.checked_at)]);
    } else if (r.status === 409) {
      local.sync = 'conflict'; local.conflict_with = body.existing;
      db.queue = db.queue.filter(q => q.client_checkin_id !== record.client_checkin_id);
      save(); render();
      showResult(out, 'bad', 'Duplicate entry blocked',
        ['Another gate already used pass ' + code + ' at ' + (body.existing ? hhmm(body.existing.checked_at) : 'an earlier time') + '.',
         'This device refused the second entry.']);
    } else {
      showResult(out, 'warn', 'Saved on this device, not yet confirmed',
        ['Server said HTTP ' + r.status + '. The entry stays queued and will retry.']);
    }
  } catch (e) {
    showResult(out, 'warn', 'Checked in offline - saved on this device',
      [pass.name + ' &middot; ' + pass.roll, 'Network failed mid-request, so the entry is queued and will retry.']);
  }
  $('#f-code').value = '';
});

window.addEventListener('online', () => { setNet(); flush(); refresh(); });
window.addEventListener('offline', () => { setNet(); });

load(); render(); setNet(); setQueue();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
refresh().then(flush);
setInterval(flush, 4000);
