<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

$fonts = [];
$folder = __DIR__ . DIRECTORY_SEPARATOR . 'fonts';
if (is_dir($folder) && is_readable($folder)) {
    $directory = new RecursiveDirectoryIterator($folder, FilesystemIterator::SKIP_DOTS);
    $visible = new RecursiveCallbackFilterIterator($directory, static function (SplFileInfo $entry): bool {
        return !$entry->isLink() && substr($entry->getFilename(), 0, 1) !== '.';
    });
    $entries = new RecursiveIteratorIterator($visible, RecursiveIteratorIterator::LEAVES_ONLY, RecursiveIteratorIterator::CATCH_GET_CHILD);
    foreach ($entries as $entry) {
        if ($entry->isFile() && preg_match('/\.(ttf|otf|woff2?)$/iD', $entry->getFilename())) {
            $relative = substr($entry->getPathname(), strlen($folder) + 1);
            $fonts[] = str_replace(DIRECTORY_SEPARATOR, '/', $relative);
        }
    }
}
echo json_encode($fonts, JSON_INVALID_UTF8_SUBSTITUTE);
