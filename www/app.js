const byId = id => document.getElementById(id);
const { status, book, search, tag, contents, prev, next, position, count } =
  Object.fromEntries(['status', 'book', 'search', 'tag', 'contents', 'prev', 'next', 'position', 'count'].map(id => [id, byId(id)]));
let archive;
let recipes = [];
let visible = [];
const titleOrder = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });
let selected;
let loadVersion = 0;
let pageVersion = 0;
let urls = [];
let pageObserver;
const pageWindow = byId('page-window');
const indexPage = byId('index');
const leftPaper = byId('paper-left');
const rightPaper = byId('paper-right');
const goIndex = byId('go-index');
const readerMenu = byId('reader-menu');
const pinTag = byId('pin-tag');
const pinned = byId('pinned');
const videoDialog = byId('video-dialog');
const videoPlayer = byId('video-player');
const pinStorageKey = 'mecipe-book:pinned-tags';
const pinnedTags = new Set(readPinnedTags());
let availableTags = [];
let sheet = 0;
let sheets = 1;
const spreadLayout = matchMedia('(min-width: 920px)');
let leaves = [];
const fontDialog = byId('font-dialog');
const fontForm = byId('font-settings');
const fontStatus = byId('font-status');
const saveFonts = byId('save-fonts');
const fontSettingsKey = 'mecipe-book:fonts';
const fontSlots = [
  { key: 'ko', family: 'Selected Korean', range: 'U+1100-11FF, U+3130-318F, U+A960-A97F, U+AC00-D7FF, U+FFA0-FFDC' },
  { key: 'en', family: 'Selected English', range: 'U+0041-005A, U+0061-007A, U+00C0-024F, U+1E00-1EFF' },
  { key: 'number', family: 'Selected Numerals', range: 'U+0030-0039, U+FF10-FF19' },
];
const activeFonts = new Map();
let fontChoices = {};
let paginationSize = '';

function readPinnedTags() {
  try {
    const saved = JSON.parse(localStorage.getItem(pinStorageKey));
    return Array.isArray(saved) ? saved.filter(value => typeof value === 'string') : [];
  } catch {
    return [];
  }
}

function renderPinnedTags() {
  const currentIsPinned = pinnedTags.has(tag.value);
  pinTag.disabled = !tag.value;
  pinTag.setAttribute('aria-pressed', String(currentIsPinned));
  pinTag.textContent = currentIsPinned ? '해제' : '고정';
  const existing = [...pinned.children];
  const shown = availableTags.filter(value => pinnedTags.has(value));
  if (existing.length !== shown.length || existing.some((button, i) => button.dataset.tag !== shown[i])) {
    pinned.replaceChildren();
    shown.forEach(value => {
      const button = element('button', '#' + value, pinned);
      button.type = 'button';
      button.dataset.tag = value;
      button.addEventListener('click', () => chooseTag(tag.value === value ? '' : value));
    });
  }
  pinned.hidden = shown.length === 0;
  for (const button of pinned.children) {
    button.setAttribute('aria-pressed', String(button.dataset.tag === tag.value));
  }
}

function chooseTag(value) {
  readerMenu.close();
  tag.value = value;
  filter();
}
function showSheet() {
  const spread = spreadLayout.matches;
  const last = Math.min(sheets, sheet + (spread ? 2 : 1));
  const left = leaves[sheet] ?? indexPage;
  const right = spread ? leaves[sheet + 1] : undefined;
  pageWindow.classList.toggle('spread', spread);
  rightPaper.hidden = !spread;
  if (leftPaper.firstElementChild !== left) leftPaper.replaceChildren(left);
  if (rightPaper.firstElementChild !== (right ?? null)) rightPaper.replaceChildren(...(right ? [right] : []));

  leftPaper.dataset.folio = String(sheet + 1);
  rightPaper.dataset.folio = right ? String(sheet + 2) : '';
  const recipeIndex = visible.indexOf(selected);
  goIndex.hidden = !selected && sheet === 0;
  prev.disabled = !selected && sheet === 0;
  next.disabled = visible.length === 0 || (recipeIndex === visible.length - 1 && last === sheets);
  const folio = last > sheet + 1 ? (sheet + 1) + '–' + last : String(sheet + 1);
  position.textContent = !selected ? '목차 · ' + folio + '/' + sheets + '장' : (recipeIndex + 1) + '/' + visible.length + ' 레시피 · ' + folio + '/' + sheets + '장';
}
let turning = false;

