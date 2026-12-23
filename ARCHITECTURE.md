# Architecture

## Overview

Mirro is an Express API with an embedded Yjs sync server, backed by MongoDB.

```mermaid
flowchart LR
  C["Yjs clients"] <-->|"WebSocket /ws"| S["API and sync server: Express and Hocuspocus"]
  C -->|"REST /api"| S
  S --> M[("MongoDB")]
```

| Component | Responsibility |
|---|---|
| API | Registration, login, boards, roles and share links |
| Sync server | Hocuspocus WebSocket server holding the Yjs document per board, role enforcement, persistence |
| Persistence | MongoDB: snapshots plus incremental updates |

## Data model

**MongoDB collections**

| Collection | Fields | Purpose |
|---|---|---|
| `users` | `email`, `salt`, `hash` | Accounts, passwords hashed with scrypt |
| `boards` | `_id`, `owner`, `name` | Board registry |
| `updates` | `doc`, `data` | Incremental Yjs updates, batched about once per second |

**Tokens.** Board tokens are signed JWTs with `{b: boardId, role, name}`. The role in the token is checked by the server on every REST call and every WebSocket connection. Account tokens carry `{uid, name}`.

## Permissions

| Action | Owner | Editor | Commenter | Viewer |
|---|---|---|---|---|
| Read board | Yes | Yes | Yes | Yes |
| Edit objects | Yes | Yes | No | No |
| Create share links | Yes | No | No | No |

On WebSocket connections, anyone who is not an owner or editor gets a read-only connection, so the server drops their edits.

## Conflict resolution

Boards use Yjs, a CRDT. Edits are merged, never rejected.

- Edits to different objects, or different fields of one object, all survive.
- Two concurrent edits to the same field converge on one value. Yjs picks the winner by an ordering on client IDs, not by clock time, so every replica reaches the same result without coordination. The losing text is overwritten, not combined.
- Deletes and re-adds of an object also converge on every replica.

## Persistence

1. Every change on a board is received as a Yjs update. The server collects updates in memory and writes them as one merged document to `updates` about once per second.
2. Loading a board replays the updates in `_id` order.

## Trade-offs and limitations

| Decision | Reason | Consequence |
|---|---|---|
| Same-field conflicts pick one winner | Standard Yjs map behaviour | The losing edit is overwritten, not merged |
