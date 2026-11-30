<?php
declare(strict_types=1);

header('Cache-Control: no-store');
header('X-Mecipe-Endpoint: 1');

$method = $_SERVER['REQUEST_METHOD'] ?? '';
if ($method !== 'GET' && $method !== 'HEAD') {
    header('Allow: GET, HEAD');
    http_response_code(405);
    exit;
}

// /volume1/web/mecipe_book -> /volume1/mecipe
$folder = dirname(__DIR__, 2) . '/mecipe';
$latest = null;
try {
    foreach (new DirectoryIterator($folder) as $entry) {
        if ($entry->isDot() || $entry->isLink() || !$entry->isFile() ||
            !preg_match('/^[^.].*\.mecipe$/isD', $entry->getFilename())) {
            continue;
        }
        $name = $entry->getFilename();
        $modified = $entry->getMTime();
        if ($latest === null || $modified > $latest['modified'] ||
            ($modified === $latest['modified'] && strcmp($name, $latest['name']) > 0)) {
            $latest = ['path' => $entry->getPathname(), 'name' => $name, 'modified' => $modified];
        }
    }
} catch (RuntimeException $error) {
    http_response_code(503);
    exit;
}

if ($latest === null) {
    http_response_code(404);
    exit;
}
$backup = @fopen($latest['path'], 'rb');
$stat = $backup === false ? false : fstat($backup);
if ($stat === false || $stat['size'] < 22 || ($stat['mode'] & 0170000) !== 0100000) {
    http_response_code(503);
    exit;
}
$size = $stat['size'];
$version = '"' . hash('sha256', implode(':', [
    $latest['name'], $stat['dev'], $stat['ino'], $size, $stat['mtime'], $stat['ctime'],
])) . '"';
header('ETag: ' . $version);
if (isset($_SERVER['HTTP_IF_MATCH']) && $_SERVER['HTTP_IF_MATCH'] !== $version) {
    http_response_code(412);
    exit;
}

$start = 0;
$end = $size - 1;
$range = $_SERVER['HTTP_RANGE'] ?? null;
if ($range !== null) {
    $matches = [];
    if (preg_match('/^bytes=(\d+)-(\d*)$/D', $range, $matches)) {
        $start = (int) $matches[1];
        if ($matches[2] !== '') {
            $end = min((int) $matches[2], $end);
        }
    }
    if (empty($matches) || $start > $end) {
        header('Content-Range: bytes */' . $size);
        http_response_code(416);
        exit;
    }
    header('Content-Range: bytes ' . $start . '-' . $end . '/' . $size);
    http_response_code(206);
}

ini_set('zlib.output_compression', '0');
$remaining = $end - $start + 1;
header('Content-Type: application/octet-stream');
header('Accept-Ranges: bytes');
header('Content-Length: ' . $remaining);
if ($method === 'HEAD') {
    exit;
}

while (ob_get_level() > 0 && ob_end_clean()) {
    // Stream the requested span without buffering the archive in PHP.
}
if (fseek($backup, $start) !== 0) {
    http_response_code(500);
    exit;
}
while ($remaining > 0 && !connection_aborted()) {
    $chunk = fread($backup, min($remaining, 65536));
    if ($chunk === false || $chunk === '') {
        break;
    }
    echo $chunk;
    $remaining -= strlen($chunk);
}
fclose($backup);