function turn(direction) {
  if (turning) return;
  const target = sheet + direction * (spreadLayout.matches ? 2 : 1);
  const withinSection = target >= 0 && target < sheets;
  const recipe = visible[visible.indexOf(selected) + direction];
  const toIndex = Boolean(selected) && direction < 0 && sheet === 0 && selected === visible[0];
  if (!withinSection && !recipe && !toIndex) return;

  const version = pageVersion;
  const update = () => {
    if (version !== pageVersion) return;
    if (withinSection) {
      sheet = target;
      showSheet();
    } else {
      select(recipe, direction < 0);
    }
  };

  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    update();
    return;
  }

  turning = true;
  const root = document.documentElement;
  root.dataset.pageTurn = direction > 0 ? 'forward' : 'backward';
  if (typeof document.startViewTransition === 'function') {
    const transition = document.startViewTransition(update);
    transition.finished.then(finish, finish);
  } else {
    animatePageTurn(direction, update).then(finish, finish);
  }
  function finish() {
    delete root.dataset.pageTurn;
    turning = false;
  }
}
function turnFrame(direction, angle) {
  return {
    transform: 'perspective(1400px) rotateY(' + (-direction * angle) + 'deg)',
    transformOrigin: (direction > 0 ? 'left' : 'right') + ' center',
  };
}

function turningPaper(direction) {
  return spreadLayout.matches && direction > 0 ? rightPaper : leftPaper;
}

async function animatePageTurn(direction, update) {
  const spread = spreadLayout.matches;
  const outgoing = turningPaper(direction);
  if (typeof outgoing.animate !== 'function') {
    update();
    return;
  }
  const fold = outgoing.animate(
    [turnFrame(direction, 0), turnFrame(direction, 90)],
    { duration: spread ? 300 : 400, easing: 'ease-in', fill: 'forwards' },
  );
  await fold.finished;
  update();
  fold.cancel();
  if (spread) {
    const incoming = direction > 0 ? leftPaper : rightPaper;
    await incoming.animate([turnFrame(-direction, 90), turnFrame(-direction, 0)],
      { duration: 340, easing: 'ease-out' }).finished;
  }
}
const list = value => Array.isArray(value) ? value : [];
const normalize = value => String(value ?? '').normalize('NFC').toLocaleLowerCase('ko').trim();

function element(name, text, parent, className) {
  const node = document.createElement(name);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  parent?.append(node);
  return node;
}

async function load(sourceFactory) {
  const version = ++loadVersion;
  status.hidden = false;
  status.textContent = 'Mecipe 백업을 읽는 중입니다.';
  try {
    // Measure the contents pages only after the reading fonts have settled.
    const readingFonts = document.fonts
      ? Promise.allSettled(['600', '700'].flatMap(weight => [
          document.fonts.load(weight + ' 16px "Maru Buri"', '목차'),
          document.fonts.load(weight + ' 16px "Playfair Display"', 'Recipe'),
        ]))
      : Promise.resolve();
    const [loaded] = await Promise.all([Promise.resolve().then(sourceFactory).then(window.openMecipe), readingFonts, restoreFonts()]);
    if (version !== loadVersion) return;
    archive = loaded;
    recipes = archive.recipes;
    search.value = '';
    availableTags = [...new Set(recipes.flatMap(recipe => list(recipe.tags)))].sort((a, b) => String(a).localeCompare(b, 'ko'));
    tag.replaceChildren(new Option('모든 태그', ''), ...availableTags.map(value => new Option(value, value)));
    book.hidden = false;
    status.hidden = true;
    filter();
    const linked = /^#recipe-(\d+)$/.exec(location.hash);
    if (linked) select(recipes[Number(linked[1]) - 1]);
  } catch (error) {
    if (version !== loadVersion) return;
    status.textContent = error.message;
  }
}

function filter() {
  const terms = normalize(search.value).split(/\s+/).filter(Boolean);
  const matching = recipes.filter(recipe => {
    if (tag.value && !list(recipe.tags).includes(tag.value)) return false;
    const haystack = normalize([recipe.title, recipe.subtitle, ...list(recipe.tags), ...list(recipe.ingredients).map(item => typeof item === 'string' ? item : item?.name)].join(' '));
    return terms.every(term => haystack.includes(term));
  });
  visible = matching.sort((a, b) => titleOrder.compare(a.title, b.title));
  renderPinnedTags();
  select();
}

