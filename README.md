# Mirro

Mirro is a realtime collaborative whiteboard with an AI facilitator. Teams edit an infinite canvas together without conflicts, keep working offline, and ask an AI to cluster sticky notes, turn text into diagrams and summarise the board.

**Live demo:** `<add your Render URL here after deploying>`
**Stack:** React, Konva, Express, Yjs and Hocuspocus, MongoDB, BullMQ and Redis (optional), Google Gemini.

## Features

| Area | What is included |
|---|---|
| Auth and permissions | Registration and login, workspaces with members, boards, owner-only deletion, four roles enforced on the server, role-scoped share links |
| Canvas | Infinite pan and zoom, sticky notes, rectangles, ellipses, text, frames, free or shape-attached connectors, multiline text editing, select, move, resize, per-user undo and redo |
| Realtime | Yjs CRDT sync, live cursors with names, offline edits stored in the browser and merged on reconnect |
| History | Incremental updates compacted into snapshots, automatic and manual versions, restore for everyone |
| Comments | Threads on objects, `@mentions`, unread-mention notices |
| AI facilitator | Cluster selected stickies, text to diagram, board summary with action items, critique; asynchronous with progress, result synced to all, undoable by any editor |
| Extras | PNG, SVG and PDF export, retro and user-journey templates, voice to sticky note, two-instance scaling over Redis |

## Quick start

Requires Node.js 20.6 or newer and a MongoDB replica set or sharded cluster with transaction support (MongoDB Atlas free tier works).

Workspace owners can permanently delete a board or its entire workspace after confirmation. Deletion removes server-side board content, comments, history, and AI jobs, and disconnects active collaborators. Previously saved offline copies in collaborators' browsers are not remotely erased and cannot reconnect to a deleted board.

On a board, click empty canvas to clear the selection. Choose Connector and click its start and end points, or select two shapes and use Connect to attach them. Escape cancels connector placement. Shape text is centered and shortened with `...` when it does not fit; edit the object to see the full text. Editors can press Delete to remove selected objects and Ctrl+Z (Cmd+Z on Mac) to undo; text fields keep their normal editing behavior.

```bash
npm install
npm run build
cp .env.example .env        # Windows PowerShell: Copy-Item .env.example .env
npm start                   # http://localhost:3000
```

### Configuration

All settings live in `.env` (see `.env.example`).

| Variable | Required | Purpose |
|---|---|---|
| `MONGODB_URI` | Yes | MongoDB connection string, including the database name |
| `JWT_SECRET` | Yes | Secret used to sign tokens |
| `FRONTEND_URL` | For split hosting | Comma-separated exact browser origins allowed to call the API (for example, `https://mirro.vercel.app`) |
| `ENABLE_EVAL_HOOKS` | For evaluation | Set to `true` to enable `POST /api/eval/session` |
| `GEMINI_API_KEY` | For AI | Google AI Studio API key |
| `GEMINI_MODEL` | No | Text model name, default `gemini-3.5-flash-lite` |
| `GEMINI_FALLBACK_MODEL` | No | Used for the last retries if the main model is busy |
| `REDIS_URL` | No | Enables the BullMQ queue and multi-instance sync |
| `EXTERNAL_WORKER` | No | Set to `1` to run AI jobs in `npm run worker` instead of the web process |
| `SYNC_URL` | With worker | WebSocket URL the worker uses, for example `ws://localhost:3000/ws` |

Without `REDIS_URL`, AI jobs still run asynchronously inside the web process.

Registration requires a username, email, and password. The username appears in the account navbar; existing accounts without a username continue to show their email.

Log out from the workspace or board to clear the current tab's account session. This does not revoke previously issued account tokens or shared board links; they remain valid until they expire. Offline board copies remain in the browser.

## Test logins

Run `npm run seed` (set `BASE` to target a deployment). It creates:

| Email | Password |
|---|---|
| `owner@mirro.test` | `mirro-demo-123` |
| `editor@mirro.test` | `mirro-demo-123` |

Create a workspace as the owner, invite the editor by email, then open a board from the workspace.

## Evaluation endpoints

With `ENABLE_EVAL_HOOKS=true`:

