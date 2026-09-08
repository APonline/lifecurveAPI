<?php
require_once __DIR__ . '/../config/bootstrap.php';

try {
    $body = readJsonBody();
    $publicCode = $body['public_code'] ?? '';

    if (!$publicCode) {
        Response::json(['success' => false, 'error' => 'public_code is required.'], 422);
    }

    $repo = new GameRepository();
    $game = $repo->finishGame($publicCode, $body);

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
