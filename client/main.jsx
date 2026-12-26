import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import * as Y from 'yjs';
import { HocuspocusProvider } from '@hocuspocus/provider';
import { Stage, Layer, Group, Rect, Ellipse, Text, Arrow, Transformer } from 'react-konva';
import { IndexeddbPersistence } from 'y-indexeddb';
import { Home, Tools } from './extras.jsx';
import { apiUrl, WS_URL } from './config.js';

const api = async (url, body, token) => {
  const r = await fetch(apiUrl(url), { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body) });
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
      location.hash = 'home=' + token; location.reload();
    } catch (e) { setError(e.message); }
  };
  return <main><h1>Mirro</h1>
    <input placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} />
    <input type="password" placeholder="Password" value={password} onChange={e => setPassword(e.target.value)} />
    <button onClick={() => go('/api/login')}>Log in </button>
    <button onClick={() => go('/api/register')}>Register </button>
    <p role="alert">{error}</p></main>;
}

function Board({ id, token }) {
  const { role, name } = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  const canEdit = role === 'owner' || role === 'editor';
  const [s, setS] = useState(null), [objects, setObjects] = useState([]), [peers, setPeers] = useState([]), [sel, setSel] = useState([]);
  const [marked, setMarked] = useState([]);
  const [view, setView] = useState({ x: 0, y: 0, scale: 1 });
  useEffect(() => {
    const doc = new Y.Doc(), map = doc.getMap('objects');
    const provider = new HocuspocusProvider({ url: WS_URL, name: id, document: doc, token,
      onAwarenessChange: ({ states }) => setPeers(states) });
    const local = new IndexeddbPersistence(id, doc);
    const undo = new Y.UndoManager(map, { trackedOrigins: new Set(['me']) });
    map.observeDeep(() => setObjects([...map].map(([k, o]) => ({ id: k, ...o.toJSON() }))));
    setS({ doc, map, provider, undo });
    return () => { provider.destroy(); local.destroy(); doc.destroy(); };
  }, []);
  const tr = React.useRef();
  useEffect(() => { const t = tr.current; if (t) t.nodes(sel.map(i => t.getStage().findOne('#' + i)).filter(Boolean)); }, [sel, objects]);
  if (!s) return null;
  const by = Object.fromEntries(objects.map(o => [o.id, o]));
  const pick = (e, i) => setSel(e.evt.shiftKey ? [...sel, i] : [i]);
  const ends = o => { const a = by[o.from], b = by[o.to]; return a && b ? [a.x + a.w / 2 - o.x, a.y + a.h / 2 - o.y, b.x + b.w / 2 - o.x, b.y + b.h / 2 - o.y] : [0, 0, o.w, o.h]; };
  const addMany = list => edit(() => list.forEach(o => s.map.set(crypto.randomUUID(), new Y.Map(Object.entries(o)))));
  const edit = fn => canEdit && s.doc.transact(fn, 'me');
  const patch = (oid, v) => edit(() => Object.entries(v).forEach(([k, x]) => s.map.get(oid)?.set(k, x)));
  const world = stage => stage.getRelativePointerPosition();
  const add = type => edit(() => s.map.set(crypto.randomUUID(), new Y.Map(Object.entries({ type, text: type === 'sticky' || type === 'text' ? 'Double-click to edit' : '',
    x: (innerWidth / 2 - view.x) / view.scale, y: (innerHeight / 2 - view.y) / view.scale, w: type === 'frame' ? 480 : 160, h: type === 'frame' ? 320 : 120 }))));
  const zoom = e => {
    e.evt.preventDefault();
    const p = e.target.getStage().getPointerPosition(), w = world(e.target.getStage());
    const scale = Math.min(4, Math.max(0.1, view.scale * (e.evt.deltaY < 0 ? 1.1 : 0.9)));
    setView({ scale, x: p.x - w.x * scale, y: p.y - w.y * scale });
  };
  const visible = o => (o.x + o.w) * view.scale + view.x > -200 && o.x * view.scale + view.x < innerWidth + 200 && (o.y + o.h) * view.scale + view.y > -200 && o.y * view.scale + view.y < innerHeight + 200;
  const share = async r => prompt(r + ' link', link(id, (await api(`/api/boards/${id}/share`, { role: r }, token)).token));
  return <>
    <nav>
      {canEdit && <>{['sticky', 'rect', 'ellipse', 'text', 'frame', 'connector'].map(t => <button key={t} onClick={() => add(t)}>{t}</button>)}
        <button onClick={() => s.undo.undo()}>Undo</button><button onClick={() => s.undo.redo()}>Redo</button>
        <button disabled={!sel.length} onClick={() => { edit(() => sel.forEach(i => s.map.delete(i))); setSel([]); }}>Delete</button>
        <button disabled={sel.length !== 2} onClick={() => addMany([{ type: 'connector', from: sel[0], to: sel[1], x: 0, y: 0, w: 0, h: 0, text: '' }])}>Connect</button></>}
      {role === 'owner' && ['editor', 'commenter', 'viewer'].map(r => <button key={r} onClick={() => share(r)}>Share: {r}</button>)}
      <button onClick={async () => { const n = prompt('Your name', name); if (n) { location.hash = `board=${id}&token=${(await api(`/api/boards/${id}/name`, { name: n }, token)).token}`; location.reload(); } }}>{name}</button>
      <span>{role}, {peers.length} online, {objects.length} objects</span>
    </nav>
    <Stage width={innerWidth} height={innerHeight} x={view.x} y={view.y} scaleX={view.scale} scaleY={view.scale} draggable onWheel={zoom}
      onDragMove={e => e.target === e.target.getStage() && setView({ ...view, x: e.target.x(), y: e.target.y() })}
      onDragEnd={e => e.target === e.target.getStage() && setView({ ...view, x: e.target.x(), y: e.target.y() })}
      onMouseMove={e => s.provider.setAwarenessField('cursor', { ...world(e.target.getStage()), name })}>
      <Layer>
        {objects.filter(o => o.type === 'connector' || visible(o)).map(o => <Group key={o.id} x={o.x} y={o.y} draggable={canEdit} id={o.id} onClick={e => pick(e, o.id)} onTap={e => pick(e, o.id)}
          onTransformEnd={e => { const n = e.target, v = { x: n.x(), y: n.y(), w: Math.max(30, o.w * n.scaleX()), h: Math.max(30, o.h * n.scaleY()) }; n.scale({ x: 1, y: 1 }); patch(o.id, v); }}
          onDragEnd={e => patch(o.id, { x: e.target.x(), y: e.target.y() })}
          onDblClick={() => { if (!canEdit) return; const t = prompt('Text', o.text); if (t !== null) patch(o.id, { text: t }); }}>
          {o.type === 'connector' ? <Arrow points={ends(o)} stroke="#172033" fill="#172033" hitStrokeWidth={12} />
            : o.type === 'ellipse' ? <Ellipse x={o.w / 2} y={o.h / 2} radiusX={o.w / 2} radiusY={o.h / 2} fill="#fff" stroke="#334155" />
            : <Rect width={o.w} height={o.h} fill={o.type === 'sticky' ? '#ffe27a' : o.type === 'text' || o.type === 'frame' ? 'rgba(0,0,0,0)' : '#fff'} stroke={o.type === 'rect' || o.type === 'frame' ? '#334155' : undefined} />}
          <Text text={o.text} width={o.w} padding={10} fontSize={16} />
          {marked.includes(o.id) && <Text text="💬" x={o.w - 22} y={4} fontSize={16} />}
          {sel.includes(o.id) && <Rect width={o.w} height={o.h} stroke="#2563eb" dash={[6, 4]} listening={false} />}
        </Group>)}
        {peers.filter(p => p.cursor && p.clientId !== s.doc.clientID).map(p => <Text key={p.clientId} x={p.cursor.x} y={p.cursor.y} text={'▲ ' + p.cursor.name} fill="#2563eb" listening={false} />)}
        {canEdit && <Transformer ref={tr} rotateEnabled={false} />}
      </Layer>
    </Stage>
    <Tools id={id} token={token} canEdit={canEdit} role={role} name={name} sel={sel} objects={objects} addMany={addMany} onMarked={setMarked} center={{ x: (innerWidth / 2 - view.x) / view.scale - 80, y: (innerHeight / 2 - view.y) / view.scale - 60 }} /></>;
}

const q = new URLSearchParams(location.hash.slice(1));
createRoot(document.getElementById('root')).render(q.get('token') ? <Board id={q.get('board')} token={q.get('token')} /> : q.get('home') ? <Home token={q.get('home')} /> : <Login />);
