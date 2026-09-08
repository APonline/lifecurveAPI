<?php
require_once __DIR__ . '/../config/bootstrap.php';

try {
    $pdo = Database::getConnection();
    $result = $pdo->query('SELECT 1 AS ok')->fetch();

    Response::json([
        'success' => true,
        'database' => ((int)($result['ok'] ?? 0) === 1) ? 'connected' : 'unexpected response',
    ]);
} catch (Throwable $error) {
    Response::json([
        'success' => false,
        'error' => publicError($error, 'Database connection failed.'),
    ], 500);
}
