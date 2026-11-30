<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

$covers = [];
$folder = __DIR__ . '/covers';
if (is_dir($folder) && is_readable($folder)) {
    foreach (new DirectoryIterator($folder) as $entry) {
        if (!$entry->isDot() && !$entry->isLink() && $entry->isFile() &&
            preg_match('/^[^.].*\.(jpe?g|png|webp|avif)$/isD', $entry->getFilename())) {
            $covers[] = $entry->getFilename();
        }
    }
}
echo json_encode($covers, JSON_INVALID_UTF8_SUBSTITUTE);
