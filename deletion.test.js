import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { MongoClient } from 'mongodb';
import * as Y from 'yjs';
import WebSocket from 'ws';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import { boardStorage, BoardDeletedError } from './board-storage.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

test('owners can delete boards and workspaces without resurrecting board data', { timeout: 120000 }, async () => {
  assert.ok(process.env.MONGODB_URI, 'MONGODB_URI is required');
  const dbName = 'mirro_delete_test_' + crypto.randomBytes(8).toString('hex');
  const uri = new URL(process.env.MONGODB_URI);
  uri.pathname = '/' + dbName;
  const mongo = await new MongoClient(uri.href).connect();
  const db = mongo.db(dbName);
  const freePort = () => new Promise((resolve, reject) => {
    const listener = net.createServer();
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const { port } = listener.address();
      listener.close(error => error ? reject(error) : resolve(port));
    });
  });
  const port = await freePort(), otherPort = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const secret = crypto.randomBytes(32).toString('hex');
  const start = port => spawn(process.execPath, ['server.js'], {
    env: { ...process.env, MONGODB_URI: uri.href, JWT_SECRET: secret, PORT: String(port), REDIS_URL: '', EXTERNAL_WORKER: '', ENABLE_EVAL_HOOKS: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const server = start(port), otherServer = start(otherPort);
  let output = '';
  for (const child of [server, otherServer]) {
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
  }
  let provider, socket, document;
  try {
    let ready = false;
    for (let i = 0; i < 100; i++) {
      if (server.exitCode !== null || otherServer.exitCode !== null) throw new Error('Test server exited: ' + output);
      try { if ((await fetch(base + '/api/health')).ok && (await fetch(`http://127.0.0.1:${otherPort}/api/health`)).ok) { ready = true; break; } } catch {}
      await delay(200);
    }
    assert.ok(ready, 'Test server did not start: ' + output);
    const request = async (path, token, method = 'GET', body) => {
      const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) }, ...(body && { body: JSON.stringify(body) }) });
      return { status: response.status, body: await response.json() };
    };
    const ownerEmail = 'owner@example.test', editorEmail = 'editor@example.test';
    const owner = (await request('/api/register', null, 'POST', { username: 'owner', email: ownerEmail, password: 'password123' })).body.token;
    const editor = (await request('/api/register', null, 'POST', { username: 'editor', email: editorEmail, password: 'password123' })).body.token;
    assert.ok(owner && editor);
    await request('/api/workspaces', owner, 'POST', { name: 'Test workspace' });
    const workspace = (await request('/api/workspaces', owner)).body[0];
    const workspaceUrl = '/api/workspaces/' + workspace._id;
    await request(workspaceUrl + '/members', owner, 'POST', { email: editorEmail, role: 'editor' });
    await request(workspaceUrl + '/boards', owner, 'POST', { name: 'Test board' });
    const board = (await request('/api/workspaces', owner)).body[0].boards[0];
    const boardUrl = '/api/boards/' + board._id;
    const deleteUrl = workspaceUrl + '/boards/' + board._id;
    const token = (await request(boardUrl + '/open', owner, 'POST', {})).body.token;
    assert.equal((await request(deleteUrl, editor, 'DELETE')).status, 403);
    assert.equal((await request(workspaceUrl, editor, 'DELETE')).status, 403);
    assert.equal((await request(boardUrl + '/objects', token, 'POST', { type: 'sticky', text: 'test' })).status, 201);
    await request(boardUrl + '/comments', token, 'POST', { oid: 'note', text: 'test comment' });
    await request(boardUrl + '/versions', token, 'POST', {});

    document = new Y.Doc();
    socket = new HocuspocusProviderWebsocket({ url: `ws://127.0.0.1:${otherPort}/ws`, WebSocketPolyfill: WebSocket });
    let disconnected;
    const disconnect = new Promise(resolve => { disconnected = resolve; });
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Board sync timed out')), 15000);
      provider = new HocuspocusProvider({ websocketProvider: socket, document, name: board._id, token,
        onSynced: () => { clearTimeout(timeout); resolve(); },
        onDisconnect: () => disconnected() });
    });
    document.getMap('objects').set('pending', new Y.Map([['type', 'sticky'], ['text', 'pending']]));
    let release, started;
    const entered = new Promise(resolve => { started = resolve; });
    const held = new Promise(resolve => { release = resolve; });
    const write = boardStorage(mongo, db).boardWrite(board._id, async session => {
      started();
      await held;
      await db.collection('comments').insertOne({ board: board._id, text: 'in-flight' }, { session });
    });
    await entered;
    const deletion = request(deleteUrl, owner, 'DELETE');
    await delay(300);
    release();
    await write;
    assert.equal((await deletion).status, 200);
    await Promise.race([disconnect, delay(10000).then(() => { throw new Error('Active board was not disconnected'); })]);
    assert.equal((await request(boardUrl + '/objects', token)).status, 404);
    assert.equal((await request(boardUrl + '/open', owner, 'POST', {})).status, 403);
    await assert.rejects(boardStorage(mongo, db).boardWrite(board._id, () => Promise.resolve()), BoardDeletedError);
    await delay(4000);
    for (const [collection, filter] of [
      ['boards', { _id: board._id }], ['snapshots', { _id: board._id }], ['updates', { doc: board._id }],
      ['comments', { board: board._id }], ['versions', { board: board._id }], ['jobs', { board: board._id }],
    ]) assert.equal(await db.collection(collection).countDocuments(filter), 0, collection);

    await request(workspaceUrl + '/boards', owner, 'POST', { name: 'Another board' });
    const other = (await request('/api/workspaces', owner)).body[0].boards[0];
    const otherUrl = '/api/boards/' + other._id;
    const otherToken = (await request(otherUrl + '/open', owner, 'POST', {})).body.token;
    await request(otherUrl + '/comments', otherToken, 'POST', { oid: 'note', text: 'workspace comment' });
    await request(otherUrl + '/versions', otherToken, 'POST', {});
    assert.equal((await request(workspaceUrl, owner, 'DELETE')).status, 200);
    assert.equal((await request('/api/workspaces', owner)).body.length, 0);
    for (const [collection, filter] of [
      ['boards', { _id: other._id }], ['snapshots', { _id: other._id }], ['updates', { doc: other._id }],
      ['comments', { board: other._id }], ['versions', { board: other._id }], ['jobs', { board: other._id }],
    ]) assert.equal(await db.collection(collection).countDocuments(filter), 0, 'workspace: ' + collection);
    assert.equal((await request(otherUrl + '/comments', otherToken)).status, 404);
  } finally {
    provider?.destroy(); socket?.destroy(); document?.destroy();
    for (const child of [server, otherServer]) child.kill();
    await Promise.all([server, otherServer].map(child => new Promise(resolve => child.exitCode !== null ? resolve() : child.once('exit', resolve))));
    await db.dropDatabase();
    await mongo.close();
  }
});
