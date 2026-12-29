import express from 'express';
import http from 'http';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import * as Y from 'yjs';
import { WebSocketServer } from 'ws';
import { Server } from '@hocuspocus/server';
import features from './features.js';
import { Redis } from '@hocuspocus/extension-redis';
import { MongoClient, ObjectId, Binary } from 'mongodb';
import { BoardDeletedError, boardStorage } from './board-storage.js';

const { MONGODB_URI, JWT_SECRET, PORT = 3000 } = process.env;
if (!MONGODB_URI || !JWT_SECRET) throw new Error('Set MONGODB_URI and JWT_SECRET');
const mongo = await new MongoClient(MONGODB_URI).connect();
const db = mongo.db();
const col = n => db.collection(n);
const { transaction, boardWrite, removeBoardData } = boardStorage(mongo, db);
await col('users').createIndex({ email: 1 }, { unique: true });
await col('updates').createIndex({ doc: 1, _id: 1 });

const sign = p => jwt.sign(p, JWT_SECRET, { expiresIn: '7d' });
const verify = t => jwt.verify(t, JWT_SECRET);
const boardToken = (b, role, name = role) => sign({ b, role, name });

// Persistence: incremental updates, batched each second, compacted into snapshots
const pending = new Map();
async function flush() {
  for (const [doc, list] of pending) {
    pending.delete(doc);
    try { await boardWrite(doc, session => col('updates').insertOne({ doc, data: new Binary(Y.mergeUpdates(list)) }, { session })); }
    catch (e) {
      if (e instanceof BoardDeletedError) continue;
      console.error(e); pending.set(doc, [...list, ...(pending.get(doc) || [])]);
    }
  }
}
setInterval(flush, 1000);
const hp = Server.configure({
  quiet: true,
  extensions: process.env.REDIS_URL ? [new Redis((u => ({ host: u.hostname, port: Number(u.port || 6379), options: { username: u.username || undefined, password: u.password || undefined, tls: u.protocol === 'rediss:' ? {} : undefined } }))(new URL(process.env.REDIS_URL)))] : [], debounce: 3000, maxDebounce: 15000,
  async onAuthenticate({ token, documentName, connection }) {
    const u = verify(token);
    if (u.b !== documentName) throw new Error('Forbidden');
    if (!await col('boards').findOne({ _id: documentName }, { projection: { _id: 1 } })) throw new Error('Board no longer exists');
    if (!['owner', 'editor'].includes(u.role)) connection.readOnly = true;
    return { user: u };
  },
  async onLoadDocument({ documentName, document }) {
    const snap = await col('snapshots').findOne({ _id: documentName });
    if (snap) Y.applyUpdate(document, snap.data.buffer);
    for await (const u of col('updates').find({ doc: documentName }).sort({ _id: 1 })) Y.applyUpdate(document, u.data.buffer);
  },
  async onChange({ documentName, update }) {
    if (!pending.has(documentName)) pending.set(documentName, []);
    pending.get(documentName).push(update);
  },
  async onStoreDocument({ documentName, document }) {
    const cut = new ObjectId();
    const data = new Binary(Y.encodeStateAsUpdate(document));
    try {
      await boardWrite(documentName, async session => {
        await col('snapshots').replaceOne({ _id: documentName }, { data, at: new Date() }, { upsert: true, session });
        const last = await col('versions').findOne({ board: documentName }, { sort: { at: -1 }, session });
        if (!last || Date.now() - last.at > 300000) await col('versions').insertOne({ board: documentName, objects: document.getMap('objects').toJSON(), at: new Date() }, { session });
        await col('updates').deleteMany({ doc: documentName, _id: { $lt: cut } }, { session });
      });
    } catch (e) { if (!(e instanceof BoardDeletedError)) throw e; }
  },
});
setInterval(async () => {
  try {
    const names = [...hp.documents.keys()];
    if (!names.length) return;
    const boards = await col('boards').find({ _id: { $in: names } }, { projection: { _id: 1 } }).toArray();
    const existing = new Set(boards.map(board => board._id));
    for (const name of names) if (!existing.has(name)) hp.closeConnections(name);
  } catch (e) { console.error('Failed to check active boards:', e); }
}, 1000);

