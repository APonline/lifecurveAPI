<?php

$localFile = __DIR__ . '/db.local.php';
$local = is_file($localFile) ? require $localFile : [];
if (!is_array($local)) {
    $local = [];
}

$read = static function (string $envKey, string $localKey, ?string $default = null) use ($local): ?string {
    $value = getenv($envKey);
    if ($value !== false && $value !== '') {
        return $value;
    }

    $localValue = $local[$localKey] ?? null;
    if ($localValue !== null && $localValue !== '') {
        return (string)$localValue;
    }

    return $default;
};

$config = [
    'host' => $read('DB_HOST', 'host'),
    'port' => $read('DB_PORT', 'port', '3306'),
    'database' => $read('DB_NAME', 'database'),
    'username' => $read('DB_USER', 'username'),
    'password' => $read('DB_PASSWORD', 'password'),
    'charset' => $read('DB_CHARSET', 'charset', 'utf8mb4'),
];

$missing = [];
foreach (['host', 'database', 'username', 'password'] as $key) {
    if (!$config[$key]) $missing[] = $key;
}

if ($missing) {
    throw new RuntimeException('Database configuration is incomplete.');
}

return $config;
