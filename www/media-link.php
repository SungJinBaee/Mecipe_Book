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
    echo json_encode(['error' => 'curl_unavailable']);
    exit;
}

function requestMedia(string $url, bool $readBody = false): array
{
    $body = '';
    $request = curl_init($url);
    curl_setopt_array($request, [
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_CONNECTTIMEOUT_MS => 2000,
        CURLOPT_TIMEOUT_MS => 3500,
        CURLOPT_USERAGENT => 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
        CURLOPT_WRITEFUNCTION => static function ($handle, string $chunk) use ($readBody, &$body): int {
            if (!$readBody || strlen($body) + strlen($chunk) > 131072) {
                return 0;
            }
            $body .= $chunk;
            return strlen($chunk);
        },
    ]);
    curl_exec($request);
    $status = curl_getinfo($request, CURLINFO_RESPONSE_CODE);
    $next = curl_getinfo($request, CURLINFO_REDIRECT_URL);
    curl_close($request);
    return [$status, is_string($next) ? $next : '', $body];
}

function tikTokPlayerUrl(string $url): ?string
{
    $path = (string) parse_url($url, PHP_URL_PATH);
    if (preg_match('~/(?:video|photo|player/v1)/(\d+)(?:/|$)~', $path, $match)) {
        return 'https://www.tiktok.com/player/v1/' . $match[1];
    }
    parse_str((string) parse_url($url, PHP_URL_QUERY), $query);
    foreach (['item_id', 'share_item_id', 'aweme_id'] as $key) {
        $id = $query[$key] ?? null;
        if (is_string($id) && preg_match('/^\d{15,25}$/D', $id)) {
            return 'https://www.tiktok.com/player/v1/' . $id;
        }
    }
    return null;
}

function expandMedia(string $url, string $provider, float $deadline): ?string
{
    $seen = [];
    for ($hop = 0; $hop < 5; $hop++) {
        if (mediaHost($url) !== $provider || isset($seen[$url])) {
            break;
        }
        $seen[$url] = true;
        if ($provider === 'tiktok') {
            $player = tikTokPlayerUrl($url);
            if ($player !== null) {
                return $player;
            }
        } else {
            $path = (string) parse_url($url, PHP_URL_PATH);
            $pattern = $provider === 'threads'
                ? '~^/@[\w.]+/post/[\w-]+(?:/|$)~'
                : '~/(?:watch|video\.php|videos|reel|reels)(?:/|$)~';
            if (preg_match($pattern, $path)) {
                return $url;
            }
        }
        if (microtime(true) >= $deadline) {
            break;
        }
        [$status, $next] = requestMedia($url);
        if ($status < 300 || $status >= 400 || $next === '') {
            break;
        }
        $url = $next;
    }
    return null;
}

$deadline = microtime(true) + 8;
$resolved = expandMedia($url, $provider, $deadline);
if ($resolved === null && $provider === 'tiktok') {
    $candidates = [$url];
    if (strtolower((string) parse_url($url, PHP_URL_HOST)) === 'lite.tiktok.com') {
        $path = (string) parse_url($url, PHP_URL_PATH);
        if (preg_match('~^/t/[\w-]+/?$~D', $path)) {
            $standard = 'https://www.tiktok.com' . $path;
            $resolved = expandMedia($standard, $provider, $deadline);
            $candidates[] = $standard;
        }
    }
    foreach ($candidates as $candidate) {
        if ($resolved !== null || microtime(true) >= $deadline) {
            break;
        }
        // Ask TikTok for the ID only. The returned HTML is never used in the reader.
        [$status, , $body] = requestMedia('https://www.tiktok.com/oembed?url=' . rawurlencode($candidate), true);
        if ($status === 200) {
            $data = json_decode($body, true);
            $id = $data['embed_product_id'] ?? null;
            if (is_string($id) && preg_match('/^\d{15,25}$/D', $id)) {
                $resolved = 'https://www.tiktok.com/player/v1/' . $id;
            }
        }
    }
}

if ($resolved !== null) {
    echo json_encode(['url' => $resolved]);
} else {
    http_response_code(404);
    echo json_encode(['error' => 'unresolved']);
}
