import React, { useEffect, useState } from 'react';
import { apiUrl } from './config.js';
import { orderComments } from './comment-threads.js';
import { connectorEndpoints, connectorLabelBounds } from './board-geometry.js';
import { layoutShapeText } from './shape-text.js';

export const call = async (url, token, body, method = body ? 'POST' : 'GET') => {
  const r = await fetch(apiUrl(url), { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: body && JSON.stringify(body) });
  const d = await r.json();
  if (!r.ok) {
    alert(d.error);
    const error = new Error(d.error);
    error.status = r.status;
    throw error;
  }
  return d;
};

export function AccountNavbar({ token, onLogout, board = false }) {
  const username = React.useMemo(() => {
    if (!token) return null;
    try {
      const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const bytes = Uint8Array.from(atob(payload), c => c.charCodeAt(0));
      const account = JSON.parse(new TextDecoder().decode(bytes));
      const name = account.username || account.name;
      if (typeof name !== 'string' || !name) throw new Error('Missing account name');
      return name;
    } catch (error) {
      console.error('Unable to read account details');
      return 'Account details unavailable';
    }
  }, [token]);
  return <nav className={`account-nav${board ? ' board-account-nav' : ''}`} aria-label="Account">
    <a className="account-brand" href="#" aria-label="Go to workspaces">MIRRO</a>
    <div className="account-actions">
      {username && <span className="account-username" title={username}>{username}</span>}
      <button className="secondary-button" onClick={onLogout}>Log out</button>
    </div>
  </nav>;
}

export function Home({ token, onLogout }) {
  const [list, setList] = useState([]), [deleting, setDeleting] = useState(false);
  const load = () => call('/api/workspaces', token).then(setList).catch(error => {
    if (error.status !== 401) throw error;
    sessionStorage.removeItem('mirroHomeToken');
    history.replaceState(null, '', location.pathname + location.search);
    location.reload();
  });
  useEffect(() => { load(); }, []);
  const post = (u, b) => call(u, token, b).then(load);
  const remove = async (url, message) => {
    if (!confirm(message)) return;
    setDeleting(true);
    try { await call(url, token, undefined, 'DELETE'); await load(); }
    finally { setDeleting(false); }
  };
  return <main className="home-page">
    <AccountNavbar token={token} onLogout={onLogout} />
    <div className="home-shell">
      <header className="home-heading">
        <h1>Workspaces</h1>
        <div className="home-controls">
          <button className="primary-button" onClick={() => { const name = prompt('Workspace name'); name && post('/api/workspaces', { name }); }}>+ New workspace</button>
        </div>
      </header>
      <div className="workspace-grid">
        {list.map(w => <section className="workspace-card" key={w._id}>
          <h3>{w.name}</h3>
          <div className="board-grid">
            {w.boards.map(b => <div className="board-row" key={b._id}>
              <button className="board-button" onClick={async () => { const t = await call(`/api/boards/${b._id}/open`, token, {}); location.hash = `board=${b._id}&token=${t.token}`; location.reload(); }}>
                {b.name}
              </button>
              {w.role === 'owner' && <button className="delete-button" aria-label={`Delete board ${b.name}`} disabled={deleting} onClick={() => remove(`/api/workspaces/${w._id}/boards/${b._id}`, `Permanently delete board "${b.name}" and all its contents? This cannot be undone.`)}>Delete</button>}
            </div>)}
          </div>
          <div className="workspace-actions">
            <button onClick={() => { const name = prompt('Board name'); name && post(`/api/workspaces/${w._id}/boards`, { name }); }}>+ New board</button>
            <button onClick={() => { const email = prompt('Member email'); email && post(`/api/workspaces/${w._id}/members`, { email, role: prompt('editor, commenter or viewer', 'editor') }); }}>Invite member</button>
            {w.role === 'owner' && <button className="delete-button" aria-label={`Delete workspace ${w.name}`} title="Delete workspace" disabled={deleting} onClick={() => remove(`/api/workspaces/${w._id}`, `Permanently delete workspace "${w.name}" and all its boards and contents? This cannot be undone.`)}>
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l.8 12a2 2 0 0 0 2 1.9h6.4a2 2 0 0 0 2-1.9L18 7M10 11v5M14 11v5" />
              </svg>
            </button>}
          </div>
        </section>)}
      </div>
    </div>
  </main>;
}

