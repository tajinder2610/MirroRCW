import React, { useEffect, useState } from 'react';
import { apiUrl } from './config.js';

export const call = async (url, token, body) => {
  const r = await fetch(apiUrl(url), { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: body && JSON.stringify(body) });
  const d = await r.json();
  if (!r.ok) { alert(d.error); throw new Error(d.error); }
  return d;
};

export function Home({ token }) {
  const [list, setList] = useState([]);
  const load = () => call('/api/workspaces', token).then(setList);
  useEffect(() => { load(); }, []);
  const post = (u, b) => call(u, token, b).then(load);
  return <main><h1>Workspaces</h1>
    <button onClick={() => { const name = prompt('Workspace name'); name && post('/api/workspaces', { name }); }}>New workspace</button>
    {list.map(w => <section key={w._id}><h3>{w.name}</h3>
      {w.boards.map(b => <button key={b._id} onClick={async () => { const t = await call(`/api/boards/${b._id}/open`, token, {}); location.hash = `board=${b._id}&token=${t.token}`; location.reload(); }}>{b.name}</button>)}
      <button onClick={() => { const name = prompt('Board name'); name && post(`/api/workspaces/${w._id}/boards`, { name }); }}>New board</button>
      <button onClick={() => { const email = prompt('Member email'); email && post(`/api/workspaces/${w._id}/members`, { email, role: prompt('editor, commenter or viewer', 'editor') }); }}>Invite</button>
    </section>)}</main>;
}

function exportBoard(objects, kind) {
  const boxes = objects.filter(o => o.type !== 'connector'), by = Object.fromEntries(objects.map(o => [o.id, o]));
  const x = Math.min(0, ...boxes.map(o => o.x)) - 20, y = Math.min(0, ...boxes.map(o => o.y)) - 20;
  const w = Math.max(400, ...boxes.map(o => o.x + o.w)) - x + 20, h = Math.max(300, ...boxes.map(o => o.y + o.h)) - y + 20;
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const body = objects.map(o => {
    if (o.type === 'connector') {
      const a = by[o.from], b = by[o.to];
      const p = a && b ? [a.x + a.w / 2, a.y + a.h / 2, b.x + b.w / 2, b.y + b.h / 2] : [o.x, o.y, o.x + o.w, o.y + o.h];
      return `<line x1="${p[0]}" y1="${p[1]}" x2="${p[2]}" y2="${p[3]}" stroke="black"/>`;
    }
    const fill = o.type === 'sticky' ? '#ffe27a' : 'none', stroke = o.type === 'text' || o.type === 'sticky' ? 'none' : '#334155';
    const shape = o.type === 'ellipse' ? `<ellipse cx="${o.x + o.w / 2}" cy="${o.y + o.h / 2}" rx="${o.w / 2}" ry="${o.h / 2}" fill="${fill}" stroke="${stroke}"/>` : `<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" fill="${fill}" stroke="${stroke}"/>`;
    return shape + o.text.split('\n').map((l, i) => `<text x="${o.x + 10}" y="${o.y + 24 + i * 18}" font-size="16">${esc(l)}</text>`).join('');
  }).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}">${body}</svg>`;
  const save = (href, name) => Object.assign(document.createElement('a'), { href, download: name }).click();
  if (kind === 'svg') return save(URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })), 'board.svg');
  const img = new Image();
  img.onload = async () => {
    const k = Math.min(1, 4000 / Math.max(w, h)), c = Object.assign(document.createElement('canvas'), { width: w * k, height: h * k });
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    const png = c.toDataURL('image/png');
    if (kind === 'png') return save(png, 'board.png');
    const { jsPDF } = await import('jspdf');
    const pdf = new jsPDF({ orientation: w > h ? 'l' : 'p', unit: 'px', format: [w, h] }); pdf.addImage(png, 'PNG', 0, 0, w, h); pdf.save('board.pdf');
  };
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

