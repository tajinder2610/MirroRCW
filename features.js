import makeRun from './ai.js';
import crypto from 'crypto';
import * as Y from 'yjs';
import { ObjectId, Binary } from 'mongodb';
import { Queue, Worker } from 'bullmq';

export default function features({ app, col, auth, wrap, withDoc, boardToken, transaction, boardWrite, removeBoardData, closeBoard }) {
  const all = ['owner', 'editor', 'commenter', 'viewer'], edit = ['owner', 'editor'];
  const user = (req, res, next) => req.user.uid ? next() : res.status(403).json({ error: 'Log in first' });

  app.get('/api/workspaces', auth(), user, wrap(async (req, res) => {
    const list = await col('workspaces').find({ 'members.email': req.user.name }).toArray();
    res.json(await Promise.all(list.map(async w => ({ ...w, role: w.members.find(m => m.email === req.user.name).role, boards: await col('boards').find({ ws: String(w._id) }).toArray() }))));
  }));
  app.post('/api/workspaces', auth(), user, wrap(async (req, res) => {
    await col('workspaces').insertOne({ name: String(req.body.name), members: [{ email: req.user.name, role: 'owner' }] });
    res.json({});
  }));
  const member = async (id, req) => ObjectId.isValid(id) && (await col('workspaces').findOne({ _id: new ObjectId(id) }))?.members.find(m => m.email === req.user.name);
  const forbidden = () => Object.assign(new Error('Forbidden'), { status: 403 });
  const lockWorkspace = async (id, req, roles, session) => {
    if (!ObjectId.isValid(id)) throw forbidden();
    const result = await col('workspaces').updateOne(
      { _id: new ObjectId(id), members: { $elemMatch: { email: req.user.name, role: { $in: roles } } } },
      { $inc: { writeFence: 1 } }, { session }
    );
    if (!result.matchedCount) throw forbidden();
  };
  app.delete('/api/workspaces/:ws', auth(), user, wrap(async (req, res) => {
    const ids = await transaction(async session => {
      await lockWorkspace(req.params.ws, req, ['owner'], session);
      const boards = await col('boards').find({ ws: req.params.ws }, { projection: { _id: 1 }, session }).toArray();
      const ids = boards.map(board => board._id);
      await removeBoardData(ids, session);
      await col('workspaces').deleteOne({ _id: new ObjectId(req.params.ws) }, { session });
      return ids;
    });
    ids.forEach(closeBoard);
    res.json({});
  }));
  app.delete('/api/workspaces/:ws/boards/:id', auth(), user, wrap(async (req, res) => {
    await transaction(async session => {
      await lockWorkspace(req.params.ws, req, ['owner'], session);
      const board = await col('boards').findOne({ _id: req.params.id, ws: req.params.ws }, { session });
      if (!board) throw Object.assign(new Error('Board not found'), { status: 404 });
      await removeBoardData([board._id], session);
    });
    closeBoard(req.params.id);
    res.json({});
  }));
  app.post('/api/workspaces/:ws/members', auth(), user, wrap(async (req, res) => {
    const { email, role } = req.body;
    if ((await member(req.params.ws, req))?.role !== 'owner' || typeof email !== 'string' || !all.slice(1).includes(role)) return res.status(403).json({ error: 'Forbidden' });
    await col('workspaces').updateOne({ _id: new ObjectId(req.params.ws), 'members.email': { $ne: email } }, { $push: { members: { email, role } } });
    res.json({});
  }));
  app.post('/api/workspaces/:ws/boards', auth(), user, wrap(async (req, res) => {
    await transaction(async session => {
      await lockWorkspace(req.params.ws, req, edit, session);
      await col('boards').insertOne({ _id: crypto.randomUUID(), ws: req.params.ws, name: String(req.body.name) }, { session });
    });
    res.json({});
  }));
  app.post('/api/boards/:id/open', auth(), user, wrap(async (req, res) => {
    const b = await col('boards').findOne({ _id: req.params.id });
    const m = b?.ws && await member(b.ws, req);
    if (!m) return res.status(403).json({ error: 'Forbidden' });
    res.json({ token: boardToken(b._id, m.role, req.user.name) });
  }));

  // Comments, threads, mentions
  app.get('/api/boards/:id/comments', auth(all), wrap(async (req, res) => res.json(await col('comments').find({ board: req.params.id }).sort({ _id: 1 }).toArray())));
  const comment = (board, oid, text, by, parent) => boardWrite(board, session => col('comments').insertOne({ board, oid, parent, text, by, mentions: [...text.matchAll(/@([\w.+-]+(?:@[\w.-]+)?)/g)].map(m => m[1]) }, { session }));
  app.post('/api/boards/:id/comments', auth(['owner', 'editor', 'commenter']), wrap(async (req, res) => {
    const { oid, text, parent } = req.body;
    if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'Empty comment' });
    await comment(req.params.id, String(oid), text.slice(0, 2000), req.user.name, parent ? String(parent) : null);
    res.json({});
  }));

  // Version history
  const snapshot = async board => withDoc(board, m => m.toJSON()).then(objects => boardWrite(board, session => col('versions').insertOne({ board, objects, at: new Date() }, { session })));
  const replace = (m, objects) => { for (const k of [...m.keys()]) m.delete(k); for (const [k, o] of Object.entries(objects)) m.set(k, new Y.Map(Object.entries(o))); };
  app.get('/api/boards/:id/versions', auth(all), wrap(async (req, res) => res.json(await col('versions').find({ board: req.params.id }, { projection: { at: 1 } }).sort({ _id: -1 }).limit(20).toArray())));
  app.post('/api/boards/:id/versions', auth(edit), wrap(async (req, res) => { await snapshot(req.params.id); res.json({}); }));
  app.post('/api/boards/:id/versions/:v/restore', auth(edit), wrap(async (req, res) => {
    const v = ObjectId.isValid(req.params.v) && await col('versions').findOne({ _id: new ObjectId(req.params.v), board: req.params.id });
    if (!v) return res.status(404).json({ error: 'Not found' });
    await snapshot(req.params.id);
    await withDoc(req.params.id, m => replace(m, v.objects));
    res.json({});
  }));

  const run = makeRun({ col, withDoc, comment, boardWrite });
  let queue;
  if (process.env.REDIS_URL) {
    const connection = { url: process.env.REDIS_URL, maxRetriesPerRequest: null };
    queue = new Queue('ai', { connection });
    if (!process.env.EXTERNAL_WORKER) new Worker('ai', j => run(j.data.id), { connection });
  }
  app.post('/api/boards/:id/ai', auth(edit), wrap(async (req, res) => {
    const { kind, input, ids } = req.body;
    if (!process.env.GEMINI_API_KEY) return res.status(503).json({ error: 'Set GEMINI_API_KEY' });
    if (!['cluster', 'diagram', 'summary', 'critique'].includes(kind)) return res.status(400).json({ error: 'Bad kind' });
    const id = crypto.randomUUID();
    await boardWrite(req.params.id, session => col('jobs').insertOne({ _id: id, board: req.params.id, kind, input: String(input || '').slice(0, 500), ids: Array.isArray(ids) ? ids : [], status: 'queued', at: new Date() }, { session }));
    if (queue) await queue.add('ai', { id }); else run(id);
    res.json({ job: id });
  }));
  app.get('/api/boards/:id/ai-latest', auth(all), wrap(async (req, res) => res.json(await col('jobs').findOne({ board: req.params.id, status: 'done', created: { $exists: true } }, { sort: { at: -1 } }) || {})));
  app.post('/api/boards/:id/name', auth(all), (req, res) => res.json({ token: boardToken(req.params.id, req.user.role, String(req.body.name).slice(0, 40)) }));
  app.get('/api/boards/:id/ai/:job', auth(all), wrap(async (req, res) => res.json(await col('jobs').findOne({ _id: req.params.job, board: req.params.id }) || {})));
  app.post('/api/boards/:id/ai/:job/undo', auth(edit), wrap(async (req, res) => {
    const j = await col('jobs').findOne({ _id: req.params.job, board: req.params.id, status: 'done' });
    if (!j?.created) return res.status(404).json({ error: 'Nothing to undo' });
    await withDoc(j.board, m => { j.created.forEach(k => m.delete(k)); for (const [k, v] of Object.entries(j.before)) for (const [f, x] of Object.entries(v)) m.get(k)?.set(f, x); });
    await boardWrite(j.board, session => col('jobs').updateOne({ _id: j._id }, { $set: { status: 'undone' } }, { session }));
    res.json({});
  }));
}