function hasRecipePhoto(recipe) {
  const hasPath = value => typeof value === 'string' && value.trim().length > 0;
  return hasPath(recipe.thumbnailPath) || list(recipe.steps).some(step => {
    const paths = step?.imagePath;
    return hasPath(paths) || list(paths).some(hasPath);
  });
}
function paginateIndex() {
  pageWindow.classList.toggle('spread', spreadLayout.matches);
  if (leftPaper.firstElementChild !== indexPage) leftPaper.replaceChildren(indexPage);
  count.textContent = visible.length + '개';
  contents.replaceChildren();
  indexPage.dataset.entry = '0';
  const pages = [indexPage];
  if (!visible.length) {
    element('p', recipes.length ? '검색 결과가 없습니다.' : '백업에 레시피가 없습니다.', contents);
    return pages;
  }

  const measure = createPageMeasure();
  const recipeNumbers = new Map(recipes.map((recipe, index) => [recipe, index + 1]));
  let current = indexPage;
  let nav = contents;
  try {
    visible.forEach((recipe, index) => {
      const link = element('a', null, nav);
      element('span', recipe.title, link);
      if (hasRecipePhoto(recipe)) {
        element('span', '사진 있음', link, 'sr-only');
        element('span', null, link, 'index-photo').setAttribute('aria-hidden', 'true');
      }
      link.href = '#recipe-' + recipeNumbers.get(recipe);
      link.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        select(recipe);
        leaves[0]?.querySelector('h2')?.focus({ preventScroll: true });
      });
      if ((current === indexPage || nav.children.length > 1) && nav.scrollHeight > nav.clientHeight) {
        if (current !== indexPage) current.remove();
        current = element('section', null, measure, 'index');
        current.dataset.entry = String(index);
        element('h2', '목차', element('div', null, current, 'index-toolbar index-toolbar-continuation'), 'sr-only');
        nav = element('nav', null, current, 'contents');
        nav.setAttribute('aria-label', '레시피 목차');
        nav.append(link);
        pages.push(current);
      }
    });
  } finally {
    if (current !== indexPage) current.remove();
    measure.remove();
  }
  return pages;
}
function select(recipe, lastSheet = false) {
  selected = recipe;
  render();
  if (lastSheet) {
    sheet = spreadLayout.matches ? sheets - 1 - (sheets - 1) % 2 : sheets - 1;
    showSheet();
  }
}
function picture(parent, path, alt, version, eager = false) {
  if (typeof path !== 'string' || !path) return;
  const img = element('img', null, parent);
  img.alt = alt;
  img.decoding = 'async';
  const currentArchive = archive;
  async function show() {
    try {
      const blob = await currentArchive.image(path);
      if (version !== pageVersion) return;
      const url = URL.createObjectURL(blob);
      urls.push(url);
      img.src = url;
    } catch {
      img.classList.add('photo-unavailable');
    }
  }
  if (eager || !pageObserver) show();
  else {
    img.loadMecipeImage = show;
    pageObserver.observe(img);
  }
}

function render() {
  const version = ++pageVersion;
  paginationSize = getPaginationSize();
  sheet = 0;
  pageObserver?.disconnect();
  pageObserver = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    if (version !== pageVersion) return;
    entries.filter(entry => entry.isIntersecting).forEach(({ target }) => {
      pageObserver.unobserve(target);
      target.loadMecipeImage();
    });
  }, { root: pageWindow, rootMargin: '0px 120px' }) : null;
  urls.forEach(url => URL.revokeObjectURL(url));
  urls = [];
  if (!selected) {
    leaves = paginateIndex();
    sheets = leaves.length;
    showSheet();
    return;
  }
  const page = document.createDocumentFragment();
  const recipe = selected;
  const intro = element('section', null, page, 'leaf recipe-intro');
  intro.tabIndex = 0;
  const heading = element('header', null, intro, 'recipe-heading');
  element('h2', recipe.title, heading).tabIndex = -1;
  if (recipe.subtitle) element('p', recipe.subtitle, heading, 'subtitle');
  if (list(recipe.tags).length) {
    const labels = element('ul', null, heading, 'tags');
    list(recipe.tags).forEach(value => {
      const button = element('button', '#' + value, element('li', null, labels));
      button.type = 'button';
      button.addEventListener('click', () => {
        search.value = '';
        chooseTag(value);
        tag.focus();
      });
    });
  }
  if (recipe.thumbnailPath) {
    const cover = element('div', null, intro, 'cover');
    picture(cover, recipe.thumbnailPath, recipe.title + ' 완성 사진', version, true);
  }

  const ingredients = list(recipe.ingredients).filter(Boolean);
  if (ingredients.length) paginateIngredients(ingredients, page);
  const steps = list(recipe.steps).filter(Boolean);
  if (steps.length) paginateSteps(steps, page, version);
  const links = list(recipe.links).filter(link => typeof link === 'string' && /^https?:\/\//i.test(link)).flatMap(link => {
    try { return [new URL(link)]; } catch { return []; }
  });
  if (recipe.memo || links.length) {
    const notes = element('section', null, page, 'leaf notes-page');
    notes.tabIndex = 0;
    if (recipe.memo) {
      element('h3', '메모', notes, 'leaf-title');
      element('p', recipe.memo, notes, 'memo');
    }
    if (links.length) {
      element('h3', '참고 링크', notes, 'leaf-title');
      const items = element('ul', null, notes, 'links');
      links.forEach((url, index) => {
        const row = element('li', null, items);
        const media = getVideoEmbed(url);
        if (media) {
          const label = media.name + ' 재생' + (links.length > 1 ? ' (' + (index + 1) + ')' : '');
          const button = element('button', label, row, 'video-link');
          button.type = 'button';
          button.setAttribute('aria-haspopup', 'dialog');
          button.addEventListener('click', () => openVideo(media));
        } else {
          const anchor = element('a', url.href, row);
          anchor.href = url.href;
          anchor.target = '_blank';
          anchor.rel = 'noopener noreferrer';
        }
      });
    }
  }
  leaves = Array.from(page.children);
  sheets = leaves.length;
  showSheet();
}

