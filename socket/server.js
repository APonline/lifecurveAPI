import "dotenv/config";
import crypto from "crypto";
import express from "express";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import cors from "cors";
import { Server } from "socket.io";

const DEFAULT_PORT = Number(process.env.PORT || process.env.SOCKET_PORT || 3001);
const ROOM_TTL_MS = Math.max(60_000, Number(process.env.ROOM_TTL_MS || 6 * 60 * 60 * 1000));
const allowedOrigins = [
    process.env.FRONTEND_ORIGIN,
    process.env.LOCAL_ORIGIN,
    ...(process.env.SOCKET_ALLOWED_ORIGINS || "")
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean),
].filter(Boolean);

function randomToken() {
    return crypto.randomBytes(32).toString("hex");
}

function tokenHash(token) {
    return crypto.createHash("sha256").update(String(token || "")).digest("hex");
}

function getState(gameState) {
    return gameState?.state || gameState || {};
}

function getStatePlayers(gameState) {
    const state = getState(gameState);
    return Array.isArray(state.players)
        ? state.players
        : Array.isArray(gameState?.players)
            ? gameState.players
            : [];
}

function getCardIdentity(card) {
    if (!card) return null;
    return card.id || `${card.category || card.mode || "card"}:${card.title || "untitled"}:${card.playerId || ""}`;
}

function derivePhase(gameState) {
    const state = getState(gameState);

    if (state.gameOver || gameState?.status === "complete") return "complete";
    if (state.movingPlayerId) return "moving";
    if (state.landingReveal) return "landing_reveal";
    if (state.resultCard) return "result";
    if (state.revealedCard) return "reveal";
    if (state.activeCard) return "voting";
    return gameState?.status === "setup" || state.status === "setup"
        ? "setup"
        : "waiting_for_roll";
}

function getCurrentPlayer(gameState) {
    const state = getState(gameState);
    const players = getStatePlayers(gameState);
    return players[Number(state.currentPlayerIndex || 0)] || null;
}

function validVoteChoice(activeCard, choice) {
    if (!activeCard || choice === undefined || choice === null) return false;

    if (activeCard.mode === "event") {
        return (activeCard.responseOptions || []).some((option) => option.key === choice);
    }

    if (activeCard.mode === "quiz") {
        return ["good", "neutral", "bad"].includes(choice);
    }

    return ["yes", "neutral", "no"].includes(choice);
}

function createRoom(roomCode) {
    return {
        roomCode,
        hostSocketId: null,
        hostSessionToken: null,
        remotePlayers: new Map(),
        gameState: null,
        revision: 0,
        pendingRoll: false,
        pendingRollAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
    };
}

function isOriginAllowed(origin) {
    if (!origin || allowedOrigins.length === 0) return true;
    return allowedOrigins.includes(origin);
}

