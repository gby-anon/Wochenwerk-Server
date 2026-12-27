import { createServer } from 'node:http';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { existsSync } from 'node:fs';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const root = fileURLToPath(new URL('./', import.meta.url));
const dist = join(root, 'dist');
const dataDir = process.env.DATA_DIR || '/data';
const port = Number(process.env.PORT || 3000);
await mkdir(dataDir, { recursive: true });
const db = new DatabaseSync(join(dataDir, 'wochenwerk.sqlite'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
CREATE TABLE IF NOT EXISTS records (
  kind TEXT NOT NULL CHECK(kind IN ('appointments','series','cards','people','settings')),
  id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  payload TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(kind,id)
);
CREATE TABLE IF NOT EXISTS change_log (
  revision INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);`);
const startedAt = Date.now();
const packageInfo = JSON.parse(await readFile(join(root,'package.json'),'utf8'));
db.exec(`CREATE TABLE IF NOT EXISTS admin_config (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS admin_clients (id TEXT PRIMARY KEY, label TEXT NOT NULL, last_seen INTEGER NOT NULL);`);
const configGet = db.prepare('SELECT value FROM admin_config WHERE key=?');
const configSet = db.prepare('INSERT INTO admin_config(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
const clientUpsert = db.prepare('INSERT INTO admin_clients(id,label,last_seen) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET label=excluded.label,last_seen=excluded.last_seen');
const clientsList = db.prepare('SELECT id,label,last_seen FROM admin_clients WHERE last_seen>? ORDER BY last_seen DESC');
const sessions = new Map();
const loginAttempts = new Map();
const sessionCookie = 'wochenwerk_admin';
function cookieValue(req, name) {
  const part = (req.headers.cookie || '').split(';').map(value => value.trim()).find(value => value.startsWith(name + '='));
  return part ? decodeURIComponent(part.slice(name.length + 1)) : '';
}
function adminSession(req) {
  const token = cookieValue(req, sessionCookie);
  const expires = sessions.get(token);
  if (!token || !expires || expires < Date.now()) { sessions.delete(token); return false; }
  return true;
}
function setSession(res) {
  const token = randomBytes(32).toString('hex');
  sessions.set(token, Date.now() + 8 * 60 * 60 * 1000);
  res.setHeader('set-cookie', `${sessionCookie}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`);
}
function pinHash(pin, salt) { return scryptSync(pin, salt, 64).toString('hex'); }
function validPin(pin) { return typeof pin === 'string' && /^\\d{6,12}$/.test(pin); }
const getRecord = db.prepare('SELECT revision, payload, deleted FROM records WHERE kind=? AND id=?');
const listRecords = db.prepare('SELECT kind,id,revision,payload FROM records WHERE deleted=0 ORDER BY kind,id');
const putRecord = db.prepare(`INSERT INTO records(kind,id,revision,payload,deleted,updated_at) VALUES(?,?,?,?,0,datetime('now'))
 ON CONFLICT(kind,id) DO UPDATE SET revision=excluded.revision,payload=excluded.payload,deleted=0,updated_at=excluded.updated_at`);
const deleteRecord = db.prepare("UPDATE records SET revision=?,payload='null',deleted=1,updated_at=datetime('now') WHERE kind=? AND id=?");
const listeners = new Set();
const allowedKinds = new Set(['appointments','series','cards','people','settings']);
const nextRevision = db.prepare('INSERT INTO change_log(kind,id,deleted) VALUES(?,?,?)');
const latestRevision = db.prepare('SELECT COALESCE(MAX(revision),0) AS revision FROM change_log');
// One-time migration from the earlier snapshot prototype, preserving its data.
const legacy = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='household_state'").get();
if (legacy) {
  const row = db.prepare('SELECT payload FROM household_state WHERE id=1').get();
  if (row && db.prepare('SELECT COUNT(*) AS count FROM records').get().count === 0) {
    const old = JSON.parse(row.payload);
    db.exec('BEGIN IMMEDIATE');
    try {
      const groups = [['appointments',old.termine],['series',old.serien],['cards',old.karten],['people',old.personen],['settings',old.settings ? [old.settings] : []]];
      for (const [kind,items] of groups) for (const record of items || []) {
        if (!record?.id) continue;
        putRecord.run(kind,record.id,1,JSON.stringify(record)); nextRevision.run(kind,record.id,0);
      }
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
}
const mime = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.webp':'image/webp', '.woff2':'font/woff2', '.wasm':'application/wasm', '.json':'application/json' };
function json(res, status, value) { res.writeHead(status, { 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store' }); res.end(JSON.stringify(value)); }
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}
async function body(req, limit=40*1024*1024) {
  const chunks=[]; let size=0;
  for await (const chunk of req) { size += chunk.length; if (size > limit) throw new Error('request too large'); chunks.push(chunk); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function publish(change) { for (const response of listeners) response.write(`data: ${JSON.stringify(change)}\n\n`); }
function parseKindPath(pathname) {
  const match = pathname.match(/^\/api\/records\/([^/]+)\/([^/]+)$/);
  if (!match) return null;
  return { kind: decodeURIComponent(match[1]), id: decodeURIComponent(match[2]) };
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function applyFieldPatch(current, patch) {
  const result = isPlainObject(current) ? { ...current } : {};
  function merge(target, source) {
    for (const [key, value] of Object.entries(source || {})) {
      if (isPlainObject(value)) target[key] = merge(isPlainObject(target[key]) ? { ...target[key] } : {}, value);
      else target[key] = value;
    }
    return target;
  }
  merge(result, patch?.set);
  for (const path of (Array.isArray(patch?.remove) ? patch.remove : [])) {
    if (!Array.isArray(path) || path.length === 0 || path.some(part => typeof part !== 'string')) continue;
    let parent = result;
    for (const part of path.slice(0, -1)) {
      if (!isPlainObject(parent[part])) { parent = null; break; }
      parent = parent[part];
    }
    if (parent) delete parent[path[path.length - 1]];
  }
  return result;
}

function snapshot() {
  return [...listRecords.all()].map(row => ({ kind: row.kind, id: row.id, revision: row.revision, record: JSON.parse(row.payload) }));
}
const server = createServer(async (req,res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  if (url.pathname === '/api/admin/state' && req.method === 'GET') {
    return json(res,200,{ configured: !!configGet.get('pin_hash') });
  }
  if (url.pathname === '/api/admin/setup' && req.method === 'POST') {
    if (!sameOrigin(req)) return json(res,403,{error:'cross-origin request rejected'});
    try {
      const incoming=await body(req);
      if (configGet.get('pin_hash')) return json(res,409,{error:'admin already configured'});
      if (!validPin(incoming.pin)) return json(res,400,{error:'PIN muss aus 6 bis 12 Ziffern bestehen'});
      const salt=randomBytes(16).toString('hex');
      configSet.run('pin_salt',salt); configSet.run('pin_hash',pinHash(incoming.pin,salt));
      setSession(res); return json(res,200,{ok:true});
    } catch (error) { return json(res,400,{error:error.message || 'invalid request'}); }
  }
  if (url.pathname === '/api/admin/login' && req.method === 'POST') {
    if (!sameOrigin(req)) return json(res,403,{error:'cross-origin request rejected'});
    const key=req.socket.remoteAddress || 'unknown';
    const attempts=loginAttempts.get(key) || { count:0, until:0 };
    if (attempts.until > Date.now()) return json(res,429,{error:'Zu viele Versuche. Bitte später erneut versuchen.'});
    try {
      const incoming=await body(req), salt=configGet.get('pin_salt')?.value, expected=configGet.get('pin_hash')?.value;
      if (!salt || !expected || !validPin(incoming.pin)) return json(res,401,{error:'PIN nicht korrekt'});
      const actual=Buffer.from(pinHash(incoming.pin,salt),'hex'), wanted=Buffer.from(expected,'hex');
      if (actual.length !== wanted.length || !timingSafeEqual(actual,wanted)) {
        attempts.count++; if(attempts.count>=5){attempts.count=0;attempts.until=Date.now()+15*60*1000;} loginAttempts.set(key,attempts);
        return json(res,401,{error:'PIN nicht korrekt'});
      }
      loginAttempts.delete(key); setSession(res); return json(res,200,{ok:true});
    } catch (error) { return json(res,400,{error:error.message || 'invalid request'}); }
  }
  if (url.pathname === '/api/admin/logout' && req.method === 'POST') {
    if (!sameOrigin(req)) return json(res,403,{error:'cross-origin request rejected'});
    sessions.delete(cookieValue(req,sessionCookie));
    res.setHeader('set-cookie', `${sessionCookie}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
    return json(res,200,{ok:true});
  }
  if (url.pathname === '/api/admin/clients/heartbeat' && req.method === 'POST') {
    if (!sameOrigin(req)) return json(res,403,{error:'cross-origin request rejected'});
    try {
      const incoming=await body(req);
      if (typeof incoming.id !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(incoming.id)) return json(res,400,{error:'invalid client id'});
      const label=typeof incoming.label === 'string' ? incoming.label.slice(0,80) : 'Browser';
      clientUpsert.run(incoming.id,label,Date.now());
      return json(res,200,{ok:true});
    } catch (error) { return json(res,400,{error:error.message || 'invalid request'}); }
  }
  if (url.pathname === '/api/admin/status' && req.method === 'GET') {
    if (!adminSession(req)) return json(res,401,{error:'admin authentication required'});
    const counts=db.prepare('SELECT kind,COUNT(*) AS count FROM records WHERE deleted=0 GROUP BY kind').all();
    const dbPath=join(dataDir,'wochenwerk.sqlite');
    const forwardedProto=String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
    const protocol=forwardedProto==='https' || req.socket.encrypted ? 'https' : 'http';
    const detectedUrl=req.headers.host ? `${protocol}://${req.headers.host}/kalender/` : '';
    const configuredUrl=configGet.get('public_url')?.value || '';
    const check=db.prepare('PRAGMA quick_check').get();
    return json(res,200,{
      uptimeSeconds:Math.floor((Date.now()-startedAt)/1000),
      version:process.env.APP_VERSION || packageInfo.version || 'unbekannt',
      databaseBytes:existsSync(dbPath) ? statSync(dbPath).size + (existsSync(dbPath+'-wal') ? statSync(dbPath+'-wal').size : 0) : 0,
      databaseWritable:check?.quick_check === 'ok',
      counts:Object.fromEntries(counts.map(item=>[item.kind,item.count])),
      memoryBytes:process.memoryUsage().rss,
      port,
      detectedUrl,
      publicUrl:configuredUrl,
      clients:clientsList.all(Date.now()-5*60*1000)
    });
  }
  if (url.pathname === '/api/admin/settings' && req.method === 'PUT') {
    if (!sameOrigin(req)) return json(res,403,{error:'cross-origin request rejected'});
    if (!adminSession(req)) return json(res,401,{error:'admin authentication required'});
    try {
      const incoming=await body(req), value=typeof incoming.publicUrl==='string' ? incoming.publicUrl.trim() : '';
      if (value && (!/^https?:\\/\\//i.test(value) || value.length>300)) return json(res,400,{error:'Ungültige URL'});
      configSet.run('public_url',value);
      return json(res,200,{publicUrl:value});
    } catch (error) { return json(res,400,{error:error.message || 'invalid request'}); }
  }
  if (url.pathname === '/api/records' && req.method === 'GET') return json(res,200,{ revision: latestRevision.get().revision, records: snapshot() });
  if (url.pathname === '/api/bootstrap' && req.method === 'POST') {
    if (!sameOrigin(req)) return json(res,403,{error:'cross-origin request rejected'});
    try {
      const incoming=await body(req);
      const tx=db.prepare('SELECT COUNT(*) AS count FROM records').get();
      if (tx.count === 0) {
        db.exec('BEGIN IMMEDIATE');
        try {
          for (const item of (Array.isArray(incoming.records) ? incoming.records : [])) {
            if (!allowedKinds.has(item.kind) || !item.record || typeof item.record.id !== 'string') continue;
            putRecord.run(item.kind,item.record.id,1,JSON.stringify(item.record)); nextRevision.run(item.kind,item.record.id,0);
          }
          db.exec('COMMIT');
        } catch (error) { db.exec('ROLLBACK'); throw error; }
      }
      return json(res,200,{revision:latestRevision.get().revision,records:snapshot()});
    } catch (error) { return json(res,400,{error:error.message || 'invalid request'}); }
  }
  const recordPath=parseKindPath(url.pathname);
  if (recordPath && allowedKinds.has(recordPath.kind) && req.method === 'GET') {
    const row=getRecord.get(recordPath.kind,recordPath.id);
    return row && !row.deleted ? json(res,200,{revision:row.revision,record:JSON.parse(row.payload)}) : json(res,404,{error:'not found',revision:row?.revision ?? 0});
  }
  if (recordPath && allowedKinds.has(recordPath.kind) && req.method === 'PATCH') {
    if (!sameOrigin(req)) return json(res,403,{error:'cross-origin request rejected'});
    try {
      const incoming = await body(req);
      if (!incoming.patch || typeof incoming.patch !== 'object' || Array.isArray(incoming.patch)) return json(res,400,{error:'invalid field patch'});
      const current = getRecord.get(recordPath.kind,recordPath.id);
      if (current?.deleted) return json(res,409,{error:'record deleted',revision:current.revision,record:null});
      const previous = current ? JSON.parse(current.payload) : { id: recordPath.id };
      const merged = applyFieldPatch(previous,incoming.patch);
      if (merged.id !== recordPath.id) return json(res,400,{error:'record id cannot be changed'});
      const revision = (current?.revision ?? 0) + 1;
      db.exec('BEGIN IMMEDIATE');
      try {
        putRecord.run(recordPath.kind,recordPath.id,revision,JSON.stringify(merged));
        nextRevision.run(recordPath.kind,recordPath.id,0);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      publish({kind:recordPath.kind,id:recordPath.id,revision,deleted:false});
      return json(res,200,{revision,record:merged});
    } catch (error) { return json(res,400,{error:error.message || 'invalid request'}); }
  }
  if (recordPath && allowedKinds.has(recordPath.kind) && req.method === 'PUT') {
    if (!sameOrigin(req)) return json(res,403,{error:'cross-origin request rejected'});
    try {
      const incoming=await body(req);
      if (!Number.isSafeInteger(incoming.expectedRevision) || !incoming.record || incoming.record.id !== recordPath.id) return json(res,400,{error:'invalid record'});
      const current=getRecord.get(recordPath.kind,recordPath.id);
      const currentRevision=current?.revision ?? 0;
      if (incoming.expectedRevision !== currentRevision) return json(res,409,{revision:currentRevision,record:current ? JSON.parse(current.payload) : null});
      const revision=currentRevision+1;
      db.exec('BEGIN IMMEDIATE');
      try { putRecord.run(recordPath.kind,recordPath.id,revision,JSON.stringify(incoming.record)); nextRevision.run(recordPath.kind,recordPath.id,0); db.exec('COMMIT'); } catch (error) { db.exec('ROLLBACK'); throw error; } publish({kind:recordPath.kind,id:recordPath.id,revision,deleted:false});
      return json(res,200,{revision});
    } catch (error) { return json(res,400,{error:error.message || 'invalid request'}); }
  }
  if (recordPath && allowedKinds.has(recordPath.kind) && req.method === 'DELETE') {
    if (!sameOrigin(req)) return json(res,403,{error:'cross-origin request rejected'});
    try {
      const incoming=await body(req); const current=getRecord.get(recordPath.kind,recordPath.id); const currentRevision=current?.revision ?? 0;
      if (!Number.isSafeInteger(incoming.expectedRevision) || incoming.expectedRevision !== currentRevision) return json(res,409,{revision:currentRevision,record:current ? JSON.parse(current.payload) : null});
      db.exec('BEGIN IMMEDIATE');
      try { deleteRecord.run(currentRevision+1,recordPath.kind,recordPath.id); nextRevision.run(recordPath.kind,recordPath.id,1); db.exec('COMMIT'); } catch (error) { db.exec('ROLLBACK'); throw error; } const revision=latestRevision.get().revision; publish({kind:recordPath.kind,id:recordPath.id,revision,deleted:true});
      return json(res,200,{revision:currentRevision+1});
    } catch (error) { return json(res,400,{error:error.message || 'invalid request'}); }
  }
  if (url.pathname === '/api/events' && req.method === 'GET') {
    res.writeHead(200, { 'content-type':'text/event-stream', 'cache-control':'no-cache, no-transform', connection:'keep-alive', 'x-accel-buffering':'no' });
    res.write(`data: ${JSON.stringify({revision:latestRevision.get().revision})}\n\n`);
    listeners.add(res); req.on('close',()=>listeners.delete(res)); return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return json(res,405,{error:'method not allowed'});
  let pathname=decodeURIComponent(url.pathname);
  let file=resolve(dist, `.${pathname}`);
  if (file !== dist && !file.startsWith(dist + sep)) return json(res,400,{error:'invalid path'});
  if (existsSync(file) && !pathname.endsWith('/')) {
    try { const stat=await import('node:fs/promises').then(m=>m.stat(file)); if (stat.isDirectory()) file=join(file,'index.html'); } catch {}
  } else file=join(file,'index.html');
  if (!existsSync(file)) file=join(dist,'index.html');
  try { const content=await readFile(file); res.writeHead(200,{'content-type':mime[extname(file)] || 'application/octet-stream','cache-control':extname(file)==='.html'?'no-cache':'public, max-age=31536000, immutable'}); res.end(req.method==='HEAD'?undefined:content); }
  catch { json(res,404,{error:'not found'}); }
});
server.listen(port,'0.0.0.0',()=>console.log(`Wochenwerk listening on ${port}`));
