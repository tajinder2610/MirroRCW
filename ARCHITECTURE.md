# Architecture

## Overview

Mirro separates concerns into modules that can run as one process (free hosting) or as separate services (`server.js` for API and sync, `worker.js` for AI).

```mermaid
flowchart LR
  subgraph Browser
    C["React and Konva canvas"]
    L[("IndexedDB")]
  end
  C <-->|"Yjs updates over WebSocket /ws"| S
  C -->|"REST /api"| S
  C --- L
  subgraph Server
    S["API and sync server: Express and Hocuspocus"]
    W["AI worker: BullMQ"]
  end
  S --> M[("MongoDB")]
  S -->|"jobs"| R[("Redis")]
  R --> W
  W -->|"Yjs client edit"| S
  W --> G["Gemini API"]
  S <-->|"pub/sub between instances"| R
```

| Component | Responsibility |
|---|---|
| Web client | Canvas rendering, local undo, presence, offline cache, tools panel |
| API | Registration, login, workspaces, boards, roles, share links, comments, versions, AI jobs, evaluation hooks |
| Sync server | Hocuspocus WebSocket server holding the Yjs document per board, role enforcement, persistence |
| Persistence | MongoDB: snapshots plus incremental updates |
| AI worker | Takes queued jobs, calls Gemini, writes results to the board |

## Data model

**MongoDB collections**

| Collection | Fields | Purpose |
|---|---|---|
| `users` | `email`, `username`, `salt`, `hash` | Accounts, display usernames and passwords hashed with scrypt; older accounts may not have a username |
| `workspaces` | `name`, `members[{email, role}]` | Membership and workspace role |
| `boards` | `_id`, `owner` or `ws`, `name` | Board registry |
| `updates` | `doc`, `data` | Incremental Yjs updates, batched about once per second |
| `snapshots` | `_id` (board), `data`, `at` | Compacted full document state |
| `versions` | `board`, `objects`, `at` | Restorable history |
| `comments` | `board`, `oid`, `parent`, `text`, `by`, `mentions` | Threads and mentions |
| `jobs` | `board`, `kind`, `status`, `created`, `before`, `at` | AI job state and the undo record |

**Board document (Yjs).** One `Y.Map` named `objects` maps an object id to a nested `Y.Map` of fields: `type`, `x`, `y`, `w`, `h`, `text`, plus `from` and `to` for connectors.

**Tokens.** Board tokens are signed JWTs with `{b: boardId, role, name}`. The role in the token is checked by the server on every REST call and every WebSocket connection. Account tokens carry `{uid, name}` and open boards through workspace membership.

## Permissions

| Action | Owner | Editor | Commenter | Viewer |
|---|---|---|---|---|
| Read board | Yes | Yes | Yes | Yes |
| Edit objects | Yes | Yes | No | No |
| Comment | Yes | Yes | Yes | No |
| Save and restore versions, run AI | Yes | Yes | No | No |
| Create share links | Yes | No | No | No |
| Delete a workspace or its boards | Yes | No | No | No |

On WebSocket connections, anyone who is not an owner or editor gets a read-only connection, so the server drops their edits.

## Conflict resolution

Boards use Yjs, a CRDT. Edits are merged, never rejected.

- Edits to different objects, or different fields of one object, all survive.
- Two concurrent edits to the same field converge on one value. Yjs picks the winner by an ordering on client IDs, not by clock time, so every replica reaches the same result without coordination. The losing text is overwritten, not combined.
- Deletes and re-adds of an object also converge on every replica.

## Persistence

1. Every change on a board is received as a Yjs update. The server collects updates in memory and writes them as one merged document to `updates` about once per second.
2. When the board is quiet, Hocuspocus calls the store hook. It writes a full snapshot to `snapshots` and deletes every update older than an `ObjectId` taken before encoding. Updates written while the snapshot is being made are kept, and replaying an update twice is harmless in Yjs.
3. Loading a board applies the snapshot, then the remaining updates in `_id` order.
4. During the store hook, a `versions` entry is added if the newest one is over five minutes old. Users can also save versions manually.
5. Restoring a version replaces the objects map inside the live document with the saved objects, so it is a normal edit that every client receives. A safety copy of the current state is saved first.
6. Owner deletion uses MongoDB transactions to remove boards and their server-side data. Board writes use the board record as a transaction fence, preventing concurrent sync, comment, version, and AI writes from recreating deleted data. MongoDB must support transactions. Server instances disconnect deleted-board sessions; browser-local offline copies are not remotely erased.

## Realtime and offline

- Cursors and names use Yjs awareness, sent over the same connection and not stored.
- Each browser keeps a copy of the document in IndexedDB. Edits made offline are stored locally and merged on reconnect. They survive closing the tab.
- With `REDIS_URL` set, the Hocuspocus Redis extension relays updates between server instances, so users on different instances share a board.

## AI facilitator

```mermaid
sequenceDiagram
  participant U as User
  participant A as API
  participant Q as Queue
  participant W as Worker
  participant G as Gemini
  participant M as MongoDB
  participant D as Board document
  U->>A: POST /api/boards/:id/ai
  A->>Q: add job (status queued)
  A-->>U: job id
  U->>A: poll job status
  Q->>W: run job
  W->>G: prompt asking for JSON
  W->>D: create objects and move notes
  W->>M: save created ids and old positions
  D-->>U: synced to every client
```

- **Async with progress.** The job moves through `queued`, `thinking`, `applying` and `done`. The panel polls once per second.
- **Result lands as a normal CRDT edit.** Created shapes, connectors, frames and moved notes are written into the same Yjs document, so everyone sees them.
- **Undo for everyone.** Each job records the ids it created and the previous position of every note it moved. `POST /api/boards/:id/ai/:job/undo` deletes those objects and restores the positions through the document, which syncs to all users. Any editor can press **Undo last AI change**, not just the person who ran it. AI edits are made on the server and so are not in a browser's own Ctrl+Z history, which is why this separate undo exists.
- **Resilience.** Gemini responses of 429 or 5xx are retried with increasing delays, using a fallback model for the final attempts if configured.
- **Critique** writes comments instead of objects, and clustering moves only the selected notes.

## Performance

The canvas draws only objects inside the viewport plus a margin, so panning stays smooth at 2,000 objects. A board of that size loads from a snapshot plus few updates in one round trip. Measured locally: about 1.2 s from page request to a fully loaded board and 60 FPS panning at default zoom.

## Deployment

The free hosting setup is a single Render web service serving the built client, REST API and WebSocket, with MongoDB Atlas for storage. Everything also runs as separate processes with Redis: `npm start` plus `npm run worker` with `EXTERNAL_WORKER=1`, and several `server.js` instances on different ports.

## Trade-offs and limitations

| Decision | Reason | Consequence |
|---|---|---|
| API, sync and worker share one process by default | Render has no free background workers | A separate worker is supported but not used on free hosting |
| Same-field conflicts pick one winner | Standard Yjs map behaviour | The losing edit is overwritten, not merged |
| AI undo is one button for the latest job | Simple and predictable for all users | Undo restores recorded positions even if notes moved since |
| Comments and AI status are polled | Simpler than another channel | Notices can take a few seconds |
| Notifications appear while the board is open | No email service | No email or push alerts |
| Share links carry a display name | Links carry no verified account identity | Mentions of such names are not verified accounts |
| Versions are full JSON copies | Easy to restore and inspect | Storage grows on large, busy boards |
| Connectors join two chosen points or selected object centres | Keeps rendering simple | No routing around shapes |
| Free-tier hosting | Cost | Cold starts after idle time, small CPU and memory |
