import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import net from 'node:net';
import { spawn } from 'node:child_process';
import jwt from 'jsonwebtoken';
import { MongoClient } from 'mongodb';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

test('registration requires a username and login preserves account identity', { timeout: 60000 }, async () => {
  assert.ok(process.env.MONGODB_URI, 'MONGODB_URI is required');
  const uri = new URL(process.env.MONGODB_URI);
  uri.pathname = '/mirro_auth_test_' + crypto.randomBytes(8).toString('hex');
  const mongo = await new MongoClient(uri.href).connect();
  const db = mongo.db();
  const port = await new Promise((resolve, reject) => {
    const listener = net.createServer();
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const { port } = listener.address();
      listener.close(error => error ? reject(error) : resolve(port));
    });
  });
  const secret = crypto.randomBytes(32).toString('hex');
  const server = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, MONGODB_URI: uri.href, JWT_SECRET: secret, PORT: String(port), REDIS_URL: '', EXTERNAL_WORKER: '', ENABLE_EVAL_HOOKS: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  server.stdout.on('data', data => { output += data; });
  server.stderr.on('data', data => { output += data; });
  const base = `http://127.0.0.1:${port}`;
  try {
    let ready = false;
    for (let i = 0; i < 100; i++) {
      if (server.exitCode !== null) throw new Error('Test server exited: ' + output);
      try { if ((await fetch(base + '/api/health')).ok) { ready = true; break; } } catch {}
      await delay(200);
    }
    assert.ok(ready, 'Test server did not start: ' + output);
    const request = async (path, body, token) => {
      const response = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) }, ...(body && { body: JSON.stringify(body) }) });
      return { status: response.status, body: await response.json() };
    };
    const credentials = { email: 'account@example.test', password: 'password123' };
    for (const username of [undefined, '', '  ']) {
      assert.equal((await request('/api/register', { ...credentials, username })).status, 400);
    }
    assert.equal((await request('/api/register', { username: 'Alice', email: '', password: credentials.password })).status, 400);
    assert.equal((await request('/api/register', { username: 'Alice', email: credentials.email, password: '' })).status, 400);
    const registered = await request('/api/register', { ...credentials, username: ' Alice ' });
    assert.equal(registered.status, 200);
    assert.equal(jwt.verify(registered.body.token, secret).username, 'Alice');
    assert.equal(jwt.verify(registered.body.token, secret).name, credentials.email);
    assert.equal((await db.collection('users').findOne({ email: credentials.email })).username, 'Alice');
    assert.equal((await request('/api/register', { ...credentials, username: 'Another' })).status, 409);

    const login = await request('/api/login', credentials);
    assert.equal(login.status, 200);
    assert.equal(jwt.verify(login.body.token, secret).username, 'Alice');
    await request('/api/workspaces', { name: 'Test' }, login.body.token);
    assert.equal((await request('/api/workspaces', undefined, login.body.token)).body.length, 1);

    const { _id, username, ...legacy } = await db.collection('users').findOne({ email: credentials.email });
    await db.collection('users').insertOne({ ...legacy, email: 'legacy@example.test' });
    const legacyLogin = await request('/api/login', { ...credentials, email: 'legacy@example.test' });
    assert.equal(legacyLogin.status, 200);
    assert.equal(jwt.verify(legacyLogin.body.token, secret).name, 'legacy@example.test');
    assert.equal(jwt.verify(legacyLogin.body.token, secret).username, undefined);
  } finally {
    server.kill();
    await new Promise(resolve => server.exitCode !== null ? resolve() : server.once('exit', resolve));
    await db.dropDatabase();
    await mongo.close();
  }
});
