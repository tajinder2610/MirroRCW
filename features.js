import crypto from 'crypto';
import { ObjectId, Binary } from 'mongodb';

export default function features({ app, col, auth, wrap, withDoc, boardToken }) {
  const all = ['owner', 'editor', 'commenter', 'viewer'], edit = ['owner', 'editor'];
  const user = (req, res, next) => req.user.uid ? next() : res.status(403).json({ error: 'Log in first' });

  app.get('/api/workspaces', auth(), user, wrap(async (req, res) => {
    const list = await col('workspaces').find({ 'members.email': req.user.name }).toArray();
    res.json(await Promise.all(list.map(async w => ({ ...w, boards: await col('boards').find({ ws: String(w._id) }).toArray() }))));
  }));
  app.post('/api/workspaces', auth(), user, wrap(async (req, res) => {
    await col('workspaces').insertOne({ name: String(req.body.name), members: [{ email: req.user.name, role: 'owner' }] });
    res.json({});
  }));
  const member = async (id, req) => ObjectId.isValid(id) && (await col('workspaces').findOne({ _id: new ObjectId(id) }))?.members.find(m => m.email === req.user.name);
  app.post('/api/workspaces/:ws/members', auth(), user, wrap(async (req, res) => {
    const { email, role } = req.body;
    if ((await member(req.params.ws, req))?.role !== 'owner' || typeof email !== 'string' || !all.slice(1).includes(role)) return res.status(403).json({ error: 'Forbidden' });
    await col('workspaces').updateOne({ _id: new ObjectId(req.params.ws), 'members.email': { $ne: email } }, { $push: { members: { email, role } } });
    res.json({});
  }));
  app.post('/api/workspaces/:ws/boards', auth(), user, wrap(async (req, res) => {
    const m = await member(req.params.ws, req);
    if (!edit.includes(m?.role)) return res.status(403).json({ error: 'Forbidden' });
    await col('boards').insertOne({ _id: crypto.randomUUID(), ws: req.params.ws, name: String(req.body.name) });
    res.json({});
  }));
  app.post('/api/boards/:id/open', auth(), user, wrap(async (req, res) => {
    const b = await col('boards').findOne({ _id: req.params.id });
    const m = b?.ws && await member(b.ws, req);
    if (!m) return res.status(403).json({ error: 'Forbidden' });
    res.json({ token: boardToken(b._id, m.role, req.user.name) });
  }));

}
