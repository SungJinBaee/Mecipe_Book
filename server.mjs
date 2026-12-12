import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { lstat, readdir, realpath } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const backupDirectory = new URL('file:///home/coder/mecipe/');

const routes = new Map([
  ['/', ['www/index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['www/index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['www/style.css', 'text/css; charset=utf-8']],
  ['/archive.js', ['www/archive.js', 'text/javascript; charset=utf-8']],
  ['/icon.png', ['www/icon.png', 'image/png']],
  ['/cover.jpg', ['www/cover.jpg', 'image/jpeg']],
  ['/app.js', ['www/app.js', 'text/javascript; charset=utf-8']],
  ['/manifest.webmanifest', ['www/manifest.webmanifest', 'application/manifest+json']],
  ['/sw.js', ['www/sw.js', 'text/javascript; charset=utf-8']],
  ['/icon-192.png', ['www/icon-192.png', 'image/png']],
  ['/icon-512.png', ['www/icon-512.png', 'image/png']],
]);

const assetTypes = {
  covers: new Map([
    ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['png', 'image/png'],
    ['webp', 'image/webp'], ['avif', 'image/avif'],
  ]),
  fonts: new Map([
    ['ttf', 'font/ttf'], ['otf', 'font/otf'], ['woff', 'font/woff'], ['woff2', 'font/woff2'],
  ]),
};
const assetLists = new Map([['/cover-list.php', 'covers'], ['/font-list.php', 'fonts']]);

function validAssetPath(folder, parts) {
  return (folder === 'fonts' || parts.length === 1) &&
    parts.every(part => /^[^./\\][^/\\]*$/.test(part));
}

function assetType(folder, name) {
  const match = /^[^./\\][^/\\]*\.([a-z0-9]+)$/i.exec(name);
  return match && assetTypes[folder].get(match[1].toLowerCase());
}
async function findLatestBackup() {
  let entries;
  try {
    entries = await readdir(backupDirectory, { withFileTypes: true });
  } catch {
    return null;
  }

  let latest = null;
  for (const entry of entries) {
    if (!entry.isFile() || !/^[^.].*\.mecipe$/is.test(entry.name)) continue;

    const file = new URL(encodeURIComponent(entry.name), backupDirectory);
    const info = await lstat(file).catch(() => null);
    if (!info?.isFile()) continue;

    if (!latest || info.mtimeMs > latest.modified ||
        (info.mtimeMs === latest.modified && entry.name > latest.name)) {
      latest = { file, modified: info.mtimeMs, name: entry.name };
    }
  }
  return latest?.file ?? null;
}

const backup = await findLatestBackup();
if (backup) routes.set('/recipe/2026_11_30.mecipe', [backup, 'application/octet-stream']);

const server = createServer(async (request, response) => {
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const pathname = request.url.split('?')[0];
  const listFolder = assetLists.get(pathname);
  if (listFolder) {
    const root = fileURLToPath(new URL('www/' + listFolder + '/', import.meta.url));
    let entries;
    try {
      entries = await readdir(root, { withFileTypes: true, recursive: listFolder === 'fonts' });
    } catch {
      entries = [];
    }
    const files = entries.flatMap(entry => {
      if (!entry.isFile() || !assetType(listFolder, entry.name)) return [];
      const parent = relative(root, entry.parentPath);
      const parts = parent ? [...parent.split(sep), entry.name] : [entry.name];
      return validAssetPath(listFolder, parts) ? [parts.join('/')] : [];
    });
    const json = JSON.stringify(files);
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(request.method === 'HEAD' ? undefined : json);
    return;
  }

  let route = routes.get(pathname);
  const asset = /^\/(covers|fonts)\/(.+)$/.exec(pathname);
  if (asset) {
    try {
      const [, folder, encoded] = asset;
      const parts = encoded.split('/').map(decodeURIComponent);
      const name = parts.at(-1);
      const type = assetType(folder, name);
      if (type && validAssetPath(folder, parts)) route = ['www/' + folder + '/' + parts.map(encodeURIComponent).join('/'), type];
    } catch {
      // Malformed URL encoding is handled by the missing route response.
    }
  }
  if (!route) {
    response.writeHead(404).end();
    return;
  }
  const [path, type] = route;
  let file = new URL(path, import.meta.url);
  let info;
  try {
    info = await lstat(file);
    if (asset && info.isFile()) {
      const root = await realpath(new URL('www/' + asset[1] + '/', import.meta.url));
      const resolved = await realpath(file);
      const withinRoot = relative(root, resolved);
      if (withinRoot === '..' || withinRoot.startsWith('..' + sep) || isAbsolute(withinRoot)) {
        response.writeHead(404).end();
        return;
      }
      file = resolved;
    }
  } catch {
    response.writeHead(404).end();
    return;
  }
  if (!info.isFile()) {
    response.writeHead(404).end();
    return;
  }
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  const range = request.headers.range;
  let start = 0;
  let end = info.size - 1;
  if (range) {
    const parts = /^bytes=(\d+)-(\d*)$/.exec(range);
    if (parts) {
      start = Number(parts[1]);
      if (parts[2]) end = Math.min(Number(parts[2]), end);
    }
    if (!parts || start > end) {
      response.writeHead(416, { 'Content-Range': 'bytes */' + info.size }).end();
      return;
    }
    headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`;
  }
  headers['Content-Length'] = end - start + 1;
  response.writeHead(range ? 206 : 200, headers);
  if (request.method === 'HEAD' || info.size === 0) response.end();
  else {
    const stream = createReadStream(file, { start, end });
    stream.on('error', () => response.destroy());
    response.on('close', () => stream.destroy());
    stream.pipe(response);
  }
});

const port = Number(process.env.MECIPE_PORT ?? 4173);
server.listen(port, '127.0.0.1', () => {
  console.log('Mecipe Book: http://127.0.0.1:' + server.address().port);
});
