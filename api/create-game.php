<?php
require_once __DIR__ . '/../config/bootstrap.php';

try {
    $body = readJsonBody();
    $repo = new GameRepository();
    $created = $repo->createGame([
        'play_mode' => $body['play_mode'] ?? 'local',
        'data_mode' => $body['data_mode'] ?? 'fun',
        'max_turns' => (int)($body['max_turns'] ?? 50),
        'state' => $body['state'] ?? [],
        'players' => $body['players'] ?? [],
    ]);

    Response::json([
        'success' => true,
        'game' => $created['game'],
        'host_token' => $created['host_token'],
    ]);
} catch (Throwable $error) {
    Response::json([
        'success' => false,
        'error' => publicError($error, 'Unable to create game.'),
    ], 500);
}
