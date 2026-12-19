// PassDesk - campus fest pass issuance + door check-in with offline queue.
// Zero dependencies. Run: node server.js  (serves on http://localhost:3000)
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 4317;
const ROOT = __dirname;
const DENY = new Set(['/server.js', '/package.json', '/package-lock.json', '/README.md', '/record_demo.js', '/dbg.js']);
const DB_FILE = path.join(__dirname, 'data', 'db.json');

function loadDb() {
  try { return JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
  catch (e) { return { passes: [], checkins: [] }; }
}
let db = loadDb();
function saveDb() {
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8' };

function send(res, code, body) {
  const isText = typeof body === 'string';
  res.writeHead(code, {
    'Content-Type': isText ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(isText ? body : JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function newCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
  return 'PD-' + s;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  try {
    if (p === '/api/health') return send(res, 200, { ok: true, passes: db.passes.length, checkins: db.checkins.length });

    if (p === '/api/state' && req.method === 'GET') {
      return send(res, 200, { passes: db.passes, checkins: db.checkins, server_time: new Date().toISOString() });
    }

    if (p === '/api/passes' && req.method === 'POST') {
      const b = await readBody(req);
      const name = String(b.name || '').trim();
      const roll = String(b.roll || '').trim();
      const workshop = String(b.workshop || '').trim();
      if (!name || !roll || !workshop) return send(res, 400, { error: 'name, roll and workshop are required' });
      if (db.passes.some(x => x.roll.toLowerCase() === roll.toLowerCase())) {
        return send(res, 409, { error: 'A pass already exists for roll number ' + roll });
      }
      let code = newCode();
      while (db.passes.some(x => x.code === code)) code = newCode();
      const pass = { code, name, roll, workshop, issued_at: new Date().toISOString() };
      db.passes.push(pass);
      saveDb();
      return send(res, 201, { pass });
    }

    if (p === '/api/checkins' && req.method === 'POST') {
      const b = await readBody(req);
      const code = String(b.pass_code || '').trim().toUpperCase();
      const gate = String(b.gate || 'Gate 1').trim();
      const clientId = String(b.client_checkin_id || '').trim();
      if (!code || !clientId) return send(res, 400, { error: 'pass_code and client_checkin_id are required' });

      const already = db.checkins.find(c => c.client_checkin_id === clientId);
      if (already) return send(res, 200, { status: 'ok', checkin: already, idempotent: true });

      const pass = db.passes.find(x => x.code === code);
      if (!pass) return send(res, 404, { status: 'unknown_pass', error: 'No pass with code ' + code });

      const used = db.checkins.find(c => c.pass_code === code);
      if (used) return send(res, 409, { status: 'duplicate', error: 'Pass already used', existing: used });

      const checkin = { client_checkin_id: clientId, pass_code: code, gate,
        checked_at: b.checked_at || new Date().toISOString(), received_at: new Date().toISOString() };
      db.checkins.push(checkin);
      saveDb();
      return send(res, 201, { status: 'ok', checkin });
    }

    let file = p === '/' ? '/index.html' : p;
    if (DENY.has(file) || file.startsWith('/data/') || file.startsWith('/demo/') || file.startsWith('/node_modules/')) {
      return send(res, 404, 'not found');
    }
    const full = path.join(ROOT, path.normalize(file).replace(/^([/\\])+/, ''));
    if (!full.startsWith(ROOT)) return send(res, 403, 'forbidden');
    fs.readFile(full, (err, data) => {
      if (err) return send(res, 404, 'not found');
      res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  } catch (e) {
    send(res, 500, { error: String((e && e.message) || e) });
  }
});

server.listen(PORT, () => console.log('PassDesk on http://localhost:' + PORT));
