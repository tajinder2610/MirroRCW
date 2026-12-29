import { MongoClient } from 'mongodb';
import jwt from 'jsonwebtoken';
import * as Y from 'yjs';
import WebSocket from 'ws';
import { Worker } from 'bullmq';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import makeRun from './ai.js';
import { boardStorage } from './board-storage.js';

const { MONGODB_URI, REDIS_URL, JWT_SECRET, SYNC_URL = 'ws://localhost:3000/ws' } = process.env;
const mongo = await new MongoClient(MONGODB_URI).connect();
const db = mongo.db();
const col = n => db.collection(n);
const { boardWrite } = boardStorage(mongo, db);
async function withDoc(name, fn) {
  const document = new Y.Doc(), websocketProvider = new HocuspocusProviderWebsocket({ url: SYNC_URL, WebSocketPolyfill: WebSocket });
  let provider;
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Board sync timed out')), 30000);
      provider = new HocuspocusProvider({ websocketProvider, document, name, token: jwt.sign({ b: name, role: 'editor', name: 'AI' }, JWT_SECRET),
        onSynced: () => { clearTimeout(timeout); resolve(); },
        onAuthenticationFailed: () => { clearTimeout(timeout); reject(new Error('Board sync authentication failed')); } });
    });
    let out;
    document.transact(() => { out = fn(document.getMap('objects')); });
    await new Promise(r => setTimeout(r, 500));
    return out;
  } finally { provider?.destroy(); websocketProvider.destroy(); document.destroy(); }
}
const comment = (board, oid, text, by) => boardWrite(board, session => col('comments').insertOne({ board, oid, parent: null, text, by, mentions: [] }, { session }));
const run = makeRun({ col, withDoc, comment, boardWrite });
new Worker('ai', j => run(j.data.id), { connection: { url: REDIS_URL, maxRetriesPerRequest: null } });
console.log('AI worker ready');
