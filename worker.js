import { MongoClient } from 'mongodb';
import jwt from 'jsonwebtoken';
import * as Y from 'yjs';
import WebSocket from 'ws';
import { Worker } from 'bullmq';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import makeRun from './ai.js';

const { MONGODB_URI, REDIS_URL, JWT_SECRET, SYNC_URL = 'ws://localhost:3000/ws' } = process.env;
const db = (await new MongoClient(MONGODB_URI).connect()).db();
const col = n => db.collection(n);
async function withDoc(name, fn) {
  const document = new Y.Doc(), websocketProvider = new HocuspocusProviderWebsocket({ url: SYNC_URL, WebSocketPolyfill: WebSocket });
  let provider;
  await new Promise(done => { provider = new HocuspocusProvider({ websocketProvider, document, name, token: jwt.sign({ b: name, role: 'editor', name: 'AI' }, JWT_SECRET), onSynced: done }); });
  let out;
  document.transact(() => { out = fn(document.getMap('objects')); });
  await new Promise(r => setTimeout(r, 500));
  provider.destroy(); websocketProvider.destroy();
  return out;
}
const comment = (board, oid, text, by) => col('comments').insertOne({ board, oid, parent: null, text, by, mentions: [] });
const run = makeRun({ col, withDoc, comment });
new Worker('ai', j => run(j.data.id), { connection: { url: REDIS_URL, maxRetriesPerRequest: null } });
console.log('AI worker ready');
