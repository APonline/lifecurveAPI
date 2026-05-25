<?php
require_once __DIR__ . '/../config/bootstrap.php';

try {
    $repo = new GameRepository();

    Response::json([
        'success' => true,
        'stats' => $repo->getGlobalStats(),
    ]);
} catch (Throwable $error) {
    Response::json([
        'success' => false,
        'error' => $error->getMessage(),
    ], 500);
}
