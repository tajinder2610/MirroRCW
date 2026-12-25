// Needs a running server. AI checks run when AI=1.
import assert from 'assert';
import * as Y from 'yjs';
import WebSocket from 'ws';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';

const base = process.env.BASE || 'http://localhost:3000', other = process.env.BASE2 || base;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const s = await (await fetch(base + '/api/eval/session', { method: 'POST' })).json();
const B = `${base}/api/boards/${s.board_id}`;
const http = async (path, token, body, method = body ? 'POST' : 'GET') => {
  const r = await fetch(B + path, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const connect = (token, url = base) => new Promise(done => {
  const doc = new Y.Doc(), websocketProvider = new HocuspocusProviderWebsocket({ url: url.replace('http', 'ws') + '/ws', WebSocketPolyfill: WebSocket });
  new HocuspocusProvider({ websocketProvider, document: doc, name: s.board_id, token, onSynced: () => done({ doc, map: doc.getMap('objects'), ws: websocketProvider }) });
});
const ok = m => console.log('PASS', m);
const note = text => new Y.Map(Object.entries({ type: 'sticky', x: 0, y: 0, w: 160, h: 120, text }));

for (const t of [s.viewer_token, s.commenter_token]) assert.equal((await http('/objects', t, { type: 'sticky' })).status, 403);
ok('roles enforced over REST');
const v = await connect(s.viewer_token);
v.map.set('bad', note('x')); await sleep(700);
assert.equal((await http('/objects', s.owner_token)).body.objects.length, 0); ok('viewer cannot write over websocket');

const clients = await Promise.all(Array.from({ length: 10 }, () => connect(s.editor_token, base)));
clients.forEach((c, i) => { for (let n = 0; n < 50; n++) c.map.set(`${i}-${n}`, note('n')); });
await sleep(4000);
assert.deepEqual(clients.map(c => c.map.size), Array(10).fill(500)); ok('10 editors, no lost edits');
if (other !== base) { assert.equal((await connect(s.editor_token, other)).map.size, 500); ok('second instance sees edits'); }

const c = clients[0];
c.ws.disconnect(); await sleep(300);
c.map.set('offline', note('offline')); clients[1].map.set('online', note('online'));
await sleep(300); c.ws.connect(); await sleep(3000);
assert.ok(clients[1].map.has('offline') && c.map.has('online')); ok('offline edits merge');

await http('/versions', s.owner_token, {});
const version = (await http('/versions', s.owner_token)).body[0]._id;
c.map.delete('offline'); await sleep(700);
await http(`/versions/${version}/restore`, s.owner_token, {}); await sleep(1000);
assert.ok(clients[2].map.has('offline')); ok('restore syncs to clients');

const email = `viewer-${s.board_id.slice(0, 8)}@eval.local`;
assert.equal((await http('/comments', s.commenter_token, { oid: 'online', text: 'hi @' + email })).status, 200);
assert.deepEqual((await http('/comments', s.viewer_token)).body[0].mentions, [email]); ok('comments and mentions');

if (process.env.AI) for (const kind of ['cluster', 'diagram', 'summary', 'critique']) {
  const before = c.map.size;
  const { body } = await http('/ai', s.editor_token, { kind, input: 'x', ids: ['0-0', '0-1'] });
  let job;
  for (let i = 0; i < 40 && !['done', 'failed'].includes(job?.status); i++) { await sleep(300); job = (await http('/ai/' + body.job, s.editor_token)).body; }
  assert.equal(job.status, 'done', job.error); await sleep(1000);
  if (kind !== 'critique') { assert.ok(c.map.size > before); await http(`/ai/${body.job}/undo`, s.owner_token, {}); await sleep(1000); assert.equal(c.map.size, before); }
  ok('AI ' + kind);
}

const big = await connect(s.editor_token);
big.doc.transact(() => { for (let n = big.map.size; n < 2000; n++) big.map.set('b' + n, new Y.Map(Object.entries({ type: 'sticky', x: (n % 50) * 180, y: Math.floor(n / 50) * 140, w: 160, h: 120, text: 'Note ' + n }))); });
await sleep(5000);
const t = Date.now(); assert.equal((await connect(s.viewer_token)).map.size, 2000); ok(`2000 objects synced in ${Date.now() - t} ms`);
console.log('BOARD', `${base}/#board=${s.board_id}&token=${s.editor_token}`);
process.exit(0);
