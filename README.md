# LifeCurve Server Starter

This is the starter backend/server-side structure for LifeCurve.

It includes:

- PHP/MySQL API files for DreamHost/LAMP hosting
- SQL schema
- shared JSON data files
- a placeholder Socket.IO server for future realtime sessions

## Local/DreamHost PHP API

Upload the `api`, `config`, `classes`, and `shared` folders to your PHP host.

Recommended public structure on DreamHost:

```txt
lifecurve.yourdomain.com/
    index.html
    assets/
    api/
    config/
    classes/
    shared/
```

For safety, on a real production setup you would ideally move `config` outside the public web root.

## Configure DB

Edit:

```txt
config/db.php
```

Set your DreamHost MySQL host, database name, username, and password.

## API Endpoints

```txt
api/create-game.php
api/save-game.php
api/load-game.php?public_code=XXXXXX
api/finish-game.php
api/global-stats.php
```

## Future Socket Server

The `socket/` folder is meant for Render/Railway/Fly/VPS, not DreamHost shared hosting.

```bash
cd socket
npm install
npm run dev
```


# LifeCurve API

Backend API and multiplayer socket server for LifeCurve.

## Components

- PHP API endpoints
- Database access
- Save/load game state
- Multiplayer socket server (Socket.io)

## Structure

```txt
api/
classes/
config/
database/
shared/
socket/
```