import crypto from 'crypto';
import * as Y from 'yjs';
import { BoardDeletedError } from './board-storage.js';

export default function makeRun({ col, withDoc, comment, boardWrite }) {
  // AI facilitator
    async function gemini(prompt) {
    const models = [process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite', process.env.GEMINI_FALLBACK_MODEL].filter(Boolean);
    let status = 0;
    for (let attempt = 0; attempt < 5; attempt++) {
      const model = attempt >= 3 && models[1] ? models[1] : models[0];
      try {
        const r = await fetch(`${process.env.GEMINI_URL || 'https://generativelanguage.googleapis.com/v1beta/models'}/${model}:generateContent`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json' } }) });
        if (r.ok) return JSON.parse((await r.json()).candidates[0].content.parts[0].text);
        status = r.status;
        if (![429, 500, 502, 503, 504].includes(status)) break;
      } catch (e) { status = 0; }
      await new Promise(r => setTimeout(r, 1500 * 2 ** attempt));
    }
    throw new Error(status === 503 || status === 429 ? 'Gemini is busy, try again shortly' : 'Gemini error ' + status);
  }
  async function run(id) {
    const job = await col('jobs').findOne({ _id: id });
    if (!job) return;
    const status = (s, extra) => boardWrite(job.board, session => col('jobs').updateOne({ _id: id }, { $set: { status: s, ...extra } }, { session }));
    try {
      await status('thinking');
      const { board, kind, input, ids = [] } = job;
      const objects = await withDoc(board, m => m.toJSON());
      const context = JSON.stringify(Object.entries(objects).filter(([k]) => !ids.length || ids.includes(k)).map(([k, o]) => ({ id: k, type: o.type, text: o.text })));
      const ask = {
        cluster: `Group these sticky notes into themes. Return {"themes":[{"label":"","ids":[]}]}. Notes: ${context}`,
        diagram: `Draw: ${input}. Return {"nodes":[{"key":"","label":""}],"edges":[{"from":"key","to":"key"}]}`,
        summary: `Summarise this board with action items. Return {"summary":"","actions":[""]}. Board: ${context}`,
        critique: `Critique this system design. Return {"comments":[{"id":"object id","text":""}]}. Board: ${context}`,
      }[kind];
      const out = await gemini(ask);
      await status('applying');
      if (kind === 'critique') for (const c of out.comments) await comment(board, c.id, c.text, 'AI', null);
      else {
        const before = {}, created = [];
        await withDoc(board, m => {
          const add = o => { const k = crypto.randomUUID(); m.set(k, new Y.Map(Object.entries({ w: 160, h: 120, text: '', ...o }))); created.push(k); return k; };
          const base = Math.max(0, ...[...m.values()].map(o => o.get('y') + o.get('h'))) + 80;
          if (kind === 'cluster') out.themes.forEach((t, i) => {
            add({ type: 'frame', x: i * 200, y: base, w: 180, h: 50 + t.ids.length * 130, text: t.label });
            t.ids.filter(k => m.has(k)).forEach((k, j) => { const o = m.get(k); before[k] = { x: o.get('x'), y: o.get('y') }; o.set('x', i * 200 + 10); o.set('y', base + 40 + j * 130); });
          });
          if (kind === 'diagram') {
            const map = Object.fromEntries(out.nodes.map((n, i) => [n.key, add({ type: 'rect', x: (i % 4) * 240, y: base + Math.floor(i / 4) * 200, text: n.label })]));
            out.edges.forEach(e => add({ type: 'connector', x: 0, y: 0, from: map[e.from], to: map[e.to] }));
          }
          if (kind === 'summary') add({ type: 'sticky', x: 0, y: base, w: 420, h: 320, text: out.summary + '\n\nActions:\n- ' + out.actions.join('\n- ') });
        });
        await boardWrite(board, session => col('jobs').updateOne({ _id: id }, { $set: { before, created } }, { session }));
      }
      await status('done');
    } catch (e) {
      if (e instanceof BoardDeletedError) return;
      console.error(e);
      try { await status('failed', { error: e.message }); }
      catch (statusError) { if (!(statusError instanceof BoardDeletedError)) throw statusError; }
    }
  }
  return run;
}
