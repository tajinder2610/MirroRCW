import React, { useEffect, useState } from 'react';

export const call = async (url, token, body) => {
  const r = await fetch(url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: body && JSON.stringify(body) });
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

export function Tools({ id, token, canEdit, role, name, sel, objects, addMany, onMarked, center }) {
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
  const unread = comments.filter(c => c.mentions.includes(name)).slice(seen);
  return <aside style={{ position: 'fixed', right: 12, bottom: 12, zIndex: 2, width: 280, maxHeight: '60vh', overflow: 'auto', background: '#fff', padding: 8, border: '1px solid #cbd5e1', borderRadius: 8 }}>
    {canEdit && <>
      <button disabled={!sel.length} onClick={() => ai('cluster')}>Cluster</button>
      <button onClick={() => { const q = prompt('Draw what?'); q && ai('diagram', q); }}>Diagram</button>
      <button onClick={() => ai('summary')}>Summary</button><button onClick={() => ai('critique')}>Critique</button>
      <button onClick={() => call(base + '/versions', token, {}).then(() => alert('Saved'))}>Save version</button></>}
    {job && <p>AI: {job.status} {job.error} </p>}
    {canEdit && latest._id && <button onClick={() => call(`${base}/ai/${latest._id}/undo`, token, {}).then(() => { setLatest({}); setJob(null); })}>Undo last AI change ({latest.kind})</button>}
    <button onClick={() => call(base + '/versions', token).then(setVersions)}>History</button>
    {versions?.map(v => <div key={v._id}>{new Date(v.at).toLocaleString()} {canEdit && <button onClick={() => call(`${base}/versions/${v._id}/restore`, token, {})}>Restore</button>}</div>)}
    <h4>Comments</h4>
    {unread.length > 0 && <div role="status"><b>{unread.length} new mention(s)</b>{unread.map(c => <div key={c._id}>{c.by}: {c.text}</div>)}<button onClick={() => { const n = seen + unread.length; setSeen(n); localStorage.setItem('seen' + id, n); }}>Mark read</button></div>}
    {comments.map(c => <p key={c._id}>{c.parent ? '↳ ' : ''}<b>{c.by}</b>: {c.text} {role !== 'viewer' && <button onClick={() => { const text = prompt('Reply'); text && call(base + '/comments', token, { oid: c.oid, parent: c.parent || c._id, text }).then(loadComments); }}>Reply</button>}</p>)}
    {role !== 'viewer' && <button disabled={sel.length !== 1} onClick={() => { const text = prompt('Comment (@email mentions)'); text && call(base + '/comments', token, { oid: sel[0], text }).then(loadComments); }}>Comment on selection</button>}
  </aside>;
}
