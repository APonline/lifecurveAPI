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