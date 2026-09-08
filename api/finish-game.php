<?php
require_once __DIR__ . '/../config/bootstrap.php';

try {
    $body = readJsonBody();
    $publicCode = strtoupper(trim((string)($body['public_code'] ?? '')));

    if (!$publicCode) {
        Response::json(['success' => false, 'error' => 'public_code is required.'], 422);
    }

    $repo = new GameRepository();
    $game = $repo->finishGame($publicCode, $body, getHostToken($body));

    Response::json(['success' => true, 'game' => $game]);
} catch (Throwable $error) {
    $status = (str_contains($error->getMessage(), 'authorization') || str_contains($error->getMessage(), 'legacy game')) ? 403 : 500;
    Response::json([
        'success' => false,
        'error' => publicError($error, 'Unable to finish game.'),
    ], $status);
}
