import "dotenv/config";
import express from "express";
import http from "http";
import cors from "cors";
import { Server } from "socket.io";

const app = express();
const server = http.createServer(app);

const allowedOrigins = [
    process.env.FRONTEND_ORIGIN,
    process.env.LOCAL_ORIGIN,
].filter(Boolean);

app.use(cors({
    origin: allowedOrigins,
}));

app.get("/", (req, res) => {
    res.json({
        success: true,
        service: "LifeCurve Socket Server",
    });
});

const io = new Server(server, {
    cors: {
        origin: allowedOrigins,
        methods: ["GET", "POST"],
    },
});

const rooms = new Map();

function getPublicRoom(roomCode) {
    const room = rooms.get(roomCode);

    if (!room) {
        return null;
    }

    return {
        roomCode: room.roomCode,
        hostSocketId: room.hostSocketId,
        players: room.players,
        gameState: room.gameState,
        createdAt: room.createdAt,
        updatedAt: room.updatedAt,
    };
}

function ensureRoom(roomCode) {
    if (!rooms.has(roomCode)) {
        rooms.set(roomCode, {
            roomCode,
            hostSocketId: null,
            players: [],
            gameState: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        });
    }

    return rooms.get(roomCode);
}

io.on("connection", (socket) => {
    console.log("Connected:", socket.id);

    socket.on("host:join", ({ roomCode, gameState }, callback) => {
        if (!roomCode) {
            callback?.({
                success: false,
                error: "roomCode is required.",
            });
            return;
        }

        const room = ensureRoom(roomCode);

        room.hostSocketId = socket.id;
        room.gameState = gameState || room.gameState;
        room.updatedAt = new Date().toISOString();

        socket.join(roomCode);

        io.to(roomCode).emit("room:updated", getPublicRoom(roomCode));

        callback?.({
            success: true,
            room: getPublicRoom(roomCode),
        });
    });

    socket.on("player:join", ({ roomCode, player }, callback) => {
        if (!roomCode) {
            callback?.({
                success: false,
                error: "roomCode is required.",
            });
            return;
        }

        const room = ensureRoom(roomCode);

        const existingIndex = room.players.findIndex(
            (item) => item.playerId === player.playerId
        );

        const nextPlayer = {
            ...player,
            socketId: socket.id,
            connected: true,
            joinedAt: new Date().toISOString(),
        };

        if (existingIndex >= 0) {
            room.players[existingIndex] = {
                ...room.players[existingIndex],
                ...nextPlayer,
            };
        } else {
            room.players.push(nextPlayer);
        }

        room.updatedAt = new Date().toISOString();

        socket.join(roomCode);

        io.to(roomCode).emit("room:updated", getPublicRoom(roomCode));

        callback?.({
            success: true,
            room: getPublicRoom(roomCode),
        });
    });

    socket.on("game:start", ({ roomCode, gameState }, callback) => {
        const room = rooms.get(roomCode);

        if (!room) {
            callback?.({
                success: false,
                error: "Room not found.",
            });
            return;
        }

        room.gameState = {
            ...gameState,
            status: "active",
        };

        room.updatedAt = new Date().toISOString();

        io.to(roomCode).emit("game:start", room.gameState);

        callback?.({
            success: true,
        });
    });

    socket.on("game:state", ({ roomCode, gameState }, callback) => {
        const room = rooms.get(roomCode);

        if (!room) {
            callback?.({
                success: false,
                error: "Room not found.",
            });
            return;
        }

        room.gameState = gameState;
        room.updatedAt = new Date().toISOString();

        socket.to(roomCode).emit("game:state", gameState);

        callback?.({
            success: true,
        });
    });

    socket.on("turn:roll", ({ roomCode, playerId }, callback) => {
        io.to(roomCode).emit("turn:roll", {
            playerId,
            at: new Date().toISOString(),
        });

        callback?.({
            success: true,
        });
    });

    socket.on("vote:cast", ({ roomCode, playerId, choice }, callback) => {
        io.to(roomCode).emit("vote:cast", {
            playerId,
            choice,
            at: new Date().toISOString(),
        });

        callback?.({
            success: true,
        });
    });

    socket.on("disconnect", () => {
        console.log("Disconnected:", socket.id);

        for (const [roomCode, room] of rooms.entries()) {
            let changed = false;

            if (room.hostSocketId === socket.id) {
                room.hostSocketId = null;
                changed = true;
            }

            room.players = room.players.map((player) => {
                if (player.socketId !== socket.id) {
                    return player;
                }

                changed = true;

                return {
                    ...player,
                    connected: false,
                };
            });

            if (changed) {
                room.updatedAt = new Date().toISOString();
                io.to(roomCode).emit("room:updated", getPublicRoom(roomCode));
            }
        }
    });
});

const port = Number(process.env.PORT || 3001);

server.listen(port, "0.0.0.0", () => {
    console.log(`LifeCurve socket server running on port ${PORT}`);
});