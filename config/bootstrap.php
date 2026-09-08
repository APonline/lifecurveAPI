<?php

require_once __DIR__ . '/cors.php';
require_once __DIR__ . '/../classes/Database.php';
require_once __DIR__ . '/../classes/Response.php';
require_once __DIR__ . '/../classes/GameRepository.php';

function readJsonBody(): array
{
    $raw = file_get_contents('php://input');

    if (!$raw) {
        return [];
    }

    $data = json_decode($raw, true);

    if (!is_array($data)) {
        Response::json(['success' => false, 'error' => 'Invalid JSON body.'], 400);
    }

    return $data;
}

function getHostToken(array $body = []): ?string
{
    $header = $_SERVER['HTTP_X_LIFECURVE_HOST_TOKEN'] ?? null;
    $bodyToken = $body['host_token'] ?? null;
    $token = $header ?: $bodyToken;
    return is_string($token) && $token !== '' ? $token : null;
}

function publicError(Throwable $error, string $fallback = 'The request could not be completed.'): string
{
    error_log(sprintf(
        '[LifeCurve] %s: %s in %s:%d',
        get_class($error),
        $error->getMessage(),
        $error->getFile(),
        $error->getLine()
    ));

    $message = $error->getMessage();
    $safeMessages = [
        'Game not found.',
        'Host authorization failed for this game.',
        'This legacy game does not have host authorization. Create a new lobby to continue safely.',
    ];

    if ($error instanceof InvalidArgumentException || in_array($message, $safeMessages, true)) {
        return $message;
    }

    return $fallback;
}
