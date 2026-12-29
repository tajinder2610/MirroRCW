import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import * as Y from 'yjs';
import { HocuspocusProvider } from '@hocuspocus/provider';
import { Stage, Layer, Group, Rect, Ellipse, Circle, Text, Arrow, Transformer } from 'react-konva';
import { IndexeddbPersistence } from 'y-indexeddb';
import { AccountNavbar, Home, Tools } from './extras.jsx';
import { apiUrl, WS_URL } from './config.js';
import { connectorEndpoints, connectorLabelBounds } from './board-geometry.js';
import { layoutShapeText } from './shape-text.js';

const api = async (url, body, token) => {
  const r = await fetch(apiUrl(url), { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body) });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error);
  return d;
};
const link = (b, t) => `${location.origin}/#board=${b}&token=${t}`;

function Login() {
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [username, setUsername] = useState(''), [error, setError] = useState('');
  const [registering, setRegistering] = useState(false);
  const go = async e => {
    e.preventDefault();
    if (registering && !username.trim()) { setError('Username is required'); return; }
    try {
      const { token } = await api(registering ? '/api/register' : '/api/login', { email, password, ...(registering && { username: username.trim() }) });
      sessionStorage.setItem('mirroHomeToken', token);
      location.hash = 'home=' + token; location.reload();
    } catch (e) { setError(e.message); }
  };
  return <main className="auth-page">
    <section className="auth-card" aria-labelledby="login-title">
      <div className="auth-brand">
        <h1 className="brand-mark" id="login-title">MIRRO</h1>
      </div>
      <form className="auth-form" onSubmit={go}>
        {registering && <div className="field"><label htmlFor="username">Username</label>
          <input id="username" type="text" autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} placeholder="Username" required /></div>}
        <div className="field"><label htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="Email" required /></div>
        <div className="field"><label htmlFor="password">Password</label>
          <input id="password" type="password" autoComplete={registering ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)} placeholder="Password" required /></div>
        <button className="primary-button" type="submit">{registering ? 'Register' : 'Log in'}</button>
        <button className="secondary-button" type="button" onClick={() => { setRegistering(!registering); setError(''); }}>{registering ? 'Log in' : 'Register'}</button>
        <p className="auth-message" role="alert">{error}</p>
      </form>
    </section>
  </main>;
}

function TextEditor({ initialText, onSave, onCancel }) {
  const [text, setText] = useState(initialText), [error, setError] = useState('');
  const dialog = React.useRef();
  useEffect(() => {
    if (!dialog.current.open) dialog.current.showModal();
  }, []);
  return <dialog ref={dialog} className="text-editor-dialog" aria-labelledby="text-editor-title" onClose={onCancel}
    onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); onCancel(); } }}>
    <form className="text-editor-form" onSubmit={e => { e.preventDefault(); if (!onSave(text)) setError('This object is no longer available.'); }}>
      <h2 id="text-editor-title">Edit</h2>
      <textarea aria-label="Text" value={text} onChange={e => setText(e.target.value)} autoFocus />
      {error && <p className="text-editor-error" role="alert">{error}</p>}
      <div className="text-editor-actions">
        <button type="button" className="secondary-button" onClick={onCancel}>Cancel</button>
        <button type="submit" className="primary-button">Save</button>
      </div>
    </form>
  </dialog>;
}

function BoardToolbarButton({ children, ...props }) {
  return <button {...props} data-label={children}>{children}</button>;
}

const ShapeText = React.memo(function ShapeText({ type, width, height, text }) {
  const layout = layoutShapeText({ type, w: width, h: height, text });
  return <Text x={layout.x} y={layout.y} width={layout.width} height={layout.height} text={layout.lines.join('\n')}
    padding={layout.padding} fontFamily="Arial" fontSize={layout.fontSize} lineHeight={1.2} align="center" verticalAlign="middle" wrap="none" />;
});

function ConnectorText({ object, objectsById }) {
  const bounds = connectorLabelBounds(connectorEndpoints(object, objectsById));
  return <Group x={bounds.x - object.x} y={bounds.y - object.y}>
    <ShapeText type="text" width={bounds.w} height={bounds.h} text={object.text} />
  </Group>;
}

