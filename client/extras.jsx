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