export function Tools({ id, token, canEdit, role, name, sel, objects, addMany, onMarked, center }) {
  const [listening, setListening] = useState(false);
  const [latest, setLatest] = useState({}), [seen, setSeen] = useState(() => Number(localStorage.getItem('seen' + id) || 0));
  const [comments, setComments] = useState([]), [versions, setVersions] = useState(null), [job, setJob] = useState(null);
  const base = `/api/boards/${id}`;
  const loadComments = () => Promise.all([call(base + '/comments', token).then(c => { setComments(c); onMarked(c.map(x => x.oid)); }), call(base + '/ai-latest', token).then(setLatest)]);
  useEffect(() => { loadComments(); const t = setInterval(loadComments, 4000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (!job || ['done', 'failed', 'undone'].includes(job.status)) return;
    const t = setTimeout(() => call(`${base}/ai/${job._id}`, token).then(setJob), 1000);
    return () => clearTimeout(t);
  }, [job]);
  const ai = async (kind, input) => { const r = await call(base + '/ai', token, { kind, input, ids: kind === 'cluster' ? sel : [] }); setJob({ _id: r.job, status: 'queued' }); };
  const template = names => addMany(names.map((text, i) => ({ type: 'frame', text, x: i * 340, y: 0, w: 320, h: 420 })));
  const voice = () => {
    const R = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!R) return alert('Voice needs Chrome');
    if (listening) return;
    const r = new R();
    let text = '';
    r.continuous = false;
    r.interimResults = false;
    r.lang = navigator.language || 'en-US';
    r.onstart = () => setListening(true);
    r.onerror = e => alert('Voice error: ' + e.error);
    r.onresult = e => { text = Array.from(e.results).map(x => x[0].transcript).join(' ').trim(); };
    r.onend = () => {
      setListening(false);
      const t = text; text = '';
      if (t) addMany([{ type: 'sticky', text: t, x: center.x, y: center.y, w: 160, h: 120 }]);
    };
    r.start();
  };
  const unread = comments.filter(c => c.mentions.includes(name)).slice(seen);
  return <aside style={{ position: 'fixed', right: 12, bottom: 12, zIndex: 2, width: 280, maxHeight: '60vh', overflow: 'auto', background: '#fff', padding: 8, border: '1px solid #cbd5e1', borderRadius: 8 }}>
    {canEdit && <>
      <button disabled={!sel.length} onClick={() => ai('cluster')}>Cluster</button>
      <button onClick={() => { const q = prompt('Draw what?'); q && ai('diagram', q); }}>Diagram</button>
      <button onClick={() => ai('summary')}>Summary</button><button onClick={() => ai('critique')}>Critique</button>
      <button onClick={() => template(['Went well', 'To improve', 'Actions'])}>Retro</button>
      <button onClick={() => template(['Discover', 'Sign up', 'Use', 'Return'])}>Journey</button>
      <button onClick={voice}>{listening ? 'Listening...' : 'Voice note'}</button>
      <button onClick={() => call(base + '/versions', token, {}).then(() => alert('Saved'))}>Save version</button></>}
    {job && <p>AI: {job.status} {job.error} </p>}
    {canEdit && latest._id && <button onClick={() => call(`${base}/ai/${latest._id}/undo`, token, {}).then(() => { setLatest({}); setJob(null); })}>Undo last AI change ({latest.kind})</button>}
    <button onClick={() => call(base + '/versions', token).then(setVersions)}>History</button>
    {versions?.map(v => <div key={v._id}>{new Date(v.at).toLocaleString()} {canEdit && <button onClick={() => call(`${base}/versions/${v._id}/restore`, token, {})}>Restore</button>}</div>)}
    <div>Export {['png', 'svg', 'pdf'].map(k => <button key={k} onClick={() => exportBoard(objects, k)}>{k}</button>)}</div>
    <h4>Comments</h4>
    {unread.length > 0 && <div role="status"><b>{unread.length} new mention(s)</b>{unread.map(c => <div key={c._id}>{c.by}: {c.text}</div>)}<button onClick={() => { const n = seen + unread.length; setSeen(n); localStorage.setItem('seen' + id, n); }}>Mark read</button></div>}
    {comments.map(c => <p key={c._id}>{c.parent ? '↳ ' : ''}<b>{c.by}</b>: {c.text} {role !== 'viewer' && <button onClick={() => { const text = prompt('Reply'); text && call(base + '/comments', token, { oid: c.oid, parent: c.parent || c._id, text }).then(loadComments); }}>Reply</button>}</p>)}
    {role !== 'viewer' && <button disabled={sel.length !== 1} onClick={() => { const text = prompt('Comment (@email mentions)'); text && call(base + '/comments', token, { oid: sel[0], text }).then(loadComments); }}>Comment on selection</button>}
  </aside>;
}
