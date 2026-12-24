# Architecture

## Overview

Mirro is an Express API with an embedded Yjs sync server, backed by MongoDB.

```mermaid
flowchart LR
  C["React and Konva canvas"] <-->|"Yjs updates over WebSocket /ws"| S["API and sync server: Express and Hocuspocus"]
  C -->|"REST /api"| S
  C --- L[("IndexedDB")]
  S --> M[("MongoDB")]
```

| Component | Responsibility |
|---|---|
| Web client | Canvas rendering, local undo, presence, offline cache, tools panel |
| API | Registration, login, workspaces, boards, roles, share links, evaluation hooks, versions and comments |
| Sync server | Hocuspocus WebSocket server holding the Yjs document per board, role enforcement, persistence |
| Persistence | MongoDB: snapshots plus incremental updates |

## Data model

**MongoDB collections**

| Collection | Fields | Purpose |
|---|---|---|
| `users` | `email`, `salt`, `hash` | Accounts, passwords hashed with scrypt |
| `workspaces` | `name`, `members[{email, role}]` | Membership and workspace role |
| `boards` | `_id`, `owner` or `ws`, `name` | Board registry |
| `updates` | `doc`, `data` | Incremental Yjs updates, batched about once per second |
| `snapshots` | `_id` (board), `data`, `at` | Compacted full document state |
| `versions` | `board`, `objects`, `at` | Restorable history |
| `comments` | `board`, `oid`, `parent`, `text`, `by`, `mentions` | Threads and mentions |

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

## Realtime and offline

- Cursors and names use Yjs awareness, sent over the same connection and not stored.
- Each browser keeps a copy of the document in IndexedDB. Edits made offline are stored locally and merged on reconnect. They survive closing the tab.

## Performance

The canvas draws only objects inside the viewport plus a margin, so panning stays smooth on large boards.
The canvas draws only objects inside the viewport plus a margin, so panning stays smooth at 2,000 objects. A board of that size loads from a snapshot plus few updates in one round trip. Measured locally: about 1.2 s from page request to a fully loaded board and 60 FPS panning at default zoom.

## Trade-offs and limitations

| Decision | Reason | Consequence |
|---|---|---|
| Same-field conflicts pick one winner | Standard Yjs map behaviour | The losing edit is overwritten, not merged |
| Versions are full JSON copies | Easy to restore and inspect | Storage grows on large, busy boards |
| Connectors join object centres | Keeps rendering simple | No routing around shapes |
