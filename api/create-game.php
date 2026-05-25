<?php

require_once __DIR__ . '/../config/bootstrap.php';

try {
    $body = readJsonBody();

    $repo = new GameRepository();

    $game = $repo->createGame([
        'play_mode' => $body['play_mode'] ?? 'local',
        'data_mode' => $body['data_mode'] ?? 'fun',
        'max_turns' => (int)($body['max_turns'] ?? 50),
        'state' => $body['state'] ?? [],
        'players' => $body['players'] ?? [],
    ]);

    Response::json([
        'success' => true,
        'game' => $game,
    ]);
} catch (Throwable $error) {
    Response::json([
        'success' => false,
        'error' => $error->getMessage(),
    ], 500);
}