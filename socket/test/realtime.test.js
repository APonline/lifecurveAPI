import test from "node:test";
import assert from "node:assert/strict";
import { io as createClient } from "../../../LifeCurveAPP/node_modules/socket.io-client/build/esm/index.js";
import { createLifeCurveServer } from "../server.js";

function connectClient(url) {
    return new Promise((resolve, reject) => {
        const socket = createClient(url, {
            reconnection: false,
            timeout: 3000,
        });
        const timer = setTimeout(() => reject(new Error("Socket connection timed out.")), 3500);
        socket.once("connect", () => {
            clearTimeout(timer);
            resolve(socket);
        });
        socket.once("connect_error", (error) => {
            clearTimeout(timer);
            reject(error);
        });
    });
}

function emitAck(socket, eventName, payload) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${eventName} acknowledgement timed out.`)), 3500);
        socket.emit(eventName, payload, (response) => {
            clearTimeout(timer);
            resolve(response);
        });
    });
}

function once(socket, eventName) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${eventName} event timed out.`)), 3500);
        socket.once(eventName, (payload) => {
            clearTimeout(timer);
            resolve(payload);
        });
    });
}

function baseState(players) {
    return {
        public_code: "TESTROOM",
        status: "setup",
        players,
        state: {
            status: "setup",
            publicCode: "TESTROOM",
            players,
            currentPlayerIndex: 0,
            turn: 0,
            activeCard: null,
            votes: {},
            gameOver: false,
        },
    };
}

test("multiplayer authority, atomic voting, roll dedupe, and reconnect", async (t) => {
    const service = createLifeCurveServer();
    const address = await service.listen(0, "127.0.0.1");
    const url = `http://127.0.0.1:${address.port}`;
    const sockets = [];

    t.after(async () => {
        sockets.forEach((socket) => socket.disconnect());
        await service.close();
    });

    const host = await connectClient(url);
    const player2 = await connectClient(url);
    const player3 = await connectClient(url);
    const intruder = await connectClient(url);
    sockets.push(host, player2, player3, intruder);

    const players = [
        { id: 1, name: "Host", stanceIndex: 2, connectionType: "host", isAI: false, connected: true },
        { id: 2, name: "Player 2", stanceIndex: 1, connectionType: "open", isAI: false },
        { id: 3, name: "Player 3", stanceIndex: 3, connectionType: "open", isAI: false },
    ];

    const hostJoin = await emitAck(host, "host:join", {
        roomCode: "TESTROOM",
        gameState: baseState(players),
    });
    assert.equal(hostJoin.success, true);
    assert.ok(hostJoin.sessionToken);

    const claim2 = await emitAck(player2, "player:claim", {
        roomCode: "TESTROOM",
        playerId: 2,
        name: "Two",
    });
    assert.equal(claim2.success, true);
    assert.ok(claim2.sessionToken);

    const collision = await emitAck(intruder, "player:claim", {
        roomCode: "TESTROOM",
        playerId: 2,
        name: "Intruder",
    });
    assert.equal(collision.success, false);

    const claim3 = await emitAck(player3, "player:claim", {
        roomCode: "TESTROOM",
        playerId: 3,
        name: "Three",
    });
    assert.equal(claim3.success, true);

    const roomAfterClaims = service.rooms.get("TESTROOM");
    const claimedPlayers = roomAfterClaims.gameState.state.players;
    assert.equal(claimedPlayers[1].connectionType, "remote");
    assert.equal(claimedPlayers[2].connectionType, "remote");
    assert.equal(claimedPlayers[1].connected, true);

    const remoteOverwrite = await emitAck(player2, "game:state", {
        roomCode: "TESTROOM",
        gameState: { state: { turn: 999 } },
    });
    assert.equal(remoteOverwrite.success, false);
    assert.notEqual(roomAfterClaims.gameState.state.turn, 999);

    const activePlayers = roomAfterClaims.gameState.state.players;
    const startState = {
        ...roomAfterClaims.gameState,
        status: "active",
        state: {
            ...roomAfterClaims.gameState.state,
            status: "active",
            players: activePlayers,
            currentPlayerIndex: 0,
            activeCard: null,
            votes: {},
        },
    };
    const started = await emitAck(host, "game:start", {
        roomCode: "TESTROOM",
        gameState: startState,
    });
    assert.equal(started.success, true);

    const votingState = {
        ...service.rooms.get("TESTROOM").gameState,
        status: "active",
        state: {
            ...service.rooms.get("TESTROOM").gameState.state,
            status: "active",
            currentPlayerIndex: 0,
            activeCard: {
                id: "policy-test",
                title: "Policy Test",
                category: "Policy",
                mode: "policy",
                playerId: 1,
                ownerSuggestion: null,
            },
            votes: {},
        },
    };
    const votingCommit = await emitAck(host, "game:state", {
        roomCode: "TESTROOM",
        gameState: votingState,
    });
    assert.equal(votingCommit.success, true);

    const ownerVote = await emitAck(host, "vote:cast", {
        roomCode: "TESTROOM",
        playerId: 1,
        choice: "yes",
        ownerSuggestion: true,
    });
    assert.equal(ownerVote.success, true);

    const [vote2, vote3] = await Promise.all([
        emitAck(player2, "vote:cast", {
            roomCode: "TESTROOM",
            playerId: 2,
            choice: "no",
        }),
        emitAck(player3, "vote:cast", {
            roomCode: "TESTROOM",
            playerId: 3,
            choice: "neutral",
        }),
    ]);
    assert.equal(vote2.success, true);
    assert.equal(vote3.success, true);
    assert.deepEqual(service.rooms.get("TESTROOM").gameState.state.votes, {
        1: "yes",
        2: "no",
        3: "neutral",
    });

    const waitingState = {
        ...service.rooms.get("TESTROOM").gameState,
        state: {
            ...service.rooms.get("TESTROOM").gameState.state,
            currentPlayerIndex: 1,
            activeCard: null,
            votes: {},
            resultCard: null,
            revealedCard: null,
            landingReveal: null,
            movingPlayerId: null,
        },
    };
    const waitingCommit = await emitAck(host, "game:state", {
        roomCode: "TESTROOM",
        gameState: waitingState,
    });
    assert.equal(waitingCommit.success, true);

    const forwardedRoll = once(host, "turn:roll");
    const roll2 = await emitAck(player2, "turn:roll", {
        roomCode: "TESTROOM",
        playerId: 2,
    });
    assert.equal(roll2.success, true);
    assert.equal((await forwardedRoll).playerId, 2);

    const duplicateRoll = await emitAck(player2, "turn:roll", {
        roomCode: "TESTROOM",
        playerId: 2,
    });
    assert.equal(duplicateRoll.success, false);

    const wrongPlayerRoll = await emitAck(player3, "turn:roll", {
        roomCode: "TESTROOM",
        playerId: 3,
    });
    assert.equal(wrongPlayerRoll.success, false);

    player2.disconnect();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(
        service.rooms.get("TESTROOM").gameState.state.players.find((player) => player.id === 2).connected,
        false
    );

    const player2Reconnect = await connectClient(url);
    sockets.push(player2Reconnect);
    const rejoin = await emitAck(player2Reconnect, "player:join", {
        roomCode: "TESTROOM",
        playerId: 2,
        sessionToken: claim2.sessionToken,
    });
    assert.equal(rejoin.success, true);
    assert.equal(
        service.rooms.get("TESTROOM").gameState.state.players.find((player) => player.id === 2).connected,
        true
    );
});

