<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function mediaHost(string $url): ?string
{
    if (preg_match('/[\x00-\x20\x7f]/', $url) || strpos($url, chr(92)) !== false) {
        return null;
    }
    $parts = parse_url($url);
    if ($parts === false || ($parts['scheme'] ?? '') !== 'https' ||
        isset($parts['user']) || isset($parts['pass']) || isset($parts['port'])) {
        return null;
    }
    $host = strtolower($parts['host'] ?? '');
    $providers = [
        'tiktok' => ['www.tiktok.com', 'm.tiktok.com', 'tiktok.com', 'lite.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com'],
        'threads' => ['www.threads.com', 'threads.com', 'www.threads.net', 'threads.net'],
        'facebook' => ['www.facebook.com', 'm.facebook.com', 'facebook.com', 'fb.watch'],
    ];
    foreach ($providers as $provider => $hosts) {
        if (in_array($host, $hosts, true)) {
            return $provider;
        }
    }
    return null;
}
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    header('Allow: GET');
    http_response_code(405);
    exit;
}

$url = $_GET['url'] ?? '';
if (!is_string($url) || strlen($url) > 2048 || ($provider = mediaHost($url)) === null) {
    http_response_code(400);
    exit;
}
if (!function_exists('curl_init')) {
    http_response_code(503);
    exit;
}

for ($hop = 0; $hop < 5; $hop++) {
    if (mediaHost($url) !== $provider) {
        break;
    }
    $path = (string) parse_url($url, PHP_URL_PATH);
    $canonical = [
        'tiktok' => '~/(?:video|photo|player/v1)/\d+(?:/|$)~',
        'threads' => '~^/@[\w.]+/post/[\w-]+(?:/|$)~',
        'facebook' => '~/(?:watch|video\.php|videos|reel|reels)(?:/|$)~',
    ];
    if (preg_match($canonical[$provider], $path)) {
        echo json_encode(['url' => $url]);
        exit;
    }
    $request = curl_init($url);
    curl_setopt_array($request, [
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_CONNECTTIMEOUT_MS => 1200,
        CURLOPT_TIMEOUT_MS => 2000,
        CURLOPT_USERAGENT => 'Mozilla/5.0',
        CURLOPT_WRITEFUNCTION => static function ($handle, $chunk): int {
            // Only response headers are needed to expand a share link.
            return 0;
        },
    ]);
    curl_exec($request);
    $status = curl_getinfo($request, CURLINFO_RESPONSE_CODE);
    $next = curl_getinfo($request, CURLINFO_REDIRECT_URL);
    curl_close($request);
    if ($status < 300 || $status >= 400 || !is_string($next) || $next === '') {
        break;
    }
    $url = $next;
}

http_response_code(404);