```bash
curl -X POST http://localhost:3000/api/eval/session
# {"board_id": "...", "owner_token": "...", "editor_token": "...", "commenter_token": "...", "viewer_token": "..."}

curl -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/boards/$BOARD/objects
curl -X POST  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
     -d '{"type":"sticky","x":0,"y":0,"w":160,"h":120,"text":"Hello"}' http://localhost:3000/api/boards/$BOARD/objects
curl -X PATCH -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
     -d '{"text":"Updated"}' http://localhost:3000/api/boards/$BOARD/objects/$ID
```

These endpoints write through the same Yjs document as the canvas, so open browsers update live. Viewers and commenters receive `403` on writes.

## Testing

`npm test` runs `e2e.js` against a running server (`BASE` selects the target, `BASE2` a second instance). It checks:

- roles over REST and over the websocket
- 10 concurrent editors with no lost edits
- offline edits merging after reconnect
- version restore reaching connected clients
- comments and mentions
- a 2,000-object board syncing

With `AI=1` it also runs all four AI actions and their undo. `mock.js` is a local stand-in for Gemini (`GEMINI_URL=http://localhost:4010`), so these checks need no API key.

Run `node --env-file=.env --test deletion.test.js` to test deletion and concurrent writes using a temporary database on the configured MongoDB deployment. The test removes that database afterward.

## Feature status

| Requirement | Status |
|---|---|
| M1 Auth, workspaces, roles, share links | Implemented; roles covered by automated tests |
| M2 Canvas | Implemented |
| M3 Realtime, cursors, offline and reconnect | Implemented; 10-editor and offline tests automated |
| M4 Snapshots, version history, 2,000 objects | Implemented; restore automated, load and pan measured locally |
| M5 Comments, mentions, notifications | Implemented; mentions automated, notices appear while the board is open |
| M6 AI facilitator | Implemented; automated with a mock Gemini |
| G1 Export and templates | Implemented |
| G2 Smooth panning at 2,000 objects | Implemented with viewport culling |
| Bonus: voice, critique, two instances | Implemented; two-instance sync automated, voice needs Chrome |

Known limitations are listed in `ARCHITECTURE.md`.

## Deployment (Vercel + Render)

The repository includes a Render Blueprint (`render.yaml`) for the API and a Vercel build configuration (`vercel.json`) for the static client. MongoDB Atlas is required; Redis and Gemini are optional.

1. In Render, create a Blueprint Instance from this repository. Set `MONGODB_URI` to your Atlas connection string and deploy the `mirro-api` web service. Render generates `JWT_SECRET`; do not use the example secret in production. The API health check is available at `/api/health`.
2. In Vercel, import the same repository with the repository root as the project root. Add `VITE_API_URL` as the base URL of the Render service (for example, `https://mirro-api.onrender.com`) and deploy. `VITE_WS_URL` is optional; when omitted, the client derives its secure WebSocket URL from `VITE_API_URL`.
3. Set `FRONTEND_URL` on Render to the exact deployed Vercel origin (for example, `https://mirro.vercel.app`, without a trailing slash), then redeploy the API. Add comma-separated origins if you also need a custom domain.
4. Add optional `GEMINI_API_KEY` on Render to enable AI features, and `REDIS_URL` if you want Redis-backed queueing and multi-instance sync.

The Render free web service can sleep when idle, causing cold starts. Set `ENABLE_EVAL_HOOKS=true` only when evaluation endpoints are needed.

## Project layout

```
server.js          Express API, Yjs sync server, persistence
features.js        Workspaces, comments, versions, AI routes
ai.js              Gemini client and AI job logic
worker.js          Optional standalone AI worker
client/            React canvas (main.jsx, extras.jsx)
e2e.js, mock.js    End-to-end tests and mock Gemini
```

## AI usage log

| Where | How AI was used | How it was checked |
|---|---|---|
| Development | Claude (Anthropic) helped plan the architecture and generate the first version of the server, client, tests and these documents | Code was run, tested and reviewed by the author |
| Runtime | Google Gemini performs clustering, diagrams, summaries and critique | Output is parsed as JSON and applied as normal board edits |