const app = express();
const frontendOrigins = (process.env.FRONTEND_URL || '').split(',').map(origin => origin.trim()).filter(Boolean);
app.use((req, res, next) => {
  const origin = req.get('Origin');
  if (origin && frontendOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(!origin || frontendOrigins.includes(origin) ? 204 : 403);
  next();
});
app.use(express.json({ limit: '100kb' }));
const wrap = fn => (req, res) => fn(req, res).catch(e => { if (e.status === 403 || e.status === 404) return res.status(e.status).json({ error: e.message }); console.error(e); res.status(500).json({ error: 'Server error' }); });
const auth = roles => async (req, res, next) => {
  try { req.user = verify((req.headers.authorization || '').replace('Bearer ', '')); }
  catch { return res.status(401).json({ error: 'Unauthorized' }); }
  if (roles && (req.user.b !== req.params.id || !roles.includes(req.user.role))) return res.status(403).json({ error: 'Forbidden' });
  if (roles) {
    try {
      if (!await col('boards').findOne({ _id: req.params.id }, { projection: { _id: 1 } })) return res.status(404).json({ error: 'Board no longer exists' });
    } catch (e) { return next(e); }
  }
  next();
};
const hash = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString('hex');

app.post('/api/register', wrap(async (req, res) => {
  const { email, password, username } = req.body;
  if (typeof username !== 'string' || !username.trim() || typeof email !== 'string' || !email.trim() || typeof password !== 'string' || password.length < 8) return res.status(400).json({ error: 'Username, email and 8+ character password required' });
  const salt = crypto.randomBytes(16).toString('hex');
  try {
    const displayName = username.trim();
    const r = await col('users').insertOne({ email, username: displayName, salt, hash: hash(password, salt) });
    res.json({ token: sign({ uid: String(r.insertedId), name: email, username: displayName }) });
  } catch (e) { if (e.code !== 11000) throw e; res.status(409).json({ error: 'Email already registered' }); }
}));
app.post('/api/login', wrap(async (req, res) => {
  const { email, password } = req.body;
  const u = typeof email === 'string' && await col('users').findOne({ email });
  if (!u || typeof password !== 'string' || hash(password, u.salt) !== u.hash) return res.status(401).json({ error: 'Wrong email or password' });
  res.json({ token: sign({ uid: String(u._id), name: email, ...(u.username && { username: u.username }) }) });
}));
app.post('/api/boards', auth(), wrap(async (req, res) => {
  if (!req.user.uid) return res.status(403).json({ error: 'Log in first' });
  const id = crypto.randomUUID();
  await col('boards').insertOne({ _id: id, owner: req.user.uid });
  res.json({ board_id: id, token: boardToken(id, 'owner', req.user.name) });
}));
app.post('/api/boards/:id/share', auth(['owner']), (req, res) => {
  const { role } = req.body;
  if (!['editor', 'commenter', 'viewer'].includes(role)) return res.status(400).json({ error: 'Bad role' });
  res.json({ token: boardToken(req.params.id, role) });
});

if (process.env.ENABLE_EVAL_HOOKS === 'true') app.post('/api/eval/session', wrap(async (req, res) => {
  const id = crypto.randomUUID();
  await col('boards').insertOne({ _id: id, eval: true });
  const out = { board_id: id };
  for (const r of ['owner', 'editor', 'commenter', 'viewer']) {
    const email = `${r}-${id.slice(0, 8)}@eval.local`;
    await col('users').insertOne({ email, eval: true });
    out[r + '_token'] = boardToken(id, r, email);
  }
  res.json(out);
}));

// REST writes go through the same Yjs document as the canvas
async function withDoc(name, fn) {
  const c = await hp.openDirectConnection(name, {});
  let out;
  try { await c.transact(d => { out = fn(d.getMap('objects')); }); }
  finally { await c.disconnect(); }
  return out;
}
const TYPES = ['sticky', 'rect', 'ellipse', 'text', 'connector', 'frame'];
const clean = b => Object.fromEntries(['type', 'x', 'y', 'w', 'h', 'text'].filter(k => b[k] !== undefined && (k === 'type' ? TYPES.includes(b[k]) : k === 'text' ? typeof b[k] === 'string' : Number.isFinite(b[k]))).map(k => [k, b[k]]));
app.get('/api/boards/:id/objects', auth(['owner', 'editor', 'commenter', 'viewer']), wrap(async (req, res) => {
  res.json({ objects: await withDoc(req.params.id, m => [...m].map(([id, o]) => ({ id, ...o.toJSON() }))) });
}));
app.post('/api/boards/:id/objects', auth(['owner', 'editor']), wrap(async (req, res) => {
  const o = clean(req.body);
  if (!o.type) return res.status(400).json({ error: 'Invalid type' });
  const id = crypto.randomUUID();
  await withDoc(req.params.id, m => m.set(id, new Y.Map(Object.entries({ x: 0, y: 0, w: 160, h: 120, text: '', ...o }))));
  res.status(201).json({ id });
}));
app.patch('/api/boards/:id/objects/:oid', auth(['owner', 'editor']), wrap(async (req, res) => {
  const found = await withDoc(req.params.id, m => {
    const o = m.get(req.params.oid);
    if (o) for (const [k, v] of Object.entries(clean(req.body))) o.set(k, v);
    return !!o;
  });
  res.status(found ? 200 : 404).json(found ? { id: req.params.oid } : { error: 'Not found' });
}));

features({ app, col, auth, wrap, withDoc, boardToken, transaction, boardWrite, removeBoardData, closeBoard: id => hp.closeConnections(id) });
app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
app.use(express.static('client/dist'));
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, sock, head) => {
  if (!req.url.startsWith('/ws')) return sock.destroy();
  wss.handleUpgrade(req, sock, head, ws => hp.handleConnection(ws, req, {}));
});
server.listen(PORT, () => console.log('Mirro on http://localhost:' + PORT));