test("remote profile updates survive stale host lobby snapshots", async (t) => {
    const service = createLifeCurveServer();
    const address = await service.listen(0, "127.0.0.1");
    const url = `http://127.0.0.1:${address.port}`;
    const sockets = [];

    t.after(async () => {
        sockets.forEach((socket) => socket.disconnect());
        await service.close();
    });

    const host = await connectClient(url);
    const player2 = await connectClient(url);
    sockets.push(host, player2);

    const players = [
        { id: 1, name: "Host", stanceIndex: 2, connectionType: "host", isAI: false, connected: true },
        { id: 2, name: "Player 2", stanceIndex: 2, connectionType: "open", isAI: false },
    ];

    const joined = await emitAck(host, "host:join", {
        roomCode: "PROFILE",
        gameState: baseState(players),
    });
    assert.equal(joined.success, true);

    const claimed = await emitAck(player2, "player:claim", {
        roomCode: "PROFILE",
        playerId: 2,
        name: "Player 2",
    });
    assert.equal(claimed.success, true);

    const hostProfileEvent = once(host, "game:state");
    const updated = await emitAck(player2, "player:update", {
        roomCode: "PROFILE",
        playerId: 2,
        updates: { name: "duder", stanceIndex: 4 },
    });
    assert.equal(updated.success, true);

    const profileState = await hostProfileEvent;
    assert.equal(profileState.state.players[1].name, "duder");
    assert.equal(profileState.state.players[1].stanceIndex, 4);

    // Simulate the exact race that caused the live bug: a delayed host lobby
    // snapshot still contains the pre-edit name/stance. The remote player's
    // authoritative profile must not be reverted by that stale snapshot.
    const staleUpdate = await emitAck(host, "lobby:update", {
        roomCode: "PROFILE",
        players,
    });
    assert.equal(staleUpdate.success, true);

    const finalPlayer = service.rooms.get("PROFILE").gameState.state.players[1];
    assert.equal(finalPlayer.name, "duder");
    assert.equal(finalPlayer.stanceIndex, 4);
    assert.equal(finalPlayer.connectionType, "remote");
    assert.equal(finalPlayer.connected, true);
});