function getVideoEmbed(url) {
  const host = url.hostname.toLowerCase().replace(/^(www\.|m\.)/, '');
  const segments = url.pathname.split('/').filter(Boolean);

  if (host === 'youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com') {
    let id;
    if (host === 'youtu.be') id = segments[0];
    else if (segments[0] === 'watch') id = url.searchParams.get('v');
    else if (['shorts', 'live', 'embed', 'v'].includes(segments[0])) id = segments[1];
    if (!id || !/^[\w-]{11}$/.test(id)) return null;

    const source = new URL('https://www.youtube.com/embed/' + id);
    source.searchParams.set('playsinline', '1');
    const timestamp = url.searchParams.get('start') ?? url.searchParams.get('t') ?? '';
    const units = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i.exec(timestamp);
    const seconds = /^\d+$/.test(timestamp) ? Number(timestamp)
      : units ? Number(units[1] || 0) * 3600 + Number(units[2] || 0) * 60 + Number(units[3] || 0) : 0;
    if (Number.isSafeInteger(seconds) && seconds > 0) source.searchParams.set('start', String(seconds));
    return { service: 'youtube', name: 'YouTube 영상', source: source.href };
  }

  if (host === 'instagram.com' && ['p', 'reel', 'reels', 'tv'].includes(segments[0]) &&
      segments[1] && /^[\w-]+$/.test(segments[1])) {
    const type = segments[0] === 'reels' ? 'reel' : segments[0];
    return {
      service: 'instagram',
      name: 'Instagram 게시물',
      source: 'https://www.instagram.com/' + type + '/' + segments[1] + '/embed/',
    };
  }
  if (host === 'fb.watch' || (host === 'facebook.com' && /^\/share\/[vr]\//.test(url.pathname))) {
    return { service: 'facebook', name: 'Facebook 영상', resolve: 'https://' + host + url.pathname };
  }
  if (host === 'facebook.com' && segments.some(part => ['watch', 'video.php', 'videos', 'reel', 'reels'].includes(part))) {
    const source = new URL('https://www.facebook.com/plugins/video.php');
    source.searchParams.set('href', 'https://' + host + url.pathname + url.search);
    source.searchParams.set('show_text', 'false');
    return { service: 'facebook', name: 'Facebook 영상', source: source.href };
  }

  if (host === 'x.com' || host === 'twitter.com') {
    const match = /^\/(?:[\w]+|i\/web)\/status\/(\d+)(?:\/|$)/.exec(url.pathname);
    if (match) return {
      service: 'x',
      name: 'X 게시물',
      markup: '<blockquote class="twitter-tweet" data-conversation="none"><a href="https://twitter.com/i/web/status/' +
        match[1] + '"></a></blockquote><script async src="https://platform.twitter.com/widgets.js"></script>',
    };
  }

  if (host === 'threads.net' || host === 'threads.com') {
    if (/^\/share\/[\w-]+\/?$/.test(url.pathname)) {
      return { service: 'threads', name: 'Threads 게시물', resolve: 'https://www.' + host + url.pathname };
    }
    const match = /^\/@([\w.]+)\/post\/([\w-]+)(?:\/|$)/.exec(url.pathname);
    if (match) return {
      service: 'threads',
      name: 'Threads 게시물',
      markup: '<blockquote class="text-post-media" data-text-post-permalink="https://www.threads.com/@' +
        match[1] + '/post/' + match[2] + '/" data-text-post-version="0"></blockquote>' +
        '<script async src="https://www.threads.com/embed.js"></script>',
    };
  }

  if (['tiktok.com', 'lite.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com'].includes(host)) {
    const pathId = /\/(?:video|photo|player\/v1)\/(\d+)(?:\/|$)/.exec(url.pathname)?.[1];
    const sharedId = ['item_id', 'share_item_id', 'aweme_id']
      .map(key => url.searchParams.get(key)).find(value => /^\d{15,25}$/.test(value ?? ''));
    const id = pathId || sharedId;
    const name = host === 'lite.tiktok.com' ? 'TikTok Lite 영상' : 'TikTok 영상';
    if (id) return { service: 'tiktok', name, source: 'https://www.tiktok.com/player/v1/' + id };
    const short = /^\/(?:t\/)?([\w-]+)\/?$/.exec(url.pathname)?.[1];
    if (short && (host !== 'tiktok.com' || url.pathname.startsWith('/t/'))) {
      const resolverHost = host === 'tiktok.com' ? 'www.tiktok.com' : host;
      return { service: 'tiktok', name, resolve: 'https://' + resolverHost + url.pathname };
    }
  }
  return null;
}

function mountVideo(media) {
  const frame = element('iframe', null, videoPlayer);
  frame.title = media.name;
  frame.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
  frame.allowFullscreen = true;
  frame.referrerPolicy = 'strict-origin-when-cross-origin';
  if (media.markup) {
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.srcdoc = '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' + media.markup;
  } else {
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    frame.src = media.source;
  }
}

async function openVideo(media) {
  byId('video-title').textContent = media.name;
  videoDialog.dataset.service = media.service;
  videoPlayer.replaceChildren();
  videoDialog.showModal();
  if (!media.resolve) {
    mountVideo(media);
    return;
  }

  const message = element('p', '공유 링크를 확인하는 중입니다.', videoPlayer);
  message.setAttribute('role', 'status');
  try {
    const response = await fetch('media-link.php?url=' + encodeURIComponent(media.resolve), { cache: 'no-store' });
    const result = await response.json().catch(() => null);
    if (result?.error === 'curl_unavailable') {
      message.textContent = 'NAS Web Station의 PHP 프로필에서 cURL 확장을 활성화해 주세요.';
      return;
    }
    if (!result && response.status === 404) {
      message.textContent = 'NAS에 media-link.php 파일이 있는지 확인해 주세요.';
      return;
    }
    const resolved = response.ok && typeof result?.url === 'string' ? getVideoEmbed(new URL(result.url)) : null;
    if (!resolved || resolved.resolve || resolved.service !== media.service) throw new Error('Unsupported share destination');
    if (!videoDialog.open || message.parentElement !== videoPlayer) return;
    message.remove();
    mountVideo({ ...resolved, name: media.name });
  } catch {
    message.textContent = '공유 링크에서 영상 주소를 확인할 수 없습니다. 앱에서 재생되는 영상이라면 전체 영상 주소를 참고 링크에 넣어 보세요.';
  }
}
function createPageMeasure() {
  pageWindow.classList.toggle('spread', spreadLayout.matches);
  const measure = element('div', null, pageWindow, 'paper page-measure');
  measure.setAttribute('aria-hidden', 'true');
  measure.inert = true;
  return measure;
}

function paginateIngredients(ingredients, page) {
  const measure = createPageMeasure();
  let leaf;
  let items;

  function startPage(index) {
    leaf = element('section', null, measure, 'leaf ingredient-page');
    leaf.dataset.ingredient = String(index);
    leaf.tabIndex = 0;
    element('h3', '재료', leaf, 'leaf-title');
    items = element('ul', null, leaf, 'ingredients');
  }

  try {
    startPage(0);
    ingredients.forEach((item, index) => {
      const row = element('li', null, items);
      element('span', typeof item === 'string' ? item : item.name, row);
      if (item.amount) element('span', item.amount, row);
      if (items.children.length > 1 && leaf.scrollHeight > leaf.clientHeight) {
        page.append(leaf);
        startPage(index);
        items.append(row);
      }
    });
    page.append(leaf);
  } finally {
    measure.remove();
  }
}
function paginateSteps(steps, page, version) {
  const measure = createPageMeasure();

  let leaf;
  let panels;
  let photoStep = 0;

  function startPage(index) {
    leaf = element('section', null, measure, 'leaf method-page');
    leaf.dataset.step = String(index);
    leaf.tabIndex = 0;
    element('h3', '만드는 법', leaf, 'leaf-title');
    panels = element('div', null, leaf, 'step-panels');
  }

  try {
    startPage(0);
    steps.forEach((step, index) => {
      const paths = (typeof step.imagePath === 'string' ? [step.imagePath] : list(step.imagePath))
        .filter(path => typeof path === 'string' && path.trim());
      const number = index + 1;
      const panel = element('section', null, panels, 'step-panel');
      const copy = element('div', null, panel, 'step-copy');
      element('h4', number + '단계', copy);
      if (step.content) element('p', step.content, copy, 'step-text');
      if (paths.length) {
        panel.classList.add('illustrated-step');
        if (photoStep++ % 2) panel.classList.add('photos-on-right');
        const layout = paths.length === 1 ? ' photo-single' : paths.length === 2 ? ' photo-pair' : '';
        const photos = element('div', null, panel, 'photos' + layout);
        paths.forEach((path, j) => {
          const frame = element('figure', null, photos, 'photo-frame');
          picture(frame, path, number + '단계 사진 ' + (j + 1), version);
        });
      }
      if (panels.children.length > 1 && leaf.scrollHeight > leaf.clientHeight) {
        page.append(leaf);
        startPage(index);
        panels.append(panel);
      }
    });
    page.append(leaf);
  } finally {
    measure.remove();
  }
}
async function bundledBackup() {
  const sourceVersion = loadVersion;
  let url = 'latest-backup.php';
  let response = await fetch(url, { method: 'HEAD', cache: 'no-store' });
  const nasEndpoint = response.headers.get('x-mecipe-endpoint') === '1';
  if (!nasEndpoint && response.status === 404) {
    url = 'recipe/2026_11_30.mecipe';
    response = await fetch(url, { method: 'HEAD', cache: 'no-store' });
  }
  if (nasEndpoint && response.status === 404) throw new Error('NAS의 mecipe 폴더에 백업 파일이 없습니다.');
  if (nasEndpoint && response.status === 503) throw new Error('NAS 백업 폴더나 파일을 읽을 수 없습니다. 폴더와 읽기 권한을 확인해 주세요.');

  const size = Number(response.headers.get('content-length'));
  const version = nasEndpoint ? response.headers.get('etag') : null;
  if (!response.ok || !size || (nasEndpoint && !version) || response.headers.get('accept-ranges') !== 'bytes') {
    throw new Error('기본 백업을 열 수 없습니다.');
  }
  return {
    size,
    slice(start, end) {
      return { async arrayBuffer() {
        const range = start + '-' + (end - 1);
        const headers = { Range: 'bytes=' + range };
        if (version) headers['If-Match'] = version;
        const part = await fetch(url, { headers, cache: 'no-store' });
        if (part.status === 412) {
          await part.body?.cancel();
          const message = 'NAS 백업이 갱신되었습니다. 새로고침하면 최신 백업을 열 수 있습니다.';
          if (archive && sourceVersion === loadVersion) {
            status.textContent = message;
            status.hidden = false;
          }
          throw new Error(message);
        }
        if (part.status !== 206 || part.headers.get('content-range') !== 'bytes ' + range + '/' + size) {
          await part.body?.cancel();
          throw new Error('기본 백업을 읽을 수 없습니다.');
        }
        return part.arrayBuffer();
      } };
    },
  };
}
videoDialog.addEventListener('close', () => videoPlayer.replaceChildren());
search.addEventListener('input', filter);
tag.addEventListener('change', filter);
prev.addEventListener('click', () => turn(-1));
next.addEventListener('click', () => turn(1));
goIndex.addEventListener('click', () => {
  readerMenu.close();
  select();
  byId('index-title').focus({ preventScroll: true });
});
pinTag.addEventListener('click', () => {
  if (!tag.value) return;
  if (pinnedTags.has(tag.value)) pinnedTags.delete(tag.value);
  else pinnedTags.add(tag.value);
  try {
    localStorage.setItem(pinStorageKey, JSON.stringify([...pinnedTags]));
  } catch {
    // Keep pins available for this session if browser storage is unavailable.
  }
  renderPinnedTags();
});
function isFontFile(value) {
  return typeof value === 'string' && /\.(ttf|otf|woff2?)$/i.test(value) &&
    value.split('/').every(part => /^[^./\\][^/\\]*$/.test(part));
}

function fontSource(file) {
  return 'url("fonts/' + file.split('/').map(encodeURIComponent).join('/') + '")';
}
async function applyFonts(choices) {
  const loaded = await Promise.all(fontSlots.map(async slot => {
    const file = choices[slot.key];
    if (!file) return { ...slot, file: '' };
    if (!isFontFile(file)) throw new Error('Invalid font filename');
    const current = activeFonts.get(slot.key);
    if (current?.file === file) return current;
    const face = new FontFace(slot.family, fontSource(file), {
      unicodeRange: slot.range,
    });
    return { ...slot, file, face: await face.load() };
  }));

  for (const slot of loaded) {
    const current = activeFonts.get(slot.key);
    if (slot === current) continue;
    if (current) document.fonts.delete(current.face);
    if (slot.face) {
      document.fonts.add(slot.face);
      activeFonts.set(slot.key, slot);
    } else activeFonts.delete(slot.key);
  }
  fontChoices = Object.fromEntries(loaded.map(slot => [slot.key, slot.file]));
}

async function restoreFonts() {
  try {
    const saved = JSON.parse(localStorage.getItem(fontSettingsKey));
    if (saved) await applyFonts(saved);
  } catch {
    // Use the built-in fonts when a saved file is unavailable.
  }
}

const previewFonts = new Map();
const previewSamples = { ko: '가나다', en: 'Abc', number: '123' };

function loadFontPreview(node) {
  const file = node.dataset.font;
  if (!file) return;
  if (!previewFonts.has(file)) {
    const family = 'Font Preview ' + previewFonts.size;
    const face = new FontFace(family, fontSource(file));
    previewFonts.set(file, face.load().then(loaded => {
      document.fonts.add(loaded);
      return family;
    }).catch(() => null));
  }
  previewFonts.get(file).then(family => {
    if (family && node.dataset.font === file) {
      node.style.fontFamily = '"' + family + '", sans-serif';
    }
  });
}

const fontPreviewObserver = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (entry.isIntersecting) {
      fontPreviewObserver.unobserve(entry.target);
      loadFontPreview(entry.target);
    }
  }
}) : null;