function exportBoard(objects, kind) {
  const by = Object.fromEntries(objects.map(o => [o.id, o]));
  const bounds = objects.flatMap(o => {
    if (o.type !== 'connector') return [[o.x, o.y, o.x + o.w, o.y + o.h]];
    const points = connectorEndpoints(o, by), label = connectorLabelBounds(points);
    return o.text ? [points, [label.x, label.y, label.x + label.w, label.y + label.h]] : [points];
  });
  const x = Math.min(0, ...bounds.flatMap(b => [b[0], b[2]])) - 20, y = Math.min(0, ...bounds.flatMap(b => [b[1], b[3]])) - 20;
  const w = Math.max(400, ...bounds.flatMap(b => [b[0], b[2]])) - x + 20, h = Math.max(300, ...bounds.flatMap(b => [b[1], b[3]])) - y + 20;
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const text = (value, type, box) => {
    const layout = layoutShapeText({ type, w: box.w, h: box.h, text: value }), lineHeight = layout.fontSize * 1.2;
    return layout.lines.map((line, i) => `<text x="${box.x + box.w / 2}" y="${box.y + layout.y + (layout.height - layout.lines.length * lineHeight) / 2 + (i + .5) * lineHeight}" font-family="Arial" font-size="${layout.fontSize}" text-anchor="middle" dominant-baseline="middle" xml:space="preserve">${esc(line)}</text>`).join('');
  };
  const body = objects.map(o => {
    if (o.type === 'connector') {
      const p = connectorEndpoints(o, by);
      return `<line x1="${p[0]}" y1="${p[1]}" x2="${p[2]}" y2="${p[3]}" stroke="#172033" marker-end="url(#arrowhead)"/>` + (o.text ? text(o.text, 'text', connectorLabelBounds(p)) : '');
    }
    const fill = o.type === 'sticky' ? '#ffe27a' : o.type === 'rect' || o.type === 'ellipse' ? '#fff' : 'none', stroke = o.type === 'text' || o.type === 'sticky' ? 'none' : '#334155';
    const shape = o.type === 'ellipse' ? `<ellipse cx="${o.x + o.w / 2}" cy="${o.y + o.h / 2}" rx="${o.w / 2}" ry="${o.h / 2}" fill="${fill}" stroke="${stroke}"/>` : `<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" fill="${fill}" stroke="${stroke}"/>`;
    return shape + text(o.text, o.type, o);
  }).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}"><defs><marker id="arrowhead" markerWidth="10" markerHeight="10" refX="10" refY="5" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0 L10 5 L0 10 Z" fill="#172033"/></marker></defs>${body}</svg>`;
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
  const orderedComments = orderComments(comments);
  return <aside className="tools-panel" aria-label="Board tools">
    <h2 className="tools-title">Board tools</h2>
    {canEdit && <>
      <section className="tools-section">
        <h3>AI facilitator</h3>
        <div className="tools-grid">
          <button disabled={!sel.length} onClick={() => ai('cluster')}>Cluster</button>
          <button onClick={() => { const q = prompt('Draw what?'); q && ai('diagram', q); }}>Diagram</button>
          <button onClick={() => ai('summary')}>Summary</button>
          <button onClick={() => ai('critique')}>Critique</button>
          {latest._id && <button className="tools-wide" onClick={() => call(`${base}/ai/${latest._id}/undo`, token, {}).then(() => { setLatest({}); setJob(null); })}>Undo last AI change ({latest.kind})</button>}
        </div>
        {job && <p className="tools-status" role="status">AI: {job.status} {job.error}</p>}
      </section>
      <section className="tools-section">
        <h3>Templates &amp; notes</h3>
        <div className="tools-grid">
          <button onClick={() => template(['Went well', 'To improve', 'Actions'])}>Retro</button>
          <button onClick={() => template(['Discover', 'Sign up', 'Use', 'Return'])}>Journey</button>
          <button className="tools-wide" onClick={voice}>{listening ? 'Listening...' : 'Voice note'}</button>
        </div>
      </section>
    </>}
    <section className="tools-section">
      <h3>Versions</h3>
      <div className="tools-grid">
        {canEdit && <button onClick={() => call(base + '/versions', token, {}).then(() => alert('Saved'))}>Save version</button>}
        <button onClick={() => call(base + '/versions', token).then(setVersions)}>History</button>
      </div>
      {versions?.map(v => <div className="tools-version" key={v._id}><span>{new Date(v.at).toLocaleString()}</span> {canEdit && <button onClick={() => call(`${base}/versions/${v._id}/restore`, token, {})}>Restore</button>}</div>)}
    </section>
    <section className="tools-section">
      <h3>Export</h3>
      <div className="tools-grid tools-export">{['png', 'svg', 'pdf'].map(k => <button key={k} onClick={() => exportBoard(objects, k)}>{k}</button>)}</div>
    </section>
    <section className="tools-section">
      <h3>Comments</h3>
      {unread.length > 0 && <div className="tools-mentions" role="status"><b>{unread.length} new mention(s)</b>{unread.map(c => <div key={c._id}>{c.by}: {c.text}</div>)}<button onClick={() => { const n = seen + unread.length; setSeen(n); localStorage.setItem('seen' + id, n); }}>Mark read</button></div>}
      {orderedComments.map(({ comment: c, depth }) => <article className={`tools-comment${depth ? ' tools-comment-reply' : ''}`} key={c._id} style={{ marginLeft: Math.min(depth, 2) * 12 }}>
        <b>{c.by}</b>
        <p>{c.text}</p>
        {role !== 'viewer' && <button className="tools-reply-button" onClick={() => { const text = prompt('Reply'); text && call(base + '/comments', token, { oid: c.oid, parent: c._id, text }).then(loadComments); }}>Reply</button>}
      </article>)}
      {role !== 'viewer' && <button className="tools-comment-button" disabled={sel.length !== 1} onClick={() => { const text = prompt('Comment (@email mentions)'); text && call(base + '/comments', token, { oid: sel[0], text }).then(loadComments); }}>Comment on selection</button>}
    </section>
  </aside>;
}
