import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import * as Y from 'yjs';
import { HocuspocusProvider } from '@hocuspocus/provider';
import { Stage, Layer, Group, Rect, Ellipse, Text, Arrow } from 'react-konva';


const api = async (url, body, token) => {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body) });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error);
  return d;
};
const link = (b, t) => `${location.origin}/#board=${b}&token=${t}`;

function Login() {
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [error, setError] = useState('');
  const go = async path => {
    try {
      const { token } = await api(path, { email, password });
      const b = await api('/api/boards', {}, token);
      location.href = link(b.board_id, b.token); location.reload();
    } catch (e) { setError(e.message); }
  };
  return <main><h1>Mirro</h1>
    <input placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} />
    <input type="password" placeholder="Password" value={password} onChange={e => setPassword(e.target.value)} />
    <button onClick={() => go('/api/login')}>Log in </button>
    <button onClick={() => go('/api/register')}>Register </button>
    <p role="alert">{error}</p></main>;
}

const q = new URLSearchParams(location.hash.slice(1));
createRoot(document.getElementById('root')).render(<Login />);