function previewFont(node, file) {
  node.dataset.font = file;
  if (!file) return;
  if (fontPreviewObserver) fontPreviewObserver.observe(node);
  else loadFontPreview(node);
}

function fontName(file) {
  return file ? file.split('/').at(-1).replace(/\.[^.]+$/, '') : '기본 글꼴';
}

function fillFontOptions(files) {
  fontPreviewObserver?.disconnect();
  for (const { key } of fontSlots) {
    const picker = byId('font-' + key);
    const input = picker.querySelector('input');
    const summary = picker.querySelector('summary');
    const selection = picker.querySelector('.font-selection');
    const list = picker.querySelector('.font-options');

    function choose(file) {
      input.value = file;
      selection.textContent = fontName(file);
      selection.title = file;
      selection.style.removeProperty('font-family');
      previewFont(selection, file);
      for (const option of list.children) {
        option.setAttribute('aria-pressed', String(option.value === file));
      }
    }

    const saved = fontChoices[key] || '';
    const choices = [...new Set(['', ...files, saved])];
    picker.open = false;
    list.replaceChildren();
    for (const file of choices) {
      const option = element('button', null, list, 'font-option');
      option.type = 'button';
      option.value = file;
      const name = element('span', fontName(file), option);
      const sample = element('span', previewSamples[key], option);
      sample.setAttribute('aria-hidden', 'true');
      previewFont(name, file);
      previewFont(sample, file);
      if (file.includes('/')) element('small', file.slice(0, file.lastIndexOf('/')), option);
      option.addEventListener('click', () => {
        choose(file);
        picker.open = false;
        summary.focus();
      });
    }
    choose(saved);
  }
}
byId('open-reader-menu').addEventListener('click', () => readerMenu.showModal());
byId('close-reader-menu').addEventListener('click', () => readerMenu.close());
readerMenu.addEventListener('click', event => {
  const bounds = readerMenu.getBoundingClientRect();
  if (event.target === readerMenu &&
      (event.clientX < bounds.left || event.clientX > bounds.right ||
       event.clientY < bounds.top || event.clientY > bounds.bottom)) readerMenu.close();
});
byId('open-fonts').addEventListener('click', async () => {
  readerMenu.close();
  fillFontOptions([]);
  saveFonts.disabled = true;
  fontStatus.textContent = '글꼴 목록을 읽는 중입니다.';
  fontStatus.hidden = false;
  fontDialog.showModal();
  try {
    const response = await fetch('font-list.php', { cache: 'no-store' });
    if (!response.ok) throw new Error('Font list unavailable');
    const files = await response.json();
    if (!Array.isArray(files)) throw new Error('Invalid font list');
    fillFontOptions(files.filter(isFontFile).sort(titleOrder.compare));
    fontStatus.hidden = true;
  } catch {
    fontStatus.textContent = '글꼴 목록을 읽을 수 없습니다.';
  } finally {
    saveFonts.disabled = false;
  }
});
byId('cancel-fonts').addEventListener('click', () => fontDialog.close());
fontForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (saveFonts.disabled) return;
  saveFonts.disabled = true;
  fontStatus.textContent = '선택한 글꼴을 적용하는 중입니다.';
  fontStatus.hidden = false;
  try {
    await applyFonts(Object.fromEntries(new FormData(fontForm)));
    try { localStorage.setItem(fontSettingsKey, JSON.stringify(fontChoices)); } catch {}
    paginationSize = '';
    repaginate();
    fontDialog.close();
  } catch {
    fontStatus.textContent = '선택한 글꼴을 열 수 없습니다. 다른 글꼴을 선택해 주세요.';
  } finally {
    saveFonts.disabled = false;
  }
});
function getPaginationSize() {
  return [pageWindow.clientWidth, pageWindow.clientHeight, spreadLayout.matches].join('/');
}

