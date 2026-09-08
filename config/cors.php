<?php

$allowedOrigins = array_values(array_unique(array_filter([
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    getenv('FRONTEND_ORIGIN') ?: null,
    ...array_map('trim', explode(',', getenv('API_ALLOWED_ORIGINS') ?: '')),
])));

$origin = $_SERVER['HTTP_ORIGIN'] ?? '';

if ($origin !== '' && in_array($origin, $allowedOrigins, true)) {
    header("Access-Control-Allow-Origin: {$origin}");
}

header('Vary: Origin');
header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Requested-With, X-LifeCurve-Host-Token');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
header('Access-Control-Max-Age: 86400');
header('Content-Type: application/json; charset=utf-8');

if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') {
    http_response_code(204);
    exit;
}
