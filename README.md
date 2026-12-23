# Mirro

Mirro is a realtime collaborative whiteboard with an AI facilitator. Teams edit an infinite canvas together without conflicts, keep working offline, and ask an AI to cluster sticky notes, turn text into diagrams and summarise the board.

**Stack:** React, Konva, Express, Yjs and Hocuspocus, MongoDB, BullMQ and Redis (optional), Google Gemini.

## Status

Work in progress. Features are added one commit at a time and listed below as they land.

## Features

| Area | What is included |
|---|---|
| Auth and permissions | Registration and login, boards, four roles enforced on the server, role-scoped share links |
| Realtime | Yjs CRDT sync over WebSocket; viewers and commenters get read-only connections |
| History | Incremental updates compacted into snapshots |

## Quick start

Requires Node.js 20.6 or newer and a MongoDB database (MongoDB Atlas free tier works).

```bash
npm install
cp .env.example .env        # Windows PowerShell: Copy-Item .env.example .env
npm start                   # API on http://localhost:3000
```

### Configuration

All settings live in `.env` (see `.env.example`).

| Variable | Required | Purpose |
|---|---|---|
| `MONGODB_URI` | Yes | MongoDB connection string, including the database name |
| `JWT_SECRET` | Yes | Secret used to sign tokens |

## Project layout

```
server.js          Express API, Yjs sync server, persistence
```

## AI usage log

| Where | How AI was used | How it was checked |
|---|---|---|
| Development | Claude (Anthropic) helped plan the architecture and generate the first version of the server, client, tests and these documents | Code was run, tested and reviewed by the author |