function repaginate() {
  if (book.hidden || !pageWindow.clientHeight || paginationSize === getPaginationSize()) return;
  const current = leaves[sheet];
  const step = Number(current?.dataset.step);
  const entry = Number(current?.dataset.entry);
  const ingredient = Number(current?.dataset.ingredient);
  const wasNotes = current?.classList.contains('notes-page');
  render();
  if (wasNotes) sheet = sheets - 1;
  else if (Number.isInteger(ingredient)) sheet = leaves.findLastIndex(leaf => Number(leaf.dataset.ingredient) <= ingredient);
  else if (Number.isInteger(entry)) sheet = leaves.findLastIndex(leaf => Number(leaf.dataset.entry) <= entry);
  else if (Number.isInteger(step)) {
    sheet = leaves.findLastIndex(leaf => Number(leaf.dataset.step) <= step);
  }
  if (spreadLayout.matches) sheet -= sheet % 2;
  showSheet();
}

const reader = pageWindow.closest('.reader');
let pageDrag;
let suppressDragClick = false;

reader.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0) return;
  suppressDragClick = false;
  if (pageDrag || turning ||
      event.target.closest('input, select, textarea, label, [contenteditable]')) return;

  pageDrag = { id: event.pointerId, x: event.clientX, y: event.clientY };
});

