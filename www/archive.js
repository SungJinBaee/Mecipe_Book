/* Read individual entries without loading the entire Mecipe backup. */
window.openMecipe = async function openMecipe(source) {
  const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const read = async (start, length) => {
    if (start < 0 || length < 0 || start + length > source.size) throw new Error('백업 범위가 올바르지 않습니다.');
    const bytes = new Uint8Array(await source.slice(start, start + length).arrayBuffer());
    if (bytes.length !== length) throw new Error('백업을 끝까지 읽지 못했습니다.');
    return bytes;
  };
  const tailStart = Math.max(0, source.size - 65557);
  const tail = view(await read(tailStart, source.size - tailStart));
  let end = tail.byteLength - 22;
  while (end >= 0 && !(tail.getUint32(end, true) === 0x06054b50 && end + 22 + tail.getUint16(end + 20, true) === tail.byteLength)) end--;
  if (end < 0 || tail.getUint16(end + 4, true) || tail.getUint16(end + 6, true)) throw new Error('Mecipe ZIP 백업을 확인해 주세요.');
  const count = tail.getUint16(end + 10, true);
  const length = tail.getUint32(end + 12, true);
  const offset = tail.getUint32(end + 16, true);
  if (count === 65535 || length > 16 * 1024 * 1024 || offset + length > tailStart + end) throw new Error('지원하지 않는 백업 형식입니다.');
  const directory = await read(offset, length);
  const headers = view(directory);
  const decoder = new TextDecoder();
  const entries = new Map();
  let position = 0;
  for (let i = 0; i < count; i++) {
    if (position + 46 > length || headers.getUint32(position, true) !== 0x02014b50) throw new Error('백업 목록을 읽을 수 없습니다.');
    const nameLength = headers.getUint16(position + 28, true);
    const next = position + 46 + nameLength + headers.getUint16(position + 30, true) + headers.getUint16(position + 32, true);
    if (next > length) throw new Error('백업 목록이 손상되었습니다.');
    entries.set(decoder.decode(directory.subarray(position + 46, position + 46 + nameLength)), {
      flags: headers.getUint16(position + 8, true),
      method: headers.getUint16(position + 10, true),
      compressed: headers.getUint32(position + 20, true),
      size: headers.getUint32(position + 24, true),
      start: headers.getUint32(position + 42, true),
    });
    position = next;
  }

  async function entry(path, type) {
    const item = entries.get(path);
    if (!item) throw new Error('백업에 해당 파일이 없습니다.');
    const limit = 64 * 1024 * 1024;
    if (item.flags & 1 || item.size > limit || item.compressed > limit || ![0, 8].includes(item.method)) throw new Error('지원하지 않는 압축 항목입니다.');
    const header = view(await read(item.start, 30));
    if (header.getUint32(0, true) !== 0x04034b50) throw new Error('압축 항목이 손상되었습니다.');
    const start = item.start + 30 + header.getUint16(26, true) + header.getUint16(28, true);
    if (start + item.compressed > offset) throw new Error('압축 항목의 범위가 올바르지 않습니다.');
    const bytes = await read(start, item.compressed);
    if (item.method === 0) {
      if (bytes.length !== item.size) throw new Error('압축 항목 크기가 올바르지 않습니다.');
      return new Blob([bytes], { type });
    }
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > item.size) throw new Error('압축 항목 크기가 올바르지 않습니다.');
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    if (total !== item.size) throw new Error('압축 항목 크기가 올바르지 않습니다.');
    return new Blob(chunks, { type });
  }

  const recipes = JSON.parse(await (await entry('data.json')).text());
  if (!Array.isArray(recipes) || recipes.some(recipe => !recipe || typeof recipe.title !== 'string')) throw new Error('레시피 목록 형식이 올바르지 않습니다.');
  return { recipes, image: path => entry(path, /\.png$/i.test(path) ? 'image/png' : /\.webp$/i.test(path) ? 'image/webp' : 'image/jpeg') };
};
