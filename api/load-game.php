<?php
require_once __DIR__ . '/../config/bootstrap.php';

try {
    $publicCode = strtoupper(trim((string)($_GET['public_code'] ?? '')));

    if (!$publicCode) {
        Response::json(['success' => false, 'error' => 'public_code is required.'], 422);
    }

    $repo = new GameRepository();
    $game = $repo->findByCode($publicCode);

    if (!$game) {
        Response::json(['success' => false, 'error' => 'Game not found.'], 404);
    }

    $publicGame = $repo->sanitizeGame($game);

    Response::json([
        'success' => true,
        'game' => $publicGame,
        'state' => $publicGame['state'] ?? [],
    ]);
} catch (Throwable $error) {
    Response::json([
        'success' => false,
        'error' => publicError($error, 'Unable to load game.'),
    ], 500);
}