window.addEventListener('pointermove', event => {
  if (pageDrag?.id !== event.pointerId) return;
  const dx = event.clientX - pageDrag.x;
  const dy = event.clientY - pageDrag.y;
  if (!pageDrag.horizontal && Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
    endPageDrag(event);
    return;
  }
  if (!pageDrag.horizontal) {
    if (Math.abs(dx) <= 10 || Math.abs(dx) <= Math.abs(dy)) return;
    pageDrag.horizontal = true;
    reader.setPointerCapture(event.pointerId);
  }

  event.preventDefault();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const direction = dx < 0 ? 1 : -1;
  const paper = turningPaper(direction);
  pageDrag.paper?.style.removeProperty('transform');
  pageDrag.paper?.style.removeProperty('transform-origin');
  pageDrag.paper = null;
  if ((direction > 0 ? next : prev).disabled) return;

  const angle = Math.min(32, Math.abs(dx) / Math.max(paper.clientWidth, 1) * 85);
  const frame = turnFrame(direction, angle);
  paper.style.transform = frame.transform;
  paper.style.transformOrigin = frame.transformOrigin;
  pageDrag.paper = paper;
});

function endPageDrag(event) {
  if (pageDrag?.id !== event.pointerId) return;
  const drag = pageDrag;
  pageDrag = null;
  drag.paper?.style.removeProperty('transform');
  drag.paper?.style.removeProperty('transform-origin');
  if (reader.hasPointerCapture(event.pointerId)) reader.releasePointerCapture(event.pointerId);
  if (event.type !== 'pointerup' || !drag.horizontal) return;

  suppressDragClick = true;
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  const threshold = Math.min(48, Math.max(24, pageWindow.clientWidth * 0.06));
  if (Math.abs(dx) >= threshold && Math.abs(dx) > Math.abs(dy) * 1.15) {
    const direction = dx < 0 ? 1 : -1;
    if (!(direction > 0 ? next : prev).disabled) turn(direction);
  }
}