function BoardToolbar({ children }) {
  const frame = React.useRef(), content = React.useRef();
  const [layout, setLayout] = useState(null);
  React.useLayoutEffect(() => {
    const update = () => {
      const width = frame.current.clientWidth;
      const contentWidth = parseFloat(getComputedStyle(content.current).width);
      if (!width || !contentWidth) return;
      const next = { scale: Math.min(1, width / contentWidth), height: content.current.offsetHeight };
      setLayout(current => current?.scale === next.scale && current?.height === next.height ? current : next);
    };
    const observer = new ResizeObserver(update);
    observer.observe(frame.current);
    observer.observe(content.current);
    update();
    return () => observer.disconnect();
  }, []);
  return <nav className="board-nav" aria-label="Board toolbar">
    <div className="board-nav-frame" ref={frame} style={layout ? { height: layout.height * layout.scale } : undefined}>
      <div className="board-nav-content" ref={content} style={layout ? { transform: `scale(${layout.scale})` } : undefined}>{children}</div>
    </div>
  </nav>;
}

function Board({ id, token, accountToken, onLogout }) {
  const { role, name } = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  const canEdit = role === 'owner' || role === 'editor';
  const [s, setS] = useState(null), [objects, setObjects] = useState([]), [peers, setPeers] = useState([]), [sel, setSel] = useState([]);
  const [marked, setMarked] = useState([]);
  const [editing, setEditing] = useState(null);
  const [connectorDraft, setConnectorDraft] = useState(null);
  const [unavailable, setUnavailable] = useState(false);
  const [view, setView] = useState({ x: 0, y: 0, scale: 1 });
  useEffect(() => {
    const doc = new Y.Doc(), map = doc.getMap('objects');
    const provider = new HocuspocusProvider({ url: WS_URL, name: id, document: doc, token,
      onAwarenessChange: ({ states }) => setPeers(states),
      onAuthenticationFailed: () => { provider.disconnect(); setUnavailable(true); } });
    const local = new IndexeddbPersistence(id, doc);
    const undo = new Y.UndoManager(map, { trackedOrigins: new Set(['me']) });
    map.observeDeep(() => {
      setObjects([...map].map(([k, o]) => ({ id: k, ...o.toJSON() })));
      setSel(current => current.filter(i => map.has(i)));
    });
    setS({ doc, map, provider, undo });
    return () => { provider.destroy(); local.destroy(); doc.destroy(); };
  }, []);
  const tr = React.useRef();
  useEffect(() => { const t = tr.current; if (t) t.nodes(sel.map(i => t.getStage().findOne('#' + i)).filter(Boolean)); }, [sel, objects, connectorDraft]);
  const deleteSelected = React.useCallback(() => {
    if (!s || !canEdit || !sel.length) return;
    s.doc.transact(() => sel.forEach(i => s.map.delete(i)), 'me');
    setSel([]);
  }, [s, canEdit, sel]);
  useEffect(() => {
    const onKeyDown = e => {
      if (e.defaultPrevented || editing || !s || !canEdit) return;
      const target = e.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, [role="textbox"]'))) return;
      if (e.key === 'Escape' && connectorDraft) {
        e.preventDefault();
        setConnectorDraft(null);
      } else if (e.key === 'Delete' && !e.ctrlKey && !e.metaKey && !e.altKey && sel.length) {
        e.preventDefault();
        deleteSelected();
      } else if (e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        s.undo.undo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleteSelected, editing, canEdit, s, sel.length, connectorDraft]);
  if (unavailable) return <><AccountNavbar token={accountToken} onLogout={onLogout} board /><main className="auth-page"><section className="auth-card">
    <h1>Board unavailable</h1><p>This board may have been deleted, or your access may have expired.</p>
    <button className="primary-button" onClick={() => { location.hash = ''; }}>Back to workspaces</button>
  </section></main></>;
  if (!s) return null;
  const by = Object.fromEntries(objects.map(o => [o.id, o]));
  const pick = (e, i) => setSel(e.evt.shiftKey ? [...sel, i] : [i]);
  const ends = o => connectorEndpoints(o, by).map((value, i) => value - (i % 2 ? o.y : o.x));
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
  const boardClick = e => {
    const stage = e.target.getStage();
    if (!connectorDraft) {
      if (e.target === stage) setSel([]);
      return;
    }
    if (e.evt.type.startsWith('touch') && e.evt.cancelable) e.evt.preventDefault();
    const point = world(stage);
    if (!connectorDraft.start) {
      setConnectorDraft({ start: point });
    } else if (point.x === connectorDraft.start.x && point.y === connectorDraft.start.y) {
      setConnectorDraft({ ...connectorDraft, error: 'Choose a different endpoint.' });
    } else {
      addMany([{ type: 'connector', x: connectorDraft.start.x, y: connectorDraft.start.y,
        w: point.x - connectorDraft.start.x, h: point.y - connectorDraft.start.y, text: '' }]);
      setConnectorDraft(null);
    }
  };
  const capitalise = value => value[0].toUpperCase() + value.slice(1);
  return <>
    <AccountNavbar token={accountToken} onLogout={onLogout} board />
    <div className="board-panels">
      <BoardToolbar>
        {canEdit && <>{['sticky', 'rect', 'ellipse', 'text', 'frame', 'connector'].map(t => <BoardToolbarButton key={t} aria-pressed={t === 'connector' ? !!connectorDraft : undefined} onClick={() => {
          if (t === 'connector') { setSel([]); setConnectorDraft(connectorDraft ? null : { start: null }); }
          else { setConnectorDraft(null); add(t); }
        }}>{t === 'rect' ? 'Rectangle' : capitalise(t)}</BoardToolbarButton>)}
          <BoardToolbarButton onClick={() => s.undo.undo()}>Undo</BoardToolbarButton><BoardToolbarButton onClick={() => s.undo.redo()}>Redo</BoardToolbarButton>
          <BoardToolbarButton disabled={!sel.length} onClick={deleteSelected}>Delete</BoardToolbarButton>
          <BoardToolbarButton disabled={sel.length !== 2} onClick={() => addMany([{ type: 'connector', from: sel[0], to: sel[1], x: 0, y: 0, w: 0, h: 0, text: '' }])}>Connect</BoardToolbarButton></>}
        {role === 'owner' && ['editor', 'commenter', 'viewer'].map(r => <BoardToolbarButton key={r} onClick={() => share(r)}>{'Share: ' + capitalise(r)}</BoardToolbarButton>)}
        <span>{capitalise(role)}, {peers.length} Online, {objects.length} Objects</span>
      </BoardToolbar>
      {connectorDraft && <div className="connector-hint" role="status">{connectorDraft.error || (connectorDraft.start ? 'Choose the connector endpoint.' : 'Choose the connector starting point.')} Press Escape to cancel.</div>}
      <Tools id={id} token={token} canEdit={canEdit} role={role} name={name} sel={sel} objects={objects} addMany={addMany} onMarked={setMarked} center={{ x: (innerWidth / 2 - view.x) / view.scale - 80, y: (innerHeight / 2 - view.y) / view.scale - 60 }} />
    </div>
    <Stage width={innerWidth} height={innerHeight} x={view.x} y={view.y} scaleX={view.scale} scaleY={view.scale} draggable={!connectorDraft} onWheel={zoom}
      style={{ cursor: connectorDraft ? 'crosshair' : 'default' }} onClick={boardClick} onTap={boardClick}
      onDragMove={e => e.target === e.target.getStage() && setView({ ...view, x: e.target.x(), y: e.target.y() })}
      onDragEnd={e => e.target === e.target.getStage() && setView({ ...view, x: e.target.x(), y: e.target.y() })}
      onMouseMove={e => s.provider.setAwarenessField('cursor', { ...world(e.target.getStage()), name })}>
      <Layer>
        {objects.filter(o => o.type === 'connector' || visible(o)).map(o => <Group key={o.id} x={o.x} y={o.y} draggable={canEdit && !connectorDraft} id={o.id} onClick={e => { if (!connectorDraft) pick(e, o.id); }} onTap={e => { if (!connectorDraft) pick(e, o.id); }}
          onTransformEnd={e => { const n = e.target, v = { x: n.x(), y: n.y(), w: o.type === 'connector' ? o.w * n.scaleX() : Math.max(30, o.w * n.scaleX()), h: o.type === 'connector' ? o.h * n.scaleY() : Math.max(30, o.h * n.scaleY()) }; n.scale({ x: 1, y: 1 }); patch(o.id, v); }}
          onDragEnd={e => patch(o.id, { x: e.target.x(), y: e.target.y() })}
          onDblClick={() => { if (canEdit && !connectorDraft) setEditing({ id: o.id, text: o.text || '' }); }}>
          {o.type === 'connector' ? <Arrow points={ends(o)} stroke="#172033" fill="#172033" hitStrokeWidth={12} />
            : o.type === 'ellipse' ? <Ellipse x={o.w / 2} y={o.h / 2} radiusX={o.w / 2} radiusY={o.h / 2} fill="#fff" stroke="#334155" />
            : <Rect width={o.w} height={o.h} fill={o.type === 'sticky' ? '#ffe27a' : o.type === 'rect' ? '#fff' : 'rgba(0,0,0,0)'} stroke={o.type === 'rect' || o.type === 'frame' ? '#334155' : undefined} />}
          {o.type === 'connector' ? o.text && <ConnectorText object={o} objectsById={by} />
            : <ShapeText type={o.type} width={o.w} height={o.h} text={o.text} />}
          {marked.includes(o.id) && <Text text="💬" x={o.w - 22} y={4} fontSize={16} />}
          {sel.includes(o.id) && <Rect width={o.w} height={o.h} stroke="#2563eb" dash={[6, 4]} listening={false} />}
        </Group>)}
        {peers.filter(p => p.cursor && p.clientId !== s.doc.clientID).map(p => <Text key={p.clientId} x={p.cursor.x} y={p.cursor.y} text={'▲ ' + p.cursor.name} fill="#2563eb" listening={false} />)}
        {connectorDraft?.start && <Circle x={connectorDraft.start.x} y={connectorDraft.start.y} radius={6 / view.scale} fill="#2563eb" listening={false} />}
        {canEdit && !connectorDraft && <Transformer ref={tr} rotateEnabled={false} />}
      </Layer>
    </Stage>
    {editing && <TextEditor key={editing.id} initialText={editing.text} onCancel={() => setEditing(null)} onSave={text => {
      if (!s.map.has(editing.id)) return false;
      patch(editing.id, { text }); setEditing(null); return true;
    }} />}</>;
}

function App() {
  const [session, setSession] = useState(() => {
    const current = sessionStorage.getItem('mirroSession') || crypto.randomUUID();
    sessionStorage.setItem('mirroSession', current);
    return current;
  });
  const [route, setRoute] = useState(() => ({ hash: location.hash, session: history.state?.mirroSession }));
  useEffect(() => {
    const onNavigation = () => setRoute({ hash: location.hash, session: history.state?.mirroSession });
    window.addEventListener('hashchange', onNavigation);
    window.addEventListener('popstate', onNavigation);
    return () => {
      window.removeEventListener('hashchange', onNavigation);
      window.removeEventListener('popstate', onNavigation);
    };
  }, []);
  useEffect(() => {
    if (!route.session) history.replaceState({ ...history.state, mirroSession: session }, '');
  }, [route, session]);
  const q = new URLSearchParams(route.hash.slice(1));
  const blocked = route.session && route.session !== session;
  const boardToken = blocked ? null : q.get('token'), homeToken = blocked ? null : q.get('home');
  useEffect(() => {
    if (homeToken) sessionStorage.setItem('mirroHomeToken', homeToken);
  }, [homeToken]);
  const logout = () => {
    const nextSession = crypto.randomUUID();
    sessionStorage.removeItem('mirroHomeToken');
    sessionStorage.setItem('mirroSession', nextSession);
    history.replaceState({ ...history.state, mirroSession: nextSession }, '', location.pathname + location.search);
    setSession(nextSession);
    setRoute({ hash: '', session: nextSession });
  };
  const sessionToken = homeToken || sessionStorage.getItem('mirroHomeToken');
  return boardToken ? <Board key={route.hash} id={q.get('board')} token={boardToken} accountToken={sessionToken} onLogout={logout} /> : sessionToken ? <Home key={sessionToken} token={sessionToken} onLogout={logout} /> : <Login />;
}

createRoot(document.getElementById('root')).render(<App />);