export function createLifeCurveServer() {
    const app = express();
    const server = http.createServer(app);
    const rooms = new Map();

    app.use(cors({
        origin(origin, callback) {
            if (isOriginAllowed(origin)) {
                callback(null, true);
                return;
            }

            callback(new Error("Origin not allowed."));
        },
    }));

    app.get("/", (req, res) => {
        res.json({
            success: true,
            service: "LifeCurve Socket Server",
            rooms: rooms.size,
        });
    });

    const io = new Server(server, {
        cors: {
            origin(origin, callback) {
                if (isOriginAllowed(origin)) {
                    callback(null, true);
                    return;
                }

                callback(new Error("Origin not allowed."));
            },
            methods: ["GET", "POST"],
        },
    });

    function ensureRoom(roomCode) {
        const cleanCode = String(roomCode || "").trim().toUpperCase();
        if (!rooms.has(cleanCode)) {
            rooms.set(cleanCode, createRoom(cleanCode));
        }
        return rooms.get(cleanCode);
    }

    function getPublicRoom(room) {
        if (!room) return null;

        return {
            roomCode: room.roomCode,
            hostConnected: Boolean(room.hostSocketId),
            players: [...room.remotePlayers.values()].map((player) => ({
                playerId: player.playerId,
                name: player.name,
                connected: player.connected,
                joinedAt: player.joinedAt,
                lastSeenAt: player.lastSeenAt,
            })),
            revision: room.revision,
            gameState: room.gameState,
            createdAt: room.createdAt,
            updatedAt: room.updatedAt,
        };
    }

    function applyConnectionState(room, gameState) {
        if (!gameState) return gameState;

        const state = getState(gameState);
        const incomingPlayers = getStatePlayers(gameState);
        const players = incomingPlayers.map((player) => {
            const remote = room.remotePlayers.get(Number(player.id));

            if (remote) {
                return {
                    ...player,
                    // Claimed-player profile fields are authoritative on the remote session.
                    // This prevents a delayed/stale host lobby snapshot from reverting a
                    // player's name or stance after they edit their own slot.
                    name: remote.name || player.name,
                    stanceIndex: Number.isInteger(remote.stanceIndex)
                        ? remote.stanceIndex
                        : player.stanceIndex,
                    connectionType: "remote",
                    isAI: false,
                    connected: Boolean(remote.connected),
                    reconnectTokenHash: remote.tokenHash || player.reconnectTokenHash || null,
                };
            }

            if (player.connectionType === "remote") {
                return {
                    ...player,
                    connected: false,
                };
            }

            if (["host", "local", "ai"].includes(player.connectionType)) {
                return {
                    ...player,
                    connected: true,
                };
            }

            return {
                ...player,
                connected: false,
            };
        });

        return {
            ...gameState,
            players,
            state: {
                ...state,
                players,
            },
        };
    }

    function mergeInFlightVotes(room, incomingState) {
        if (!room.gameState || !incomingState) return incomingState;

        const previousState = getState(room.gameState);
        const nextState = getState(incomingState);
        const previousCardId = getCardIdentity(previousState.activeCard);
        const nextCardId = getCardIdentity(nextState.activeCard);

        if (!previousCardId || previousCardId !== nextCardId) {
            return incomingState;
        }

        const mergedVotes = {
            ...(previousState.votes || {}),
            ...(nextState.votes || {}),
        };

        const ownerSuggestion =
            nextState.activeCard?.ownerSuggestion ?? previousState.activeCard?.ownerSuggestion ?? null;

        return {
            ...incomingState,
            state: {
                ...nextState,
                votes: mergedVotes,
                activeCard: {
                    ...nextState.activeCard,
                    ownerSuggestion,
                },
            },
        };
    }

    function commitState(room, gameState, { emit = true, eventName = "game:state" } = {}) {
        const merged = mergeInFlightVotes(room, gameState);
        const connected = applyConnectionState(room, merged);
        const nextRevision = room.revision + 1;
        const state = getState(connected);

        room.revision = nextRevision;
        room.updatedAt = new Date().toISOString();
        room.gameState = {
            ...connected,
            revision: nextRevision,
            state: {
                ...state,
                revision: nextRevision,
                phase: derivePhase(connected),
            },
        };

        const phase = derivePhase(room.gameState);
        if (phase !== "waiting_for_roll") {
            room.pendingRoll = false;
            room.pendingRollAt = null;
        }

        if (emit) {
            io.to(room.roomCode).emit(eventName, room.gameState);
            if (eventName !== "game:state") {
                io.to(room.roomCode).emit("game:state", room.gameState);
            }
        }

        return room.gameState;
    }

    function emitRoomUpdated(room) {
        io.to(room.roomCode).emit("room:updated", getPublicRoom(room));
    }

    function requireRoom(roomCode, callback) {
        const cleanCode = String(roomCode || "").trim().toUpperCase();
        const room = rooms.get(cleanCode);

        if (!room) {
            callback?.({ success: false, error: "Room not found." });
            return null;
        }

        return room;
    }

    function requireHost(socket, room, callback) {
        if (!room || room.hostSocketId !== socket.id || socket.data.role !== "host") {
            callback?.({ success: false, error: "Host authority required." });
            return false;
        }
        return true;
    }

    const cleanupTimer = setInterval(() => {
        const now = Date.now();
        for (const [roomCode, room] of rooms.entries()) {
            const hasConnectedPlayer = [...room.remotePlayers.values()].some((player) => player.connected);
            const updatedAt = Date.parse(room.updatedAt || room.createdAt || 0) || 0;
            if (!room.hostSocketId && !hasConnectedPlayer && now - updatedAt > ROOM_TTL_MS) {
                rooms.delete(roomCode);
            }
        }
    }, Math.min(15 * 60 * 1000, Math.max(60_000, Math.floor(ROOM_TTL_MS / 4))));
    cleanupTimer.unref?.();

    io.on("connection", (socket) => {
        console.log("Connected:", socket.id);

        socket.on("host:join", ({ roomCode, gameState, sessionToken }, callback) => {
            const cleanCode = String(roomCode || "").trim().toUpperCase();

            if (!cleanCode) {
                callback?.({ success: false, error: "roomCode is required." });
                return;
            }

            const room = ensureRoom(cleanCode);

            if (room.hostSessionToken && sessionToken !== room.hostSessionToken) {
                callback?.({ success: false, error: "This lobby already has an authenticated host." });
                return;
            }

            if (!room.hostSessionToken) {
                room.hostSessionToken = randomToken();
            }

            room.hostSocketId = socket.id;
            room.updatedAt = new Date().toISOString();
            socket.data = { role: "host", roomCode: cleanCode };
            socket.join(cleanCode);

            if (!room.gameState && gameState) {
                commitState(room, gameState, { emit: false });
            } else if (room.gameState) {
                room.gameState = applyConnectionState(room, room.gameState);
            }

            emitRoomUpdated(room);

            callback?.({
                success: true,
                sessionToken: room.hostSessionToken,
                room: getPublicRoom(room),
            });
        });

        socket.on("room:observe", ({ roomCode }, callback) => {
            const cleanCode = String(roomCode || "").trim().toUpperCase();
            if (!cleanCode) {
                callback?.({ success: false, error: "roomCode is required." });
                return;
            }

            const room = ensureRoom(cleanCode);
            socket.data = { role: "observer", roomCode: cleanCode };
            socket.join(cleanCode);

            callback?.({ success: true, room: getPublicRoom(room) });
        });

        socket.on("player:claim", ({ roomCode, playerId, name }, callback) => {
            const room = requireRoom(roomCode, callback);
            if (!room || !room.gameState) {
                if (room) callback?.({ success: false, error: "Host is not connected to this lobby yet." });
                return;
            }

            const numericPlayerId = Number(playerId);
            const state = getState(room.gameState);
            const players = getStatePlayers(room.gameState);
            const slot = players.find((player) => Number(player.id) === numericPlayerId);
            const existingRemote = room.remotePlayers.get(numericPlayerId);

            if (!slot) {
                callback?.({ success: false, error: "Player slot not found." });
                return;
            }

            if (existingRemote?.connected) {
                callback?.({ success: false, error: "That player slot is already claimed." });
                return;
            }

            if (slot.connectionType !== "open") {
                callback?.({ success: false, error: "That player slot is no longer open." });
                return;
            }

            const sessionToken = randomToken();
            const reconnectTokenHash = tokenHash(sessionToken);
            const now = new Date().toISOString();
            const remotePlayer = {
                playerId: numericPlayerId,
                name: String(name || slot.name || `Player ${numericPlayerId}`).slice(0, 120),
                stanceIndex: Number.isInteger(Number(slot.stanceIndex)) ? Number(slot.stanceIndex) : 2,
                socketId: socket.id,
                connected: true,
                tokenHash: reconnectTokenHash,
                joinedAt: now,
                lastSeenAt: now,
            };

            room.remotePlayers.set(numericPlayerId, remotePlayer);
            socket.data = {
                role: "player",
                roomCode: room.roomCode,
                playerId: numericPlayerId,
            };
            socket.join(room.roomCode);

            const nextPlayers = players.map((player) =>
                Number(player.id) === numericPlayerId
                    ? {
                        ...player,
                        name: remotePlayer.name,
                        connectionType: "remote",
                        isAI: false,
                        connected: true,
                        reconnectTokenHash,
                    }
                    : player
            );

            commitState(room, {
                ...room.gameState,
                players: nextPlayers,
                state: {
                    ...state,
                    players: nextPlayers,
                },
            });
            emitRoomUpdated(room);

            callback?.({
                success: true,
                sessionToken,
                playerId: numericPlayerId,
                room: getPublicRoom(room),
            });
        });

        socket.on("player:join", ({ roomCode, playerId, sessionToken }, callback) => {
            const room = requireRoom(roomCode, callback);
            if (!room || !room.gameState) return;

            const numericPlayerId = Number(playerId);
            const statePlayer = getStatePlayers(room.gameState).find(
                (player) => Number(player.id) === numericPlayerId
            );
            const existing = room.remotePlayers.get(numericPlayerId);
            const expectedHash = existing?.tokenHash || statePlayer?.reconnectTokenHash;

            if (!expectedHash || tokenHash(sessionToken) !== expectedHash) {
                callback?.({ success: false, error: "Player reconnect token is invalid." });
                return;
            }

            const now = new Date().toISOString();
            room.remotePlayers.set(numericPlayerId, {
                playerId: numericPlayerId,
                name: existing?.name || statePlayer?.name || `Player ${numericPlayerId}`,
                stanceIndex: Number.isInteger(existing?.stanceIndex)
                    ? existing.stanceIndex
                    : (Number.isInteger(Number(statePlayer?.stanceIndex)) ? Number(statePlayer.stanceIndex) : 2),
                socketId: socket.id,
                connected: true,
                tokenHash: expectedHash,
                joinedAt: existing?.joinedAt || now,
                lastSeenAt: now,
            });

            socket.data = {
                role: "player",
                roomCode: room.roomCode,
                playerId: numericPlayerId,
            };
            socket.join(room.roomCode);

            const currentState = getState(room.gameState);
            const nextPlayers = getStatePlayers(room.gameState).map((player) =>
                Number(player.id) === numericPlayerId
                    ? { ...player, connectionType: "remote", connected: true, reconnectTokenHash: expectedHash }
                    : player
            );

            commitState(room, {
                ...room.gameState,
                players: nextPlayers,
                state: { ...currentState, players: nextPlayers },
            });
            emitRoomUpdated(room);

            callback?.({ success: true, playerId: numericPlayerId, room: getPublicRoom(room) });
        });

        socket.on("player:update", ({ roomCode, playerId, updates = {} }, callback) => {
            const room = requireRoom(roomCode, callback);
            if (!room || !room.gameState) return;

            const numericPlayerId = Number(playerId);
            if (socket.data.role !== "player" || socket.data.playerId !== numericPlayerId) {
                callback?.({ success: false, error: "You can only edit your claimed player." });
                return;
            }

            const allowed = {};
            if (typeof updates.name === "string") {
                const name = updates.name.trim().slice(0, 120);
                if (name) allowed.name = name;
            }
            if (Number.isInteger(Number(updates.stanceIndex))) {
                const stanceIndex = Number(updates.stanceIndex);
                if (stanceIndex >= 0 && stanceIndex <= 4) allowed.stanceIndex = stanceIndex;
            }

            if (!Object.keys(allowed).length) {
                callback?.({ success: false, error: "No editable player fields were provided." });
                return;
            }

            const state = getState(room.gameState);
            const players = getStatePlayers(room.gameState);
            if (!players.some((player) => Number(player.id) === numericPlayerId)) {
                callback?.({ success: false, error: "Player slot not found." });
                return;
            }

            const nextPlayers = players.map((player) =>
                Number(player.id) === numericPlayerId ? { ...player, ...allowed } : player
            );
            const remote = room.remotePlayers.get(numericPlayerId);
            if (remote) {
                if (allowed.name) remote.name = allowed.name;
                if (Number.isInteger(allowed.stanceIndex)) remote.stanceIndex = allowed.stanceIndex;
                remote.lastSeenAt = new Date().toISOString();
                room.remotePlayers.set(numericPlayerId, remote);
            }

            const committed = commitState(room, {
                ...room.gameState,
                players: nextPlayers,
                state: { ...state, players: nextPlayers },
            });
            emitRoomUpdated(room);
            callback?.({ success: true, revision: committed.revision });
        });

        socket.on("lobby:update", ({ roomCode, players }, callback) => {
            const room = requireRoom(roomCode, callback);
            if (!room || !requireHost(socket, room, callback)) return;
            if (!Array.isArray(players)) {
                callback?.({ success: false, error: "players must be an array." });
                return;
            }

            const state = getState(room.gameState || {});
            commitState(room, {
                ...(room.gameState || {}),
                status: "setup",
                players,
                state: {
                    ...state,
                    status: "setup",
                    players,
                },
            });
            emitRoomUpdated(room);
            callback?.({ success: true, revision: room.revision });
        });

        socket.on("game:start", ({ roomCode, gameState }, callback) => {
            const room = requireRoom(roomCode, callback);
            if (!room || !requireHost(socket, room, callback)) return;

            const normalized = applyConnectionState(room, gameState);
            const players = getStatePlayers(normalized);
            const unavailable = players.filter((player) =>
                player.connectionType === "open" ||
                (player.connectionType === "remote" && player.connected === false)
            );

            if (unavailable.length > 0) {
                callback?.({
                    success: false,
                    error: `Every player slot must be connected or AI before starting. Waiting on: ${unavailable.map((player) => player.name).join(", ")}.`,
                });
                return;
            }

            const state = getState(normalized);
            const committed = commitState(room, {
                ...normalized,
                status: "active",
                state: {
                    ...state,
                    status: "active",
                },
            }, { eventName: "game:start" });

            callback?.({ success: true, revision: committed.revision });
        });

        socket.on("game:state", ({ roomCode, gameState }, callback) => {
            const room = requireRoom(roomCode, callback);
            if (!room || !requireHost(socket, room, callback)) return;
            if (!gameState || typeof gameState !== "object") {
                callback?.({ success: false, error: "gameState is required." });
                return;
            }

            const committed = commitState(room, gameState);
            callback?.({ success: true, revision: committed.revision });
        });

        socket.on("turn:roll", ({ roomCode, playerId }, callback) => {
            const room = requireRoom(roomCode, callback);
            if (!room || !room.gameState) return;

            const numericPlayerId = Number(playerId);
            if (socket.data.role !== "player" || socket.data.playerId !== numericPlayerId) {
                callback?.({ success: false, error: "You can only roll for your claimed player." });
                return;
            }

            const currentPlayer = getCurrentPlayer(room.gameState);
            if (!currentPlayer || Number(currentPlayer.id) !== numericPlayerId) {
                callback?.({ success: false, error: "It is not your turn." });
                return;
            }

            if (derivePhase(room.gameState) !== "waiting_for_roll") {
                callback?.({ success: false, error: "The game is not waiting for a roll." });
                return;
            }

            if (!room.hostSocketId) {
                callback?.({ success: false, error: "Host is disconnected." });
                return;
            }

            const pendingAge = room.pendingRollAt ? Date.now() - room.pendingRollAt : 0;
            if (room.pendingRoll && pendingAge < 5000) {
                callback?.({ success: false, error: "A roll request is already being processed." });
                return;
            }

            room.pendingRoll = true;
            room.pendingRollAt = Date.now();
            io.to(room.hostSocketId).emit("turn:roll", {
                playerId: numericPlayerId,
                requestId: crypto.randomUUID(),
                at: new Date().toISOString(),
            });

            callback?.({ success: true });
        });

        socket.on("vote:cast", ({ roomCode, playerId, choice, ownerSuggestion = false }, callback) => {
            const room = requireRoom(roomCode, callback);
            if (!room || !room.gameState) return;

            const numericPlayerId = Number(playerId);
            const state = getState(room.gameState);
            const votingPlayer = getStatePlayers(room.gameState).find(
                (player) => Number(player.id) === numericPlayerId
            );
            const isClaimedPlayer =
                socket.data.role === "player" && socket.data.playerId === numericPlayerId;
            const isHostAuthority =
                socket.data.role === "host" && room.hostSocketId === socket.id;
            const hostMayControl = isHostAuthority && votingPlayer && (
                ["host", "local", "ai"].includes(votingPlayer.connectionType) ||
                votingPlayer.isAI ||
                (votingPlayer.connectionType === "remote" && votingPlayer.connected === false)
            );

            if (!isClaimedPlayer && !hostMayControl) {
                callback?.({ success: false, error: "You are not allowed to vote for that player." });
                return;
            }

            const activeCard = state.activeCard;
            if (!activeCard || derivePhase(room.gameState) !== "voting") {
                callback?.({ success: false, error: "There is no active vote." });
                return;
            }

            if (!validVoteChoice(activeCard, choice)) {
                callback?.({ success: false, error: "That vote choice is invalid for this card." });
                return;
            }

            const isOwner = Number(activeCard.playerId) === numericPlayerId;
            if (ownerSuggestion && !isOwner) {
                callback?.({ success: false, error: "Only the card owner can submit the owner suggestion." });
                return;
            }

            if (isOwner && !ownerSuggestion && !activeCard.ownerSuggestion) {
                callback?.({ success: false, error: "The owner must submit the owner suggestion first." });
                return;
            }

            if (!isOwner && !activeCard.ownerSuggestion) {
                callback?.({ success: false, error: "Wait for the owner suggestion first." });
                return;
            }

            const nextVotes = {
                ...(state.votes || {}),
                [numericPlayerId]: choice,
            };
            const nextActiveCard = ownerSuggestion
                ? { ...activeCard, ownerSuggestion: choice }
                : activeCard;

            const committed = commitState(room, {
                ...room.gameState,
                state: {
                    ...state,
                    activeCard: nextActiveCard,
                    votes: nextVotes,
                },
            });

            callback?.({ success: true, revision: committed.revision });
        });

        socket.on("disconnect", () => {
            console.log("Disconnected:", socket.id);

            const roomCode = socket.data?.roomCode;
            if (!roomCode) return;

            const room = rooms.get(roomCode);
            if (!room) return;

            let stateChanged = false;

            if (room.hostSocketId === socket.id) {
                room.hostSocketId = null;
                stateChanged = true;
            }

            if (socket.data.role === "player" && socket.data.playerId) {
                const playerId = Number(socket.data.playerId);
                const remote = room.remotePlayers.get(playerId);

                if (remote && remote.socketId === socket.id) {
                    remote.connected = false;
                    remote.lastSeenAt = new Date().toISOString();
                    room.remotePlayers.set(playerId, remote);
                    stateChanged = true;

                    if (room.gameState) {
                        const state = getState(room.gameState);
                        const nextPlayers = getStatePlayers(room.gameState).map((player) =>
                            Number(player.id) === playerId
                                ? { ...player, connected: false }
                                : player
                        );

                        commitState(room, {
                            ...room.gameState,
                            players: nextPlayers,
                            state: { ...state, players: nextPlayers },
                        });
                    }
                }
            }

            if (stateChanged) {
                room.updatedAt = new Date().toISOString();
                emitRoomUpdated(room);
            }
        });
    });

    return {
        app,
        server,
        io,
        rooms,
        listen(port = DEFAULT_PORT, host = "0.0.0.0") {
            return new Promise((resolve) => {
                server.listen(port, host, () => {
                    const address = server.address();
                    console.log(`LifeCurve socket server running on port ${address?.port || port}`);
                    resolve(address);
                });
            });
        },
        close() {
            clearInterval(cleanupTimer);
            return new Promise((resolve) => {
                io.close(() => {
                    if (!server.listening) {
                        resolve();
                        return;
                    }
                    server.close(() => resolve());
                });
            });
        },
    };
}

const currentFile = fileURLToPath(import.meta.url);
const invokedFile = process.argv[1] ? path.resolve(process.argv[1]) : null;

if (invokedFile && path.resolve(currentFile) === invokedFile) {
    const service = createLifeCurveServer();
    service.listen(DEFAULT_PORT);
}