window.addEventListener('pointerup', endPageDrag);
window.addEventListener('pointercancel', endPageDrag);
reader.addEventListener('lostpointercapture', event => {
  if (event.target === reader) endPageDrag(event);
});
reader.addEventListener('dragstart', event => {
  if (pageDrag) event.preventDefault();
});
reader.addEventListener('click', event => {
  if (!suppressDragClick || event.detail === 0) return;
  suppressDragClick = false;
  event.preventDefault();
  event.stopPropagation();
}, true);

new ResizeObserver(repaginate).observe(pageWindow);
spreadLayout.addEventListener('change', repaginate);
document.addEventListener('keydown', event => {
  if (book.hidden || book.inert || readerMenu.open || videoDialog.open || fontDialog.open || event.altKey || event.ctrlKey || event.metaKey ||
      event.target.closest?.('input, select')) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    turn(event.key === 'ArrowLeft' ? -1 : 1);
  }
});
async function selectCover() {
  const response = await fetch('cover-list.php', { cache: 'no-store' });
  if (!response.ok) return null;
  const files = await response.json();
  if (!Array.isArray(files)) return null;

  const covers = files.filter(file => typeof file === 'string' && /^[^./\\][^/\\]*\.(jpe?g|png|webp|avif)$/i.test(file));
  if (!covers.length) return null;

  let previous;
  try { previous = localStorage.getItem('mecipe-book:previous-cover'); } catch {}
  const alternatives = covers.filter(file => file !== previous);
  const candidates = alternatives.length ? alternatives : covers;
  const file = candidates[Math.floor(Math.random() * candidates.length)];
  const path = 'covers/' + encodeURIComponent(file);
  const image = new Image();
  image.src = path;
  await image.decode();
  return { file, path };
}

async function prepareCover() {
  const cover = await Promise.race([
    selectCover().catch(() => null),
    new Promise(resolve => setTimeout(resolve, 1600, null)),
  ]);
  if (!cover) return;
  document.documentElement.style.setProperty('--cover-photo', 'url("' + cover.path + '")');
  try { localStorage.setItem('mecipe-book:previous-cover', cover.file); } catch {}
}

async function openBook() {
  const splash = byId('splash');
  if (location.protocol === 'file:') {
    status.textContent = 'NAS 주소로 접속하거나 프로젝트 폴더에서 node server.mjs를 실행해 주세요.';
  } else {
    const started = performance.now();
    await Promise.all([load(bundledBackup), prepareCover()]);
    if (!book.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const remaining = Math.max(0, 600 - (performance.now() - started));
      await new Promise(resolve => setTimeout(resolve, remaining));
      if (typeof splash.animate === 'function') {
        await splash.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: 180,
          easing: 'ease-out',
          fill: 'forwards',
        }).finished.catch(() => {});
      }
    }
  }
  splash.hidden = true;
  book.inert = false;
}

openBook();

if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./sw.js').catch(error => {
    console.warn('Mecipe Book service worker registration failed.', error);
  });
}
