# LifeCurve API + Realtime Server

LifeCurve uses two backend pieces:

- `api/`, `classes/`, `config/`, `database/`: PHP + MySQL persistence/API.
- `socket/`: Node + Socket.IO realtime multiplayer authority.

The browser APP is a separate Vite/React project. Game cards and board content live in the APP; the API no longer carries a second stale copy of that data.

## PHP API setup

Create the database from `database/schema.sql`.

Configure database credentials with environment variables:

```text
DB_HOST
DB_PORT=3306
DB_NAME
DB_USER
DB_PASSWORD
DB_CHARSET=utf8mb4
```

For shared hosting where setting environment variables is awkward, copy `config/db.local.php.example` to `config/db.local.php` and fill it in on the server. `db.local.php` is ignored by Git and must never be committed.

Optional browser-origin settings:

```text
FRONTEND_ORIGIN=https://your-app.example
API_ALLOWED_ORIGINS=https://another-app.example,https://preview.example
```

`X-LifeCurve-Host-Token` is allowed by CORS and is required to mutate newly created games. The plaintext host token is returned once at game creation and stored by the APP; the database stores only its SHA-256 hash.

### Endpoints

```text
api/create-game.php
api/save-game.php
api/load-game.php?public_code=XXXXXXXX
api/finish-game.php
api/global-stats.php
api/test-db.php
```

`finish-game.php` is idempotent for aggregate stats: retrying the completion call does not double-count the game.

## Socket server setup

```bash
cd socket
npm ci
npm test
npm start
```

Environment variables:

```text
PORT=3001
FRONTEND_ORIGIN=https://your-app.example
LOCAL_ORIGIN=http://localhost:5173
SOCKET_ALLOWED_ORIGINS=
ROOM_TTL_MS=21600000
```

The realtime server is authoritative for room membership and player intents. Remote clients cannot publish full game snapshots. Players submit atomic roll/vote/profile intents; the host is the only client allowed to advance the game engine and publish full state.

Rooms are in memory and are recoverable after a socket-server restart when the host reconnects with its persisted game state. Fully disconnected rooms expire after `ROOM_TTL_MS` (six hours by default).

## Security note

Older versions of this project committed a database credential in `config/db.php`. Rotate that database password before deploying this version. This codebase no longer contains the credential in source, but rotation is still required because previous copies/history may contain it.
