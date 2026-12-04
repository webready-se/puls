#!/usr/bin/env node
// Dashboard smoke test: seed a demo DB, serve it, drive headless Chrome over the
// DevTools protocol and fail on any JavaScript error or missing UI element.
//
// Usage: node scripts/smoke.mjs        (CHROME=/path/to/chrome to override)
// Needs: Node 22+ (built-in WebSocket), PHP with pdo_sqlite, Chrome or Chromium.
// No npm dependencies: this is a dev tool, Puls itself stays dependency-free.

import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// Ports nothing listens on, from the system, so a server another project runs on this
// machine never answers in place of ours
const freePort = () => new Promise((resolve, reject) => {
  const srv = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = srv.address();
    srv.close(() => resolve(port));
  });
});
const PHP_PORT = await freePort();
const CDP_PORT = await freePort();
// Seed, server and browser run in a zone other than UTC, so a time read as UTC shows up
const TIMEZONE = 'Europe/Stockholm';
const tmp = mkdtempSync(join(tmpdir(), 'puls-smoke-'));
const dbPath = join(tmp, 'smoke.sqlite');
const children = [];

function findChrome() {
  const candidates = [
    process.env.CHROME,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error('Chrome not found. Set CHROME=/path/to/chrome');
  return found;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForHttp(url, tries = 50) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return r;
    } catch {}
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function cleanup() {
  await Promise.all(children.map((c) => new Promise((resolve) => {
    if (c.exitCode !== null) return resolve();
    c.once('exit', resolve);
    try { c.kill('SIGKILL'); } catch { resolve(); }
  })));
  // Chrome can still be flushing its profile for a moment after exit
  try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
}

async function main() {
  // 1. Seed a demo DB with the old schema; the first request runs every migration on it
  const seed = execFileSync('php', ['-d', `date.timezone=${TIMEZONE}`, join(root, 'scripts/seed-demo.php'), dbPath], { encoding: 'utf8' });
  const token = seed.match(/Share token: ([a-f0-9]+)/)?.[1];
  if (!token) throw new Error('Seed did not print a share token');

  // 2. Serve it
  const usersFile = join(tmp, 'users.json');
  execFileSync('php', ['-r', 'file_put_contents($argv[1], json_encode(["smoke" => ["password" => password_hash("smoke-pass", PASSWORD_BCRYPT, ["cost" => 4]), "sites" => []]]));', usersFile]);
  const env = { ...process.env, DB_PATH: dbPath, USERS_FILE: usersFile, TIMEZONE };
  // Two sites in a group and one without: the picker and the overview list them under group headers
  execFileSync('php', [join(root, 'puls'), 'sites:group', 'Shops', 'demo.example.com', 'shop.example.com'], { env });
  children.push(spawn('php', ['-S', `localhost:${PHP_PORT}`, '-t', join(root, 'public')], { env, stdio: 'ignore' }));
  const base = `http://localhost:${PHP_PORT}`;
  await waitForHttp(`${base}/?health`);

  // 3. Data for today's features: versioned events (release markers, @version) and a saved breakdown
  const post = (body, ua) => fetch(`${base}/?event`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': ua },
    body: JSON.stringify(body),
  });
  for (let i = 0; i < 3; i++) {
    await post({ event_name: 'cta_click', site: 'demo.example.com', page_path: '/', app_version: '9.9.' + i, event_data: { location: 'smoke' + i } }, `Mozilla/5.0 Smoke/${i}`);
  }
  execFileSync('php', ['-d', `date.timezone=${TIMEZONE}`, '-r', `
    $db = new PDO('sqlite:' . $argv[1]);
    $now = date('Y-m-d H:i:s');
    // Campaigns as Meta's ads and Google Ads tag them, many enough to be in the top ten
    $ads = $db->prepare("INSERT INTO pageviews (site, path, visitor_hash, utm_source, utm_medium, utm_campaign, created_at) VALUES ('demo.example.com', '/', ?, ?, ?, 'smoke-ads', ?)");
    foreach ([['ig', 'paid'], ['fb', 'paid'], ['google', 'cpc']] as [$source, $medium]) {
        for ($i = 0; $i < 400; $i++) $ads->execute(["ads-{$source}-{$i}", $source, $medium, $now]);
    }
    $db->exec("INSERT INTO breakdowns (site, label, event_name, group_key, created_at) VALUES ('demo.example.com', 'Smoke card', 'cta_click', 'location', '$now')");
    // A second card, so the logged-in view can arrange them
    $db->exec("INSERT INTO breakdowns (site, label, event_name, group_key, created_at) VALUES ('demo.example.com', 'Versions', 'cta_click', '@version', '$now')");
    // More than five values, so the card offers Show all
    $more = $db->prepare("INSERT INTO events (site, event_name, page_path, event_data, visitor_hash, created_at) VALUES ('demo.example.com', 'cta_click', '/', ?, ?, '$now')");
    for ($i = 0; $i < 6; $i++) $more->execute([json_encode(['location' => 'extra' . $i]), 'extra-' . $i]);
    // Hostile names from the public endpoints must render as text, never as markup or script
    $hostile = 'x"><img src=x onerror="window.__xss=1">' . "');window.__xss=2;('";
    $ev = $db->prepare("INSERT INTO events (site, event_name, page_path, visitor_hash, created_at) VALUES ('demo.example.com', ?, '/', ?, '$now')");
    for ($i = 0; $i < 40; $i++) $ev->execute([$hostile, 'xss-' . $i]);
    $pv = $db->prepare("INSERT INTO pageviews (site, path, visitor_hash, created_at) VALUES ('demo.example.com', ?, ?, '$now')");
    for ($i = 0; $i < 400; $i++) $pv->execute(['/' . $hostile, 'xss-' . $i]);
    // A path a spreadsheet would read as a formula: the CSV export must defuse it
    for ($i = 0; $i < 450; $i++) $pv->execute(['=HYPERLINK("https://example.com","x")', 'csv-' . $i]);
    // Annotations: a range, a label that needs escaping, and one on the release day (stacked labels)
    $note = $db->prepare("INSERT INTO annotations (site, date, end_date, label, created_at) VALUES ('demo.example.com', ?, ?, ?, '$now')");
    $note->execute([date('Y-m-d', strtotime('-6 days')), date('Y-m-d', strtotime('-4 days')), 'Smoke campaign']);
    $note->execute([date('Y-m-d', strtotime('-2 days')), null, 'Say "hi" <b>bold</b>']);
    $note->execute([date('Y-m-d'), null, 'Smoke film']);
    // Posts: two on one day (one with markup and a script link, which must stay text), one on
    // another day and one before the period. Inserted as rows, so the dashboard's own guard is tested.
    // The seed's own posts go first, since two of them are in the period and the steps below count dots
    $db->exec('DELETE FROM posts');
    $postRow = $db->prepare("INSERT INTO posts (site, post_id, at, sources, text, url, created_at) VALUES ('demo.example.com', ?, ?, ?, ?, ?, '$now')");
    $postRow->execute(['instagram:smoke-1', date('Y-m-d', strtotime('-3 days')) . ' 08:15:00', 'instagram,facebook', 'Smoke autumn post', 'https://example.com/p/1']);
    $postRow->execute(['facebook:smoke-2', date('Y-m-d', strtotime('-3 days')) . ' 19:40:00', 'facebook', 'Say "hi" <b>bold</b>', 'javascript:alert(1)']);
    $postRow->execute(['instagram:smoke-3', date('Y-m-d', strtotime('-1 day')) . ' 12:00:00', 'instagram', 'Smoke spring post', 'https://example.com/p/3']);
    $postRow->execute(['instagram:smoke-old', date('Y-m-d', strtotime('-40 days')) . ' 09:00:00', 'instagram', 'Before the period', null]);
    // History imported from another tool (php puls import) for blog.example.com, before its first
    // pageview, with the chart note the import makes over its days
    $first = date('Y-m-d', strtotime('-60 days'));
    $last = date('Y-m-d', strtotime('-35 days'));
    $imported = $db->prepare("INSERT INTO imported (site, date, kind, key, views, visitors) VALUES ('blog.example.com', ?, ?, ?, ?, ?)");
    for ($d = $first; $d <= $last; $d = date('Y-m-d', strtotime($d . ' +1 day'))) {
        $imported->execute([$d, 'day', '', 40, 30]);
        $imported->execute([$d, 'path', '/', 40, 30]);
    }
    $db->prepare("INSERT INTO annotations (site, date, end_date, label, created_at) VALUES ('blog.example.com', ?, ?, 'Imported from Google Analytics', '$now')")->execute([$first, $last]);
    $db->prepare("INSERT INTO imports (site, source, first_day, last_day, kinds, note_id, imported_at) VALUES ('blog.example.com', 'Google Analytics', ?, ?, 'day,path', ?, '$now')")->execute([$first, $last, $db->lastInsertId()]);
    // A page goal with a target there, which counts Puls's own days only
    $db->exec("INSERT INTO goals (site, path, label, type, target, target_period, created_at) VALUES ('blog.example.com', '/', 'Front page', 'page', 7, 'week', '$now')");
    // A version that sorts first as text but is the newest by number (9.10.0 after 9.9.2)
    $db->prepare("INSERT OR IGNORE INTO app_versions (site, version, first_seen) VALUES ('demo.example.com', '9.10.0', ?)")->execute([date('Y-m-d')]);
  `, dbPath]);

  // 4. Headless Chrome with remote debugging
  const chrome = spawn(findChrome(), [
    '--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${join(tmp, 'chrome')}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1400,1900', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  children.push(chrome);
  let chromeLog = '';
  chrome.stderr.on('data', (d) => { chromeLog = (chromeLog + d).slice(-4000); });
  // A cold Chrome start on a CI runner can take well over five seconds
  try {
    await waitForHttp(`http://127.0.0.1:${CDP_PORT}/json/version`, 300);
  } catch (e) {
    throw new Error(`${e.message}\nChrome stderr (tail):\n${chromeLog}`);
  }
  const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const pending = new Map();
  const errors = [];
  const listeners = [];
  ws.onmessage = (msg) => {
    const data = JSON.parse(msg.data);
    if (data.id && pending.has(data.id)) {
      const { resolve, reject } = pending.get(data.id);
      pending.delete(data.id);
      data.error ? reject(new Error(data.error.message)) : resolve(data.result);
      return;
    }
    if (data.method === 'Runtime.exceptionThrown') {
      const d = data.params.exceptionDetails;
      errors.push(`Exception: ${d.exception?.description || d.text}`);
    }
    if (data.method === 'Runtime.consoleAPICalled' && data.params.type === 'error') {
      errors.push(`console.error: ${data.params.args.map((a) => a.value ?? a.description).join(' ')}`);
    }
    listeners.forEach((l) => l(data));
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const msgId = ++id;
    pending.set(msgId, { resolve, reject });
    ws.send(JSON.stringify({ id: msgId, method, params }));
  });
  const loaded = () => new Promise((resolve) => {
    const l = (d) => { if (d.method === 'Page.loadEventFired') { listeners.splice(listeners.indexOf(l), 1); resolve(); } };
    listeners.push(l);
  });

  await send('Page.enable');
  await send('Runtime.enable');
  // A Content Security Policy violation is a console.error, which fails the run below
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `document.addEventListener('securitypolicyviolation', (e) => console.error('CSP violation: ' + e.violatedDirective + ' blocked ' + (e.blockedURI || 'inline') + ' at ' + (e.sourceFile || location.pathname) + ':' + e.lineNumber))` });
  await send('Emulation.setTimezoneOverride', { timezoneId: TIMEZONE });
  // Headless Chrome sends no focus or blur events to a page it does not see as focused, so a step
  // that waits on one (renaming a card on blur, the undo toast's focusout) would pass or fail for
  // the wrong reason
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });

  // 5. Load the shared dashboard and walk through it
  const wait = loaded();
  await send('Page.navigate', { url: `${base}/?share=${token}#theme=dark` });
  await wait;

  const steps = async () => {
    const fails = [];
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const q = (s) => document.querySelector(s);
    const waitFor = async (fn, what, ms = 5000) => {
      for (let t = 0; t < ms; t += 100) { if (fn()) return true; await sleep(100); }
      fails.push(`timed out waiting for ${what}`);
      return false;
    };
    const expect = (cond, what) => { if (!cond) fails.push(what); };

    if (!await waitFor(() => q('#chart-card'), 'pageview chart')) return fails;
    expect(document.querySelectorAll('.stat-card, .card').length > 5, 'dashboard cards render');
    expect(q('#chart-card .chart-release'), 'release marker on pageview chart');
    // The newest version by number, every version in its tip, one line drawn by the day itself,
    // and a tap shows the tip (hover does it with a mouse)
    const rel = q('#chart-card .chart-release'), relTip = rel?.nextElementSibling;
    expect(rel?.textContent === '9.10.0 +3', `release marker names the newest version by number (shows ${rel?.textContent})`);
    expect(relTip?.classList.contains('mark-tip') && ['9.10.0', '9.9.2', '9.9.1', '9.9.0'].every((v) => relTip.textContent.includes(v)), 'release tip lists every version');
    expect(rel && getComputedStyle(rel.closest('.chart-col'), '::before').borderLeftWidth === '1px' && getComputedStyle(rel, '::after').content === 'none', 'release line is one element');
    rel?.click();
    expect(rel?.classList.contains('open') && relTip.offsetWidth > 20, 'a tap on the release marker shows its tip');
    rel?.click();
    expect(!rel?.classList.contains('open') && relTip.offsetWidth <= 1, 'a second tap hides it');
    expect(q('.breakdown-card'), 'saved breakdown card');
    expect(q('.breakdown-card .event-new'), 'NEW badge on breakdown card');

    // Saved card at a glance: count and sparkline, five rows, Show all expands in place
    const bdCard = q('.breakdown-card');
    expect(/^\d+$/.test(bdCard.querySelector('.breakdown-count')?.textContent || '') && bdCard.querySelectorAll('.breakdown-spark rect title').length === 7, 'saved card shows its count and a 7-day sparkline');
    const shownRows = () => [...bdCard.querySelectorAll('.breakdown-rows .trow')].filter((r) => r.offsetParent !== null).length;
    const bdToggle = bdCard.querySelector('.breakdown-toggle');
    expect(bdToggle && shownRows() === 5, 'saved card shows five rows and Show all');
    if (bdToggle) {
      bdToggle.click();
      expect(shownRows() > 5 && bdToggle.getAttribute('aria-expanded') === 'true' && bdToggle.textContent === 'Show fewer', 'Show all expands the card in place');
      bdToggle.click();
      expect(shownRows() === 5, 'Show fewer collapses it again');
    }
    expect(/^\d+(\.\d)?% bounce$/.test(q('[data-panel="entry"] .trow-bounce')?.textContent || ''), 'bounce rate on entry pages');

    // Times are the install's, in its zone (TIMEZONE): Peak hour is 24 h, and "x hr ago" counts
    // from the server's now, not from a time read as UTC (the footer's zone, step 10)
    const peak = [...document.querySelectorAll('.summary-card')].find((c) => c.querySelector('.summary-card-label')?.textContent === 'Peak hour');
    expect(/^\d{2}:00–\d{2}:00$/.test(peak?.querySelector('.summary-card-value')?.textContent || ''), 'Peak hour in 24 h');
    const api = await (await fetch('/?api&days=7&share=' + new URLSearchParams(location.search).get('share'))).json();
    const wall = (t) => Date.parse(t.replace(' ', 'T') + 'Z');
    const ago = (s) => s < 60 ? 'just now' : s < 3600 ? Math.floor(s / 60) + ' min ago' : Math.floor(s / 3600) + ' hr ago';
    const age = (wall(api.now) - wall(api.botActivity[0].created_at)) / 1000;

    // Bots and Pages to fix start folded, with a header that says what is inside; a click opens
    // one and remembers it (the refresh below keeps it open)
    const fold = (k) => q(`[data-fold="${k}"]`);
    const folded = (k) => fold(k)?.querySelector('.fold-toggle').getAttribute('aria-expanded') === 'false' && fold(k).querySelector('.fold-body').offsetParent === null;
    const foldSummary = (k) => fold(k)?.querySelector('.fold-summary').textContent;
    expect(folded('bots') && folded('broken'), 'bots and pages to fix start folded');
    expect(/^[\d,]+ visits from \d+ bots$/.test(foldSummary('bots') || ''), `folded bots say what is inside (say ${foldSummary('bots')})`);
    expect(foldSummary('broken') === '2 not found, 3 redirects seen in the last 30 days', `folded pages to fix say what is inside (say ${foldSummary('broken')})`);
    // A link's hits are a running count, so they say since when
    const blHits = fold('broken')?.querySelector('.bl-row .muted')?.textContent || '';
    expect(/^\d+ hits since [A-Z][a-z]{2} \d+/.test(blHits), `a broken link's hits say since when (say ${blHits})`);
    // Their crawled pages and activity read the rows, so they are not asked for until opened
    const asked = [], fetched = window.fetch;
    window.fetch = (url, ...rest) => { asked.push(String(url)); return fetched(url, ...rest); };
    const toggle = fold('bots')?.querySelector('.fold-toggle');
    expect(!q('.bot-row-time'), 'the bots\' lists are not there while folded');
    toggle?.focus();
    toggle?.click();
    expect(!folded('bots') && localStorage.getItem('puls-bots-open') === '1' && asked.some((u) => /[?&]botDetail/.test(u)), 'a click opens the bots, remembers it and asks for their lists');
    expect(fold('bots').querySelector('.fold-body').getAnimations().some((a) => a.animationName === 'drop-in'), 'an opened section eases in');
    expect(/Loading/.test(q('#bot-pages')?.textContent || ''), 'the crawled pages say they are loading until they arrive');
    await waitFor(() => q('.bot-row-time')?.offsetParent, 'the bots\' latest activity');
    // Social has a colour per theme, through a token: its badge takes it, with a tint of it behind
    const social = () => [...document.querySelectorAll('.bot-badge')].find((el) => el.textContent.startsWith('Social'));
    const socialColours = [];
    for (const theme of ['light', 'dark']) {
      document.documentElement.setAttribute('data-theme', theme);
      await sleep(400);
      expect(social() && getComputedStyle(social()).color !== getComputedStyle(document.body).color && getComputedStyle(social()).backgroundColor !== 'rgba(0, 0, 0, 0)', `the Social badge has its colour and its tint in the ${theme} theme`);
      socialColours.push(social() && getComputedStyle(social()).color);
    }
    expect(socialColours[0] !== socialColours[1], `Social is lighter in dark mode (${socialColours.join(', ')})`);
    document.documentElement.removeAttribute('data-theme');
    expect(!/Loading/.test(q('#bot-pages')?.textContent || '') && document.activeElement?.classList.contains('fold-toggle'), 'the lists arrive and the button keeps its focus');
    window.fetch = fetched;
    const shownAgo = q('.bot-row-time')?.textContent;
    // The dashboard rendered a little before this request, so it may show up to two minutes less
    expect([ago(age), ago(age - 120)].includes(shownAgo), `latest bot visit counts from the server's now (shows ${shownAgo}, expected ${ago(age)})`);

    // Order: the chart right after the numbers, saved cards after pages and sources
    const isle = (k) => q(`#app [data-island="${k}"]`);
    const order = ['stats', 'chart', 'pages', 'traffic', 'breakdowns', 'bots'].map(isle);
    expect(order.every((el, i) => el && (!i || order[i - 1].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)), 'sections in order: numbers, chart, pages, sources, saved cards, bots');

    // Islands: a refresh of the same view keeps unchanged parts as the same DOM, an open drill-down included
    const card = q('.breakdown-card'), chartCard = q('#chart-card');
    q('.breakdown-card .breakdown-open').click();
    await waitFor(() => q('.breakdown-card .event-detail') && q('.breakdown-card .event-detail')._state, 'card drill-down before a refresh');
    const cardDetail = q('.breakdown-card .event-detail');
    q('#sr-status').textContent = '';
    q('.period-btn.active').click();
    await waitFor(() => /Showing/.test(q('#sr-status').textContent), 'refresh of the same view');
    expect(q('.breakdown-card') === card && q('#chart-card') === chartCard, 'unchanged islands keep their DOM across a refresh');
    expect(q('.breakdown-card .event-detail') === cardDetail, 'open drill-down survives a refresh untouched');
    q('.breakdown-card .breakdown-open').click();
    expect(!folded('bots') && folded('broken'), 'an opened section stays open across a refresh, the other stays folded');
    fold('bots')?.querySelector('.fold-toggle').click();
    expect(folded('bots') && localStorage.getItem('puls-bots-open') === '0', 'a second click folds it again');

    // Hostile event name and path: shown as text, attributes intact, clicking runs no injected code
    const hostile = 'x"><img src=x onerror="window.__xss=1">' + "');window.__xss=2;('";
    expect(!document.querySelector('#app [onerror]'), 'no injected attribute from a hostile name');
    expect([...document.querySelectorAll('.trow-label')].some((l) => l.title === '/' + hostile), 'hostile path kept intact in its title');
    const hostileRow = [...document.querySelectorAll('.trow[data-event]')].find((r) => r.getAttribute('data-event') === hostile);
    expect(hostileRow, 'hostile event name kept intact in data-event');
    if (hostileRow) {
      hostileRow.click();
      await sleep(300);
      document.querySelectorAll('.event-detail').forEach((d) => d.remove());
    }
    expect(window.__xss === undefined, 'no injected script ran');
    const notes = [...document.querySelectorAll('#chart-card .chart-note')];
    expect(notes.length === 3, 'three annotation labels on the pageview chart');
    expect(document.querySelectorAll('#chart-card .chart-col.in-note').length === 3, 'range annotation tints its three days');
    expect(notes.some((n) => n.textContent === 'Say "hi" <b>bold</b>') && !q('#chart-card .chart-note b'), 'annotation label is escaped');
    expect(q('#chart-card .chart-note.stacked') && q('#chart-card .chart-scroll.stacked-marks'), 'annotation and release on one day stack');
    expect(!q('.note-toggle'), 'no + Note button on a shared dashboard');
    // The menu holds what works without a login and says what the link is; what needs a login is
    // left out, not shown disabled
    q('#menu-btn').click();
    const inMenu = (sel) => !!q(sel) && q(sel).offsetParent !== null;
    expect(q('#menu-panel').classList.contains('open') && inMenu('#theme-toggle') && inMenu('#export-section') && inMenu('#link-section')
      && !inMenu('#goals-section') && !inMenu('#notes-section') && !inMenu('#excluded-section') && !inMenu('.menu-logout'), 'a shared dashboard has the menu: appearance, export and the link, nothing that needs a login');
    expect(/^Shows demo\.example\.com\. Anyone with the link/.test(q('#link-shows').textContent) && /^Works until/.test(q('#link-until').textContent), `the menu says what the link shows and until when (says "${q('#link-shows').textContent} ${q('#link-until').textContent}")`);
    q('.menu-close').click();

    // Posts: a dot on each day with posts, how many in the tooltip's hint line, a Posts button that hides them
    const postCols = () => [...document.querySelectorAll('#chart-card .chart-col.has-post')];
    expect(postCols().length === 2, `a dot on the two days with posts (found ${postCols().length})`);
    expect(postCols().every((c) => c.querySelectorAll('.chart-post[aria-hidden="true"]').length === 1), 'one hidden-from-readers dot per day');
    const postHint = (c) => c.querySelector('.tip-hint-posts')?.textContent;
    const twoPosts = postCols().find((c) => postHint(c) === '2 posts');
    expect(twoPosts && postCols().some((c) => postHint(c) === 'Post at 12:00'), `the hint line says how many posts, or one post's time (says ${postCols().map(postHint).join(', ')})`);
    if (twoPosts) {
      expect(/, 2 posts\. See by hour$/.test(twoPosts.getAttribute('aria-label')), `the day's label says how many posts (${twoPosts.getAttribute('aria-label')})`);
    }
    // A day with posts keeps the tooltip's two lines, so every day's fits in the chart, the tallest too
    // (the scroll box clips what rises above it)
    const tipBox = (c) => {
      const tip = c.querySelector('.chart-bar > .tip');
      tip.style.display = 'block';
      const r = tip.getBoundingClientRect();
      tip.style.display = '';
      return r;
    };
    const dayCols = [...document.querySelectorAll('#chart-card .chart-col[data-date]')];
    const quietCol = dayCols.find((c) => !c.classList.contains('has-post'));
    expect(twoPosts && quietCol && tipBox(twoPosts).height === tipBox(quietCol).height, 'a day with posts has a tooltip as high as a day without');
    const chartTop = q('#chart-card .chart-scroll').getBoundingClientRect().top;
    const clipped = dayCols.filter((c) => tipBox(c).top < chartTop);
    expect(!clipped.length, `every day's tooltip fits inside the chart (clipped: ${clipped.map((c) => c.dataset.date).join(', ')})`);
    const postsToggle = () => q('#chart-card .posts-toggle');
    expect(postsToggle() && postsToggle().textContent.trim() === 'Posts' && postsToggle().querySelector('.post-dot') && postsToggle().getAttribute('aria-pressed') === 'true', 'a Posts button with its dot, on');
    if (postsToggle()) {
      postsToggle().click();
      expect(postsToggle()?.getAttribute('aria-pressed') === 'false' && !q('#chart-card .chart-post') && !q('#chart-card .tip-hint-posts'), 'Posts off hides the dots and the tooltip line');
      expect(localStorage.getItem('puls-posts') === '0', 'Posts off is remembered');
      postsToggle().click();
      expect(postsToggle()?.getAttribute('aria-pressed') === 'true' && postCols().length === 2 && localStorage.getItem('puls-posts') === '1', 'Posts on again');
    }

    // The day's posts in its hours card, a link only to a web address, a dot under each post's hour
    const postDay = postCols().find((c) => postHint(c) === '2 posts');
    if (postDay) {
      postDay.click();
      if (await waitFor(() => q('#hours-card .hours-chart'), 'hours card for the day with posts')) {
        const items = [...document.querySelectorAll('#hours-card .hours-posts > li')];
        expect(items.length === 2, `the hours card lists the day's two posts (found ${items.length})`);
        const link = items[0]?.querySelector('a');
        expect(link && link.textContent === 'Open post' && link.getAttribute('href') === 'https://example.com/p/1' && link.target === '_blank' && link.rel === 'noopener noreferrer', 'a post links to itself in a new tab');
        expect(link?.getAttribute('aria-label') === 'Open the 08:15 Instagram + Facebook post', `the link says which post it opens (${link?.getAttribute('aria-label')})`);
        expect(getComputedStyle(items[0].querySelector('.hours-post-text')).overflowWrap === 'anywhere', 'a caption without spaces wraps inside the card');
        const accent = document.createElement('span');
        accent.className = 'hours-post-time';
        accent.style.color = 'var(--accent)';
        document.body.append(accent);
        expect(link && getComputedStyle(link).color === getComputedStyle(accent).color, 'the post link in the accent colour, as the dashboard\'s other text links');
        accent.remove();
        expect(items[1] && !items[1].querySelector('a') && /Say "hi" <b>bold<\/b>/.test(items[1].textContent) && !items[1].querySelector('b'), 'a script link is no link, and the text stays text');
        const postHours = [...document.querySelectorAll('#hours-card .hour-col.has-post')].map((c) => [...c.parentNode.children].indexOf(c));
        expect(postHours.join() === '8,19', `a dot under each post's hour (found ${postHours.join()})`);
        const hourDot = (c) => getComputedStyle(c, '::after');
        expect([...document.querySelectorAll('#hours-card .hour-col.has-post')].every((c) => hourDot(c).content !== 'none' && hourDot(c).visibility === 'visible' && hourDot(c).position === 'absolute'),
          'the hour dot shows, also on an hour without a label, and leaves the bars where they are');
        postsToggle().click();
        expect(!q('#hours-card .hours-posts') && !q('#hours-card .hour-col.has-post'), 'Posts off takes them out of the hours card');
        postsToggle().click();
        expect(document.querySelectorAll('#hours-card .hours-posts > li').length === 2, 'Posts on brings them back to the hours card');
      }
      const quietDay = [...document.querySelectorAll('#chart-card .chart-col[data-date]:not(.has-post)')].at(-1);
      quietDay?.click();
      if (await waitFor(() => q('#hours-card .hours-chart') && q('#chart-card .chart-col.selected')?.dataset.date === quietDay?.dataset.date, 'hours card for a day without posts')) {
        expect(!q('#hours-card .hours-posts'), 'no post list on a day without posts');
      }
      q('#hours-card .card-close')?.click();
      localStorage.removeItem('puls-hours');
    }
    expect(!q('.breakdown-grip'), 'no card grip on a shared dashboard');

    // Accessibility: tabs pattern, dialog focus handling
    const tablist = q('.card-tabs[role="tablist"]');
    expect(tablist, 'card tabs are a tablist');
    if (tablist) {
      const tabs = [...tablist.querySelectorAll('[role="tab"]')];
      expect(tabs.length > 1 && tabs.filter((t) => t.getAttribute('aria-selected') === 'true').length === 1, 'exactly one selected tab');
      tabs[0].focus();
      tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await sleep(50);
      expect(tabs[1].getAttribute('aria-selected') === 'true' && document.activeElement === tabs[1], 'ArrowRight moves to and selects the next tab');
      tabs[0].click();
    }
    expect(!document.querySelector('div[onclick]:not([role]):not([class*="overlay"])'), 'every clickable div has a role');
    const showAllBtn = q('.show-all');
    if (showAllBtn) {
      showAllBtn.focus();
      showAllBtn.click();
      await waitFor(() => q('#overlay.open') && q('.overlay-panel').contains(document.activeElement), 'focus moves into Show all dialog');
      const panel = q('.overlay-panel');
      expect(panel.getAttribute('role') === 'dialog' && panel.getAttribute('aria-modal') === 'true', 'Show all is a modal dialog');
      // On a shared link too: it asks with the share token, for the period on screen
      await waitFor(() => !/Loading/.test(q('#overlay-content')?.textContent || ''), 'Show all has its rows on a shared link');
      expect(!/No data yet/.test(q('#overlay-content')?.textContent || '') && q('#overlay-content')?.textContent.trim(), `Show all shows rows on a shared link (shows "${q('#overlay-content')?.textContent.trim().slice(0, 40)}")`);
      const close = q('.overlay-close');
      close.focus();
      close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      expect(panel.contains(document.activeElement), 'Tab stays inside the dialog');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await sleep(50);
      expect(!q('#overlay.open') && document.activeElement === showAllBtn, 'Escape closes and returns focus');
    }

    // Event drill-down
    q('.card-tab[data-tab="events"]').click();
    const row = q('.trow[data-event="cta_click"]');
    expect(row, 'cta_click row in Events tab');
    if (!row) return fails;
    expect(row.getAttribute('role') === 'button' && row.tabIndex === 0, 'event row is a keyboard button');
    row.focus();
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    if (!await waitFor(() => q('.event-detail') && q('.event-detail')._state, 'event drill-down opened with Enter')) return fails;
    expect(q('.event-detail .event-summary'), 'drill-down summary');
    expect(q('.event-detail .event-chart .chart-bar'), 'drill-down trend bars');
    expect(document.querySelectorAll('.event-detail .event-chart .chart-post').length === 2, 'the event chart has the posts\' dots too');
    expect(q('.event-detail .event-chip[data-key="@version"]'), 'version group chip');
    expect(q('.event-detail .event-csv'), 'CSV link');

    // Group by version
    q('.event-detail .event-chip[data-key="@version"]').click();
    await waitFor(() => q('.event-detail')._state && q('.event-detail')._state.data.eventGroupKey === '@version', 'group by version');
    expect(document.querySelectorAll('.event-detail .trow').length >= 3, 'version values listed');

    // Funnel
    const input = q('.event-detail input.event-select');
    const options = input && input.list ? input.list.options : [];
    expect(options.length > 0, 'funnel picker suggests events');
    // An event never seen still gives a funnel (0 converted) instead of an error
    input.value = 'never_seen_event';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => q('.event-detail .event-funnel') && q('.event-detail')._state.then === 'never_seen_event', 'funnel to an unseen event');
    const again = q('.event-detail input.event-select');
    again.value = options[0].value;
    again.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => q('.event-detail .event-funnel') && q('.event-detail')._state.then === options[0].value, 'funnel result');

    // Compare mode follows into the drill-down
    const cmp = q('.chart-compare-toggle');
    if (cmp) {
      cmp.click();
      await waitFor(() => q('.event-detail .event-chart.compare') || !q('.chart-compare-toggle.active'), 'compare overlay in drill-down');
      // A tooltip rises over its bar, and with Compare over the whole day, inside a box that scrolls
      // sideways and so clips upward too: every tooltip shown at once, none may rise above its box
      const sheet = [...document.styleSheets].find((s) => s.href && s.href.includes('dashboard.css'));
      const shown = sheet.insertRule('.tip { display: block !important; }', sheet.cssRules.length);
      const clipped = [...document.querySelectorAll('.chart-scroll')].filter((box) => [...box.querySelectorAll('.tip')].some((t) => t.getBoundingClientRect().top < box.getBoundingClientRect().top)).map((box) => box.className);
      sheet.deleteRule(shown);
      expect(q('.event-detail .event-chart.compare') && !clipped.length, `no tooltip rises above its chart, the drill-down's with Compare too (clipped in ${clipped.join('; ') || 'none'})`);
    }

    // Long period: panel survives the reload and the chart turns dense
    q('#sr-status').textContent = '';
    q('.period-btn[data-days="90"]').click();
    await waitFor(() => /last 90 days/.test(q('#sr-status').textContent), 'screen reader status announces the period change');
    await waitFor(() => q('.event-detail .event-chart.dense'), 'dense 90-day chart with panel still open', 8000);
    // A long period scrolls the pageview chart; it opens on the latest days, not the oldest
    const mainScroll = q('#chart-card .chart-scroll');
    expect(mainScroll.scrollWidth > mainScroll.clientWidth, '90-day pageview chart is wider than the card');
    expect(mainScroll.scrollLeft + mainScroll.clientWidth >= mainScroll.scrollWidth - 1, 'pageview chart opens scrolled to the latest day');
    // The tooltip on the first and last day stays inside the chart, its arrow on the middle of the day
    // (measured first: a tooltip sticking out to the right widens the scroll area itself)
    const content = mainScroll.getBoundingClientRect().left - mainScroll.scrollLeft, contentEnd = content + mainScroll.scrollWidth;
    for (const [edge, col] of [['first', mainScroll.querySelector('.chart-col:first-child')], ['last', mainScroll.querySelector('.chart-col:last-child')]]) {
      const tip = col?.querySelector(':scope > .tip, .chart-bar > .tip');
      if (!tip) { fails.push(`tooltip on the ${edge} day`); continue; }
      tip.style.display = 'block';
      const t = tip.getBoundingClientRect(), c = col.getBoundingClientRect();
      const arrow = t.left + parseFloat(getComputedStyle(tip, '::after').left);
      expect(t.left >= content - 1 && t.right <= contentEnd + 1 && Math.abs(arrow - (c.left + c.width / 2)) < 2, `tooltip on the ${edge} day stays inside the chart and points at its day`);
      tip.style.display = '';
    }
    // A chart note's tooltip wraps a long note and stays within the chart's visible part, also on a
    // day a scroll has brought to the chart's edge, which is neither its first nor its last: one
    // line, clipped by the scroll box, was how a long note showed. A note on a day mid-chart is
    // made here, since the seeded ones lie too near the end to reach the left edge
    {
      const col = [...mainScroll.querySelectorAll('.chart-col')][40];
      col.insertAdjacentHTML('afterbegin', '<span class="chart-note smoke-note">Outage</span><span class="mark-tip smoke-note"><span>Note</span><span>Down: the app could not reach its database after an automatic upgrade. No sign-ins and no results saved until it was restarted by hand</span></span>');
      const note = col.querySelector('.chart-note.smoke-note'), tip = note.nextElementSibling, keep = mainScroll.scrollLeft;
      for (const edge of ['left', 'right']) {
        const c = col.getBoundingClientRect(), box = mainScroll.getBoundingClientRect();
        mainScroll.scrollLeft += edge === 'left' ? c.left - box.left + 8 : c.right - box.right - 8;
        await sleep(30);
        note.click();
        await sleep(50);
        const t = tip.getBoundingClientRect(), b = mainScroll.getBoundingClientRect();
        expect(t.left >= b.left - 1 && t.right <= b.right + 1 && t.width <= 320 && t.height > 40, `a long note's tooltip wraps and stays within the chart at its ${edge} edge (${Math.round(t.left - b.left)} px from the left, ${Math.round(b.right - t.right)} from the right, ${Math.round(t.width)}x${Math.round(t.height)})`);
        note.click();
      }
      col.querySelectorAll('.smoke-note').forEach((el) => el.remove());
      mainScroll.scrollLeft = keep;
      await sleep(50);
    }
    // The months under the dates: each starts at its 1st, and the month in view stays at the left
    // edge (the pin), a month's own label taking over at the edge; the tooltip names the month
    // too, and the dense chart's labels carry it
    const cols = [...mainScroll.querySelectorAll('.chart-col')], pin = mainScroll.nextElementSibling;
    const dateOf = (c) => c.querySelector('.chart-date').textContent;
    const monthOf = (c) => (c.querySelector('.tip')?.textContent.match(/^[A-Z][a-z]{2}, ([A-Z][a-z]{2})/) || [])[1];
    expect(cols.every((c) => /^[A-Z][a-z]{2} \d{1,2}$/.test(dateOf(c)) && !!c.querySelector('.chart-month') === / 1$/.test(dateOf(c))), 'the dates read "Tue 3", and a month label sits on each 1st and no other day');
    expect(/^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}(, \d{4})?:/.test(cols.at(-1).querySelector('.tip')?.textContent || ''), 'the chart tooltip names the month');
    expect(mainScroll.scrollHeight <= mainScroll.clientHeight, 'the month line fits under the chart without a vertical scroll');
    // The pin shows the month of the first day in view, or steps aside for a month label at the edge
    const pinRight = () => {
      const p = pin.getBoundingClientRect(), first = cols.find((c) => c.getBoundingClientRect().right > p.left + 1);
      if (pin.hasAttribute('data-covered')) return [...mainScroll.querySelectorAll('.chart-month')].some((m) => { const r = m.getBoundingClientRect(); return r.left < p.right + 8 && r.right > p.left; });
      return getComputedStyle(pin).visibility === 'visible' && pin.textContent === monthOf(first);
    };
    expect(pin?.classList.contains('chart-pin') && pinRight(), 'the scrolled chart shows the month in view at its left edge');
    const startCol = cols.find((c) => c.querySelector('.chart-month'));
    if (startCol) {
      expect(Math.abs(pin.getBoundingClientRect().top - startCol.querySelector('.chart-month').getBoundingClientRect().top) < 1, 'the pin sits on the line of the month labels');
      // Narrowed, so the 1st can reach the left edge whatever day the test runs (it can be the last)
      mainScroll.style.width = Math.min(60, mainScroll.scrollWidth - startCol.offsetLeft) + 'px';
      mainScroll.scrollLeft = startCol.offsetLeft - 4;
      await waitFor(() => pin.hasAttribute('data-covered') && pinRight(), 'a month label at the edge takes over from the pin');
      const past = startCol.offsetLeft + startCol.offsetWidth + 8;
      if (past <= mainScroll.scrollWidth - mainScroll.clientWidth) {
        mainScroll.scrollLeft = past;
        await waitFor(() => !pin.hasAttribute('data-covered') && pin.textContent === startCol.querySelector('.chart-month').textContent && pinRight(), 'past the 1st, the pin shows the new month');
      }
      mainScroll.style.width = '';
    }
    mainScroll.scrollLeft = 0;
    await waitFor(() => pinRight() && pin.textContent === pin.dataset.first, 'at the start, the edge shows the first month');
    const denseDates = [...document.querySelectorAll('.event-detail .event-chart.dense .chart-date')].map((d) => d.textContent.trim()).filter(Boolean);
    expect(denseDates.length && denseDates.every((t) => /^[A-Z][a-z]{2} \d{1,2}$/.test(t)), 'the dense chart labels its dates with the month');
    expect(!q('.event-detail .event-chart.dense + .chart-pin'), 'the dense chart has no pin');
    // The picked day's ring fits at the scroll end too: the chart keeps its padding there
    q('#chart-card .chart-scroll').scrollLeft = 1e6;
    q('#chart-card .chart-col:last-child').click();
    if (await waitFor(() => q('#chart-card .chart-col.selected'), 'the last day picked in a scrolled chart')) {
      const edge = q('#chart-card .chart-scroll').getBoundingClientRect().right, bar = q('#chart-card .chart-col.selected .chart-bar').getBoundingClientRect().right;
      expect(edge - bar >= 4, `the picked last day's ring is not cut off by the scroll edge (${Math.round(edge - bar)} px of room)`);
      q('#chart-card .chart-col.selected').click();
    }
    expect(q('.event-detail') && q('.event-detail')._state && q('.event-detail')._state.then, 'funnel choice kept across period change');

    // Breakdown card opens the same drill-down inside the card, grouped on its key
    const open = q('.breakdown-card .breakdown-open');
    expect(open, 'Details button on breakdown card');
    if (open) {
      open.click();
      await waitFor(() => q('.breakdown-card .event-detail') && q('.breakdown-card .event-detail')._state, 'drill-down inside breakdown card');
      expect(q('.breakdown-card .event-detail')._state.data.eventGroupKey === 'location', 'card drill-down grouped on the card key');
      expect(q('.breakdown-card .breakdown-open').getAttribute('aria-expanded') === 'true', 'Details button reports expanded');
      q('.period-btn[data-days="30"]').click();
      await waitFor(() => q('.breakdown-card .event-detail') && q('.breakdown-card .event-detail')._state && q('.breakdown-card .event-detail')._state.data.days === 30, 'card drill-down kept across period change', 8000);
    }

    // The date range button opens its picker from its icon, which is what a click lands on, and a
    // click outside closes it again
    q('#custom-range-btn svg path').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(q('#date-picker').classList.contains('open'), 'a click on the date range icon opens the picker');
    q('#app').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(!q('#date-picker').classList.contains('open'), 'a click outside closes the date picker');

    // The 1-day period starts at midnight, so it reads as today, not the last 24 hours
    const todayBtn = q('.period-btn[data-days="1"]');
    expect(todayBtn.textContent === 'Today', 'the 1-day period button reads Today');
    q('#sr-status').textContent = '';
    todayBtn.click();
    if (await waitFor(() => /, today:/.test(q('#sr-status').textContent), 'screen reader status says today')) {
      const sub = q('#chart-card .card-subtitle')?.textContent || '';
      expect(/today/.test(sub) && !/last 1 days/.test(sub), 'chart subtitle says today');
      expect(!q('#chart-card .posts-toggle'), 'no Posts button on a period without posts');
    }

    // A day nobody visited is a day in the chart, a faint bar that says 0, and a previous period
    // without visits offers nothing to compare with, though the API lists its days as zero
    {
      const realFetch = window.fetch;
      let zeroDate = '';
      window.fetch = (url, ...rest) => /\?api&days=7(&|$)/.test(String(url))
        ? realFetch(url, ...rest).then((r) => r.json()).then((d) => {
          Object.assign(d.pageviews[2], { views: 0, visitors: 0 });
          zeroDate = d.pageviews[2].date;
          d.previousPageviews.forEach((p) => Object.assign(p, { views: 0, visitors: 0 }));
          return new Response(JSON.stringify(d), { headers: { 'Content-Type': 'application/json' } });
        })
        : realFetch(url, ...rest);
      q('.period-btn[data-days="7"]').click();
      const zeroCol = () => zeroDate && q(`#chart-card .chart-col[data-date="${zeroDate}"]`);
      if (await waitFor(() => zeroCol() && q('#chart-card .chart').children.length === 7, 'the 7-day chart with a day without visits')) {
        const bar = zeroCol().querySelector('.chart-bar');
        expect(zeroCol().querySelector('.chart-val')?.textContent === '0' && bar.classList.contains('bar-zero'), 'a day without visits is a faint bar that says 0');
        expect(getComputedStyle(bar).opacity === '1', 'a faint bar keeps its tooltip at full strength');
        expect(!q('#chart-card [data-action="toggle-compare"]') && !q('#chart-card .chart-col-compare'), 'no Compare when the previous period had no visits');
      }
      window.fetch = realFetch;
    }

    // Today before its first visit, on a site that has had visits: it says so and that the page
    // updates itself, rather than asking for the tracking snippet as a site never tracked does
    {
      const realFetch = window.fetch;
      window.fetch = (url, ...rest) => /\?api&days=1(&|$)/.test(String(url))
        ? realFetch(url, ...rest).then((r) => r.json()).then((d) => {
          d.totals = { views: 0, visitors: 0 };
          d.pageviews.forEach((p) => Object.assign(p, { views: 0, visitors: 0 }));
          return new Response(JSON.stringify(d), { headers: { 'Content-Type': 'application/json' } });
        })
        : realFetch(url, ...rest);
      q('.period-btn[data-days="1"]').click();
      if (await waitFor(() => q('#app .empty'), 'Today without visits')) {
        const text = q('#app .empty').textContent;
        expect(/^No visits yet today\. The page updates by itself\.$/.test(text) && !q('#snippet-code'), `Today without visits says so, without the tracking snippet (says "${text}")`);
      }
      window.fetch = realFetch;
    }

    // A slow answer for an earlier choice never replaces the view chosen after it
    const realFetch = window.fetch, mainApi = (url, days) => new RegExp('\\?api&days=' + days + '(&|$)').test(String(url));
    let slowDone = false;
    window.fetch = (url, ...rest) => mainApi(url, 90)
      ? sleep(800).then(() => realFetch(url, ...rest)).then((r) => { slowDone = true; return r; })
      : realFetch(url, ...rest);
    q('.period-btn[data-days="90"]').click();
    q('.period-btn[data-days="7"]').click();
    await waitFor(() => slowDone, 'the slow 90-day answer arrives');
    await sleep(300);
    window.fetch = realFetch;
    expect(q('#chart-card .chart').children.length <= 7, 'a slow answer for an earlier period does not replace the later one');

    // A load the viewer asked for shows that it is under way: busy at once, the page dimmed and a
    // line that says what is loading after a second, all gone when the answer is in
    window.fetch = (url, ...rest) => mainApi(url, 30) ? sleep(1500).then(() => realFetch(url, ...rest)) : realFetch(url, ...rest);
    q('.period-btn[data-days="30"]').click();
    expect(q('#app').getAttribute('aria-busy') === 'true' && document.body.hasAttribute('data-loading') && q('#load-status').hidden, 'a load marks the page busy at once, with no line yet');
    if (await waitFor(() => !q('#load-status').hidden, 'after a second, a line says what is loading')) {
      expect(q('#load-status').textContent === 'Loading the last 30 days…', `the line names the period (got ${q('#load-status').textContent})`);
      expect(+getComputedStyle(q('#app')).opacity < 0.6, 'the page dims while it loads');
    }
    await waitFor(() => q('#app').getAttribute('aria-busy') === 'false' && !document.body.hasAttribute('data-loading') && q('#load-status').hidden, 'the busy state clears when the answer is in');
    window.fetch = realFetch;

    // A range that ends before today cannot change, so the 60 s refresh leaves it alone; a period
    // that ends today is still refreshed. The clock is moved two minutes on to reach the refresh
    const realNow = Date.now, dayAgo = (n) => new Date(realNow() - n * 86400000).toISOString().slice(0, 10);
    let apiCalls = 0;
    window.fetch = (url, ...rest) => { if (/\?api&(days|from)=/.test(String(url))) apiCalls++; return realFetch(url, ...rest); };
    q('#date-from').value = dayAgo(20);
    q('#date-to').value = dayAgo(10);
    q('.date-picker-apply').click();
    await waitFor(() => q('#chart-card .chart')?.children.length === 11 && q('#app').getAttribute('aria-busy') === 'false', 'a past range loads');
    apiCalls = 0;
    Date.now = () => realNow() + 120000;
    await sleep(5500);
    expect(apiCalls === 0, 'a range that ends before today is not refreshed');
    Date.now = realNow;
    q('.period-btn[data-days="7"]').click();
    await waitFor(() => q('#chart-card .chart')?.children.length <= 7 && q('#app').getAttribute('aria-busy') === 'false', 'back to 7 days');
    apiCalls = 0;
    Date.now = () => realNow() + 120000;
    await waitFor(() => apiCalls > 0, 'a period that ends today is still refreshed', 7000);
    Date.now = realNow;
    window.fetch = realFetch;

    // A custom range is told to screen readers like a period, its dates as words
    {
      const ago = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
      const words = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      const [from, to] = [ago(20), ago(10)];
      q('#sr-status').textContent = '';
      q('#date-from').value = from;
      q('#date-to').value = to;
      q('.date-picker-apply').click();
      await waitFor(() => q('#sr-status').textContent.includes(`, ${words(from)} to ${words(to)}:`), 'screen reader status announces a custom range');
      q('#sr-status').textContent = '';
      q('.period-btn[data-days="7"]').click();
      await waitFor(() => /last 7 days/.test(q('#sr-status').textContent), 'back to 7 days after the custom range');
    }

    // A campaign's source reads in words, the title keeps what was sent
    {
      const row = (sent) => [...document.querySelectorAll('.trow-label')].find((l) => l.title === sent);
      expect(row('ig / paid – smoke-ads')?.textContent === 'Instagram / paid – smoke-ads', "Meta's ig reads Instagram");
      expect(row('fb / paid – smoke-ads')?.textContent === 'Facebook / paid – smoke-ads', "Meta's fb reads Facebook");
      expect(row('google / cpc – smoke-ads')?.textContent === 'Google Ads – smoke-ads', 'google with cpc reads Google Ads');
    }

    // The tooltip over the tallest day fits above it, with Compare off and on: the scroll box
    // clips what sticks out, and the day's figures are the tooltip's first line
    {
      // Measured without the room stacked marks add too, which the seeded data always has
      const tipOverflow = () => {
        const scroll = q('#chart-card .chart-scroll'), stacked = scroll.classList.contains('stacked-marks');
        const tall = [...scroll.querySelectorAll('.chart-bar')].reduce((a, b) => (b.offsetHeight > a.offsetHeight ? b : a));
        const tip = tall.closest('.chart-col').querySelector(':scope > .tip, .chart-bar > .tip');
        scroll.classList.remove('stacked-marks');
        tip.style.display = 'block';
        const over = scroll.getBoundingClientRect().top - tip.getBoundingClientRect().top;
        tip.style.display = '';
        scroll.classList.toggle('stacked-marks', stacked);
        return over;
      };
      const compared = () => !!q('#chart-card .chart-scroll.compare');
      const setCompare = async (on) => {
        if (compared() !== on) q('#chart-card [data-action="toggle-compare"]')?.click();
        return waitFor(() => compared() === on, `Compare ${on ? 'on' : 'off'} on the chart`);
      };
      const before = compared();
      for (const on of [false, true]) {
        if (!await setCompare(on)) continue;
        const over = tipOverflow();
        expect(over <= 0, `the tooltip over the tallest day fits above it with Compare ${on ? 'on' : 'off'} (sticks out ${over}px)`);
      }
      await setCompare(before);
    }

    // A day opens its hours under the chart, on demand
    {
      const hoursAsked = [], realFetch = window.fetch;
      window.fetch = (url, ...rest) => { if (/[?&]hours=/.test(String(url))) hoursAsked.push(String(url)); return realFetch(url, ...rest); };
      const col = (date) => q(`#chart-card .chart-col[data-date="${date}"]`), picked = () => q('#chart-card .chart-col.selected');
      const refresh = async (what) => { q('#sr-status').textContent = ''; q('.period-btn.active').click(); await waitFor(() => /Showing/.test(q('#sr-status').textContent), what); };
      const dates = [...document.querySelectorAll('#chart-card .chart-col[data-date]')].map((c) => c.dataset.date);
      const [day, latest] = dates.slice(-2);
      expect(!q('#hours-card') && !picked() && !hoursAsked.length, 'the hours are closed on load, no day picked, nothing asked for');
      expect(document.querySelectorAll('#chart-card .chart-col[tabindex="0"]').length === 1 && col(latest).tabIndex === 0, 'the chart is one tab stop, on the latest day');
      expect(/click to see by hour/i.test(col(day).querySelector('.tip').textContent), "a day's tooltip says a click shows its hours");

      col(day).click();
      expect(q('[data-island="hours"]')?.getAnimations().some((a) => a.animationName === 'drop-in'), 'the hours card eases in under the chart');
      if (await waitFor(() => q('#hours-card .hours-chart'), 'the hours of a clicked day')) {
        expect(hoursAsked.length === 1 && hoursAsked[0].includes(`hours=${day}`), 'one request, for the clicked day');
        expect(q('#hours-card .hours-chart').children.length === 24, 'the card has 24 hours');
        // The seed has no visits before 06, so the night has quiet hours
        const quiet = q('#hours-card .chart-bar.bar-zero');
        expect(quiet && getComputedStyle(quiet).opacity === '1', 'a quiet hour is a faint bar whose tooltip stays at full strength');
        expect(picked()?.dataset.date === day && picked().getAttribute('aria-pressed') === 'true' && /click to close/i.test(picked().querySelector('.tip').textContent), 'the picked day is marked, and its tooltip says a click closes');
        expect(localStorage.getItem('puls-hours') === '1', 'an open card is remembered');
        expect(/^By hour \u00b7 .* views$/.test(q('#hours-card .card-subtitle').textContent), `the card counts what the chart tab shows (says "${q('#hours-card .card-subtitle').textContent}")`);
        expect(getComputedStyle(q('#chart-card')).marginBottom === '0px' && getComputedStyle(q('#hours-card')).borderTopStyle === 'none', 'the open card hangs from the chart');
      }
      // A refresh that brings the same hours leaves the card as it is
      const card = q('#hours-card');
      await refresh('a refresh with the card open');
      await waitFor(() => hoursAsked.length === 2, 'the hours asked for again on a refresh');
      await sleep(300);
      expect(q('#hours-card') === card, 'a refresh with the same hours leaves the card alone');
      // The tab switches the card too, and the chart (and focus on its tab) stays as it is
      const tab = q('#chart-card .card-tab[data-chart="visitors"]');
      tab.focus();
      tab.click();
      expect(/visitors$/.test(q('#hours-card .card-subtitle')?.textContent || ''), 'the card follows the Visitors tab');
      expect(document.activeElement === tab && q('#chart-card .card-tab[data-chart="visitors"]') === tab, 'switching the tab with the card open keeps the chart and its focus');
      q('#chart-card .card-tab[data-chart="views"]').click();
      // Another day switches, the picked day closes
      col(latest).click();
      await waitFor(() => picked()?.dataset.date === latest && hoursAsked.at(-1).includes(`hours=${latest}`) && q('#hours-card .hours-chart'), 'another day switches the card');
      col(latest).click();
      expect(!q('#hours-card') && !picked() && localStorage.getItem('puls-hours') === '0', 'a click on the picked day closes the card, and closed is remembered');
      expect(col(latest).classList.contains('unpick') && document.querySelectorAll('#chart-card .chart-col.undim').length > 0, 'closed, the chart eases back: the other days come forward and the picked one lets go of its colour');
      // The keyboard: the arrows move between days, Enter opens, the card's x closes and focus goes back to the day
      col(latest).focus();
      col(latest).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      expect(document.activeElement === col(day) && col(day).tabIndex === 0 && col(latest).tabIndex === -1, 'the left arrow moves to the day before');
      col(day).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await waitFor(() => picked()?.dataset.date === day && q('#hours-card .hours-chart'), 'Enter opens the hours of the focused day');
      q('#hours-card [data-action="close-hours"]').click();
      expect(!q('#hours-card') && document.activeElement === col(day), "the card's x closes it and focus goes back to the day");
      // Closed, nothing is asked for
      const asked = hoursAsked.length;
      await refresh('a refresh with the card closed');
      await sleep(300);
      expect(hoursAsked.length === asked, 'no request for hours while the card is closed');
      window.fetch = realFetch;
    }

    // Light theme renders too
    document.documentElement.setAttribute('data-theme', 'light');
    expect(getComputedStyle(document.body).backgroundColor !== '', 'light theme applies');
    // The shared footer: name, version and freshness, then the Webready credit with the family's marks
    const foot = q('#app .foot');
    expect(foot && /^Puls \d+\.\d+\.\d+ · from the tracking script, updated \d\d:\d\d$/.test(foot.firstElementChild.textContent), 'footer names Puls, its version and when it was updated (no zone: the viewer shares it)');
    expect(foot && foot.querySelector('a[href="https://webready.se"]') && foot.querySelectorAll('.foot-marks svg').length === 2 && foot.querySelector('.foot-marks a[href="https://github.com/webready-se/puls"]') && foot.querySelector('.foot-marks a[href="https://github.com/webready-se/vaka"]'), 'footer credit links Webready, with only the public tools\' marks (today Puls and Vaka), each linked');
    expect(!foot?.querySelector('a[href*="llms"]'), 'the footer keeps to its two halves, with no link for agents');
    expect(q('head link[rel="help"][href$="/llms.txt"]'), 'the page source points an agent at llms.txt');
    // Figtree, self-hosted, actually loads (a CSP without font-src would block it silently)
    await document.fonts.ready;
    expect([...document.fonts].some((f) => f.family.replace(/"/g, '') === 'Figtree' && f.status === 'loaded'), 'Figtree is loaded');
    // Colours from the design kit: text in the readable accent, the coral for bars and the mark
    const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    expect(css('--accent') === '#be123c' && css('--accent-tile') === '#f16272', 'light theme: readable text accent, coral tile');
    await sleep(400); // colours transition after the theme switch
    const tabColour = getComputedStyle(q('.card-tab.active')).color;
    expect(tabColour === 'rgb(190, 18, 60)', `the active tab uses the readable accent (got ${tabColour})`);
    return fails;
  };

  const result = await send('Runtime.evaluate', {
    expression: `(${steps.toString()})()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) errors.push(`Smoke steps threw: ${result.exceptionDetails.exception?.description}`);
  const failures = [...(Array.isArray(result.result?.value) ? result.result.value : [])];

  // 6. Logged in: All sites first, then the demo site, where a goal can be added for an event
  // that has not happened yet
  const wait2 = loaded();
  await send('Page.navigate', { url: `${base}/` });
  await wait2;
  const wait3 = loaded();
  await send('Runtime.evaluate', { expression: `document.getElementById('username').value='smoke'; document.getElementById('password').value='smoke-pass'; document.querySelector('form[action="/?login"]').submit();` });
  await wait3;
  const loggedIn = async () => {
    const fails = [];
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const q = (s) => document.querySelector(s);
    const waitFor = async (fn, what, ms = 5000) => {
      for (let t = 0; t < ms; t += 100) { if (fn()) return true; await sleep(100); }
      fails.push(`timed out waiting for ${what}`);
      return false;
    };
    const expect = (cond, what) => { if (!cond) fails.push(what); };
    // With several sites the dashboard opens on All sites: the picker and the overview list
    // each one, and a row in the overview opens that site
    const seeded = ['blog.example.com', 'demo.example.com', 'shop.example.com'];
    if (!await waitFor(() => q('.site-overview-row'), 'site overview on All sites')) return fails;
    // The site picker: a button with the sites in a list under it, opened on the site on screen,
    // without a filter for three sites; Escape closes it back to the button
    expect(q('#agents-link')?.href.includes('docs/api.md') && !q('#agents-link').hidden, 'the menu has a line about the read API and AI assistants, above Log out');
    const siteBtn = q('#site-btn');
    const pickerKey = (k) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    siteBtn?.click();
    const picker = [...document.querySelectorAll('#site-list [data-site]')].map((el) => el.getAttribute('data-site'));
    const pickerGroups = [...document.querySelectorAll('#site-list .cmd-group')].map((el) => el.textContent);
    expect(siteBtn?.offsetParent && siteBtn.getAttribute('aria-expanded') === 'true' && picker.join() === ',demo.example.com,shop.example.com,blog.example.com' && q('#site-filter').hidden, `site picker lists All sites, then the sites under their group, without a filter for three (lists ${picker.join(', ')})`);
    expect(pickerGroups.join() === 'Shops,Other sites' && q('#site-list [role="group"]')?.getAttribute('aria-labelledby') === q('#site-list .cmd-group').id, `the picker's groups are headed and named for screen readers (has ${pickerGroups.join(', ')})`);
    expect(document.activeElement === q('#site-list') && q('#site-list').getAttribute('aria-activedescendant') === q('#site-list [data-site=""]')?.id, 'the picker opens on the site on screen, its list focused');
    expect(siteBtn.textContent.startsWith('Site: All sites'), `the picker button tells a screen reader it is the site (says ${siteBtn.textContent})`);
    q('#site-list [data-site="blog.example.com"]').dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    expect(q('#site-list .cmd-item.active')?.getAttribute('data-site') === 'blog.example.com' && document.querySelectorAll('#site-list .cmd-item.active').length === 1, 'the mouse moves the one highlight');
    pickerKey('End');
    expect(q('#site-list .cmd-item.active')?.getAttribute('data-site') === 'blog.example.com', 'End moves to the last site');
    pickerKey('Home');
    expect(q('#site-list .cmd-item.active')?.getAttribute('data-site') === '', 'Home moves to All sites');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));
    expect(q('#site-menu').hidden && q('#cmd-overlay.open'), 'CMD+K closes the picker as the palette opens');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    siteBtn.click();
    pickerKey('Escape');
    expect(q('#site-menu').hidden && document.activeElement === siteBtn && siteBtn.getAttribute('aria-expanded') === 'false', 'Escape closes the picker and returns to its button');
    siteBtn?.click();
    document.body.click();
    expect(q('#site-menu').hidden, 'a click outside closes the picker');
    const rows = [...document.querySelectorAll('.site-overview-row')];
    const rowNames = rows.map((r) => r.querySelector('.site-overview-name').firstChild.textContent);
    expect(seeded.every((s) => rowNames.includes(s)), `site overview lists every site (lists ${rowNames.join(', ')})`);
    const groupHeads = [...document.querySelectorAll('.site-overview-group')].map((g) => g.querySelector('.site-overview-group-name').firstChild.textContent.trim());
    expect(groupHeads.join() === 'Shops,Other sites' && rowNames.join() === 'demo.example.com,shop.example.com,blog.example.com', `the overview lists sites under their group, the ones without one last (has ${groupHeads.join(', ')}; rows ${rowNames.join(', ')})`);
    const firstStat = (el) => parseInt(el.querySelector('.site-overview-stat').textContent.replace(/\D/g, ''), 10);
    const shopsVisitors = rows.filter((r) => r.classList.contains('in-group') && ['demo.example.com', 'shop.example.com'].includes(r.getAttribute('data-site'))).reduce((n, r) => n + firstStat(r), 0);
    expect(firstStat(q('.site-overview-group')) === shopsVisitors && q('.site-overview-group .site-overview-trend'), `a group's header sums its sites' visitors and shows a trend (${firstStat(q('.site-overview-group'))} vs ${shopsVisitors})`);
    expect(!q('.site-overview-group:last-of-type .site-overview-stat'), 'the Other sites header carries its count only, no sum');
    // A click on a group's header folds it to the header, remembered per viewer; a second click opens it
    const shopsHead = q('.site-overview-group');
    const shopsBody = () => q('#' + shopsHead.getAttribute('aria-controls'));
    const foldedGroups = () => JSON.parse(localStorage.getItem('puls-site-groups-folded') || '[]');
    expect(shopsHead?.tagName === 'BUTTON' && shopsHead.getAttribute('aria-expanded') === 'true' && shopsBody() && !shopsBody().hidden, 'a group header is a button, open at first');
    shopsHead?.click();
    expect(shopsHead?.getAttribute('aria-expanded') === 'false' && shopsBody()?.hidden && foldedGroups().includes('Shops') && shopsHead.querySelector('.site-overview-stat'), 'a click folds the group to its header, keeping its sums, and remembers it');
    shopsHead?.click();
    expect(shopsHead?.getAttribute('aria-expanded') === 'true' && !shopsBody()?.hidden && !foldedGroups().includes('Shops'), 'a second click opens the group again');
    const demoRow = rows.find((r) => r.querySelector('.site-overview-name').firstChild.textContent === 'demo.example.com');
    expect(demoRow?.querySelector('.site-overview-live'), 'site overview shows who is online on a site');
    demoRow?.click();
    if (!await waitFor(() => q('#chart-card .card-subtitle')?.textContent.startsWith('demo.example.com') && !q('.site-overview-row') && q('.breakdown-card'), 'demo site opened from the site overview')) return fails;
    expect(localStorage.getItem('puls-site') === 'demo.example.com', 'the site picked in the overview is remembered');
    // The picker by keyboard: ArrowDown on the button opens it on the demo site, typing the start
    // of a name moves to it, the arrow keys move on, Enter picks, and the button names it
    siteBtn.focus();
    pickerKey('ArrowDown');
    const pickerActive = () => q('#site-list .cmd-item.active')?.getAttribute('data-site');
    expect(pickerActive() === 'demo.example.com' && q('#site-list [data-site="demo.example.com"] .cmd-item-current'), 'the picker opens on the demo site, marked current');
    pickerKey('b');
    expect(pickerActive() === 'blog.example.com', `typing the start of a name moves to it (on ${pickerActive()})`);
    await sleep(700);
    pickerKey('a');
    expect(pickerActive() === '', `a moves to All sites (on ${pickerActive()})`);
    await sleep(700);
    pickerKey('d');
    pickerKey('ArrowDown');
    pickerKey('Enter');
    if (!await waitFor(() => q('#chart-card .card-subtitle')?.textContent.startsWith('shop.example.com') && q('#site-btn-label').textContent === 'shop.example.com' && document.activeElement === siteBtn, 'ArrowDown and Enter in the picker open the next site')) return fails;
    selectSite('demo.example.com');
    if (!await waitFor(() => q('#chart-card .card-subtitle')?.textContent.startsWith('demo.example.com') && q('#site-btn-label').textContent === 'demo.example.com' && q('.breakdown-card'), 'back on the demo site')) return fails;
    // Tools fold like bots and pages to fix, behind a button a keyboard reaches
    const tools = q('[data-fold="tools"] .fold-toggle');
    expect(tools?.tagName === 'BUTTON' && tools.getAttribute('aria-expanded') === 'false' && q('#snippet-code')?.offsetParent === null, 'tools start folded behind a button');
    tools?.click();
    expect(q('#snippet-code')?.offsetParent && localStorage.getItem('puls-tools-open') === '1', 'a click on Tools shows the tracking snippet');
    tools?.click();

    // CMD+K lists the sites before anything is typed; typing filters them, a query that starts
    // with / searches pages only, and Enter on a site opens it
    const key = (k, metaKey = false) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, metaKey, bubbles: true }));
    const typeCmd = (text) => { const input = q('#cmd-input'); input.value = text; input.dispatchEvent(new Event('input')); };
    const cmdSiteNames = () => [...document.querySelectorAll('#cmd-results [data-site]')].map((el) => el.getAttribute('data-site'));
    key('k', true);
    expect(q('#cmd-overlay.open') && cmdSiteNames().join() === ['', ...seeded].join() && q('#cmd-input').getAttribute('aria-expanded') === 'true', `CMD+K lists All sites and each site before anything is typed (lists ${cmdSiteNames().join(', ')})`);
    expect(q('#cmd-results [data-site="demo.example.com"] .cmd-item-current'), 'the site on screen is marked current');
    expect(!q('#cmd-input').hasAttribute('aria-activedescendant') && q('#cmd-hint').textContent.includes('/ pages only'), 'nothing is highlighted before anything is typed, and the hint says / searches pages only');
    key('ArrowDown');
    expect(q('#cmd-input').getAttribute('aria-activedescendant') === q('#cmd-results [data-site=""]')?.id, 'the arrow keys move the highlight, and screen readers are told');
    typeCmd('/pri');
    expect(!cmdSiteNames().length, 'a query that starts with / leaves the sites out');
    if (await waitFor(() => q('#cmd-group-pages'), 'page results in the palette')) {
      expect(q('#cmd-results [data-path="/pricing"]'), 'the page search finds /pricing');
    }
    // "s" is in shop.example.com and in All sites, and in the group Shops, which lists demo too;
    // the name that starts with it comes first
    typeCmd('s');
    expect(cmdSiteNames().join() === 'shop.example.com,,demo.example.com', `typing filters the sites by name and group, names that start with it first (shows ${cmdSiteNames().join(', ')})`);
    expect(q('#cmd-results [data-site="demo.example.com"] .cmd-item-group')?.textContent === 'Shops', 'a site in a group is named with its group in the palette');
    expect(q('#cmd-input').getAttribute('aria-activedescendant') === q('#cmd-results [data-site="shop.example.com"]')?.id, 'typing highlights the first result, so Enter opens it');
    key('Enter');
    if (!await waitFor(() => !q('#cmd-overlay.open') && q('#chart-card .card-subtitle')?.textContent.startsWith('shop.example.com'), 'Enter opens the site from the palette')) return fails;
    selectSite('demo.example.com');
    if (!await waitFor(() => q('#chart-card .card-subtitle')?.textContent.startsWith('demo.example.com') && q('.breakdown-card'), 'back on the demo site')) return fails;

    // A page filter does not measure bounce, so that card shows a dash, not a figure no visit had;
    // engaged time is the time on that page
    const statValue = (label) => [...document.querySelectorAll('.stat')].find((s) => s.querySelector('.stat-label')?.textContent === label)?.querySelector('.stat-value')?.textContent;
    const siteTime = statValue('Time / visitor');
    expect(/\d/.test(siteTime), `Time / visitor shows the engaged time (shows ${siteTime})`);
    key('k', true);
    typeCmd('/pri');
    if (await waitFor(() => q('#cmd-results [data-path="/pricing"]'), 'page results in the palette')) {
      q('#cmd-results [data-path="/pricing"]').click();
      if (await waitFor(() => q('.path-filter-path')?.textContent === '/pricing', 'a page filter from the palette')) {
        expect(statValue('Bounce rate') === '–' && /\d/.test(statValue('Time / visitor')), `with a page filter, Bounce rate shows a dash and Time / visitor the time on the page (show ${statValue('Bounce rate')} and ${statValue('Time / visitor')})`);
        q('.path-filter-clear').click();
        await waitFor(() => !q('.path-filter') && /\d/.test(statValue('Bounce rate')) && statValue('Time / visitor') === siteTime, 'Bounce rate and the site\'s Time / visitor back when the filter is cleared');
      }
    }

    // A page in the pages card filters on it too, as a channel does: the list stays whole, the page
    // marked and the others stepped back, the channels are the page's, and a second click clears it
    const pageRow = (path) => q(`.tab-panel[data-panel="popular"] [data-action="filter-path"][data-path="${path}"]`);
    expect(pageRow('/pricing')?.getAttribute('role') === 'button' && pageRow('/pricing').getAttribute('aria-pressed') === 'false', 'a page in the pages card is a button that filters');
    if (pageRow('/pricing')) {
      pageRow('/pricing').click();
      if (await waitFor(() => q('.path-filter-path')?.textContent === '/pricing' && pageRow('/pricing')?.getAttribute('aria-pressed') === 'true', 'a page filter from the pages card')) {
        const others = [...document.querySelectorAll('.tab-panel[data-panel="popular"] [data-action="filter-path"]')].filter((r) => r.dataset.path !== '/pricing');
        expect(pageRow('/pricing').classList.contains('is-picked') && others.length && others.every((r) => r.classList.contains('is-other')), 'under its filter the pages list stays whole, the page marked and the others stepped back');
        expect(q('.trow[data-action="filter-channel"]'), 'under a page filter the channels show, the page\'s own');
        pageRow('/pricing').click();
        await waitFor(() => !q('.path-filter') && !q('.trow.is-other'), 'a second click on the page clears its filter');
      }
    }
    // The channel filtered on is marked and the other channels step back, so the list says where
    // the filter is set; a second click clears it
    const channelRows = () => [...document.querySelectorAll('.trow[data-action="filter-channel"]')];
    const chosen = channelRows()[1]?.dataset.channel;
    if (chosen) {
      channelRows()[1].click();
      if (await waitFor(() => q('[data-island="filter-channel"]') && channelRows().some((r) => r.getAttribute('aria-pressed') === 'true'), 'a channel filter')) {
        const rows = channelRows();
        expect(rows.find((r) => r.dataset.channel === chosen)?.getAttribute('aria-pressed') === 'true' && rows.find((r) => r.dataset.channel === chosen).classList.contains('is-picked') && rows.filter((r) => r.dataset.channel !== chosen).every((r) => r.classList.contains('is-other') && r.getAttribute('aria-pressed') === 'false'), 'the channel filtered on is marked and the others step back');
        rows.find((r) => r.dataset.channel === chosen).click();
        await waitFor(() => !q('[data-island="filter-channel"]') && !q('.trow.is-other'), 'a second click on the channel clears its filter and the list');
      }
    }

    if (!await waitFor(() => q('#chart-card') && q('#goal-search'), 'logged-in dashboard')) return fails;
    const search = q('#goal-search');
    search.value = 'pwa_install';
    search.dispatchEvent(new Event('input'));
    const add = q('#goal-list .goal-item-new');
    if (!add || add.getAttribute('data-type') !== 'event') { fails.push('goal picker offers an unseen event'); return fails; }
    add.click();
    const goalTile = () => [...document.querySelectorAll('.goal-tile')].find((t) => t.textContent.includes('pwa_install'));
    await waitFor(() => goalTile() && goalTile().classList.contains('is-empty'), 'unseen event goal is a dimmed tile', 8000);

    // A goal target: Set target opens a form in the tile; the bar scales the target to the period
    goalTile().querySelector('.goal-target-set').click();
    const targetForm = goalTile().querySelector('.goal-target-form');
    if (!targetForm || document.activeElement !== targetForm.elements.target) fails.push('Set target opens a form in the tile and focuses it');
    else {
      targetForm.elements.target.value = '3';
      targetForm.elements.period.value = 'day';
      targetForm.requestSubmit();
      await waitFor(() => goalTile()?.querySelector('.goal-meter') && /^0 \/ 21/.test(goalTile().querySelector('.goal-target').textContent), 'target bar scaled to 7 days (3 per day = 21)', 8000);
    }
    if (q('.menu-close').getAttribute('aria-label') !== 'Close settings') fails.push('settings close button is labelled');

    // CSV export: a visitor-sent value starting with = gets an apostrophe, so a spreadsheet shows it as text
    let csvBlob = null;
    const realCreate = URL.createObjectURL, realClick = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = (b) => { csvBlob = b; return realCreate.call(URL, b); };
    HTMLAnchorElement.prototype.click = function() {};
    window.exportData('csv');
    URL.createObjectURL = realCreate;
    HTMLAnchorElement.prototype.click = realClick;
    const csvText = csvBlob ? await csvBlob.text() : '';
    if (!csvText.includes("'=HYPERLINK(") || /(^|,|\n)"?=HYPERLINK/.test(csvText)) fails.push('CSV export defuses a formula-like path');

    // Arranging saved cards: arrow keys on the grip, then dragging it back; the order is saved
    const titles = () => [...document.querySelectorAll('.breakdown-card .card-title')].map((t) => t.textContent);
    const savedTitles = async () => (await (await fetch('/?api&days=7&site=demo.example.com')).json()).breakdowns.map((b) => b.label);
    const waitSaved = async (want) => {
      for (let t = 0; t < 30; t++) { if ((await savedTitles()).join() === want.join()) return true; await sleep(100); }
      return false;
    };
    const start = titles();
    const grip = q('.breakdown-card .breakdown-grip');
    if (!grip || start.length < 2) { fails.push('a grip on each saved card'); return fails; }
    grip.focus();
    grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    const moved = [start[1], start[0], ...start.slice(2)];
    if (titles().join() !== moved.join() || document.activeElement !== grip) fails.push('an arrow key moves the card and keeps focus on its grip');
    if (!await waitSaved(moved)) fails.push('the new card order is saved');
    const dragGrip = [...document.querySelectorAll('.breakdown-card')].find((c) => c.querySelector('.card-title').textContent === start[0]).querySelector('.breakdown-grip');
    const target = [...document.querySelectorAll('.breakdown-card')].find((c) => c.querySelector('.card-title').textContent === start[1]);
    target.scrollIntoView({ block: 'center' });
    const box = target.getBoundingClientRect(), from = dragGrip.getBoundingClientRect();
    dragGrip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: from.x + 5, clientY: from.y + 5 }));
    document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 }));
    document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    if (titles().join() !== start.join()) fails.push('dragging the grip onto another card moves it there');
    if (!await waitSaved(start)) fails.push('the dragged order is saved');

    // A card's title is renamed in place: Enter blurs it, and the blur saves (needs focus emulation)
    const rename = async (from, to) => {
      const title = [...document.querySelectorAll('.breakdown-card .card-title')].find((t) => t.textContent === from);
      title.focus();
      title.textContent = to;
      title.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      return waitSaved(start.map((s) => (s === from ? to : s)));
    };
    if (!await rename(start[0], start[0] + ' (renamed)')) fails.push('Enter on a card title saves the new name');
    if (!await rename(start[0] + ' (renamed)', start[0])) fails.push('a card renamed back keeps its old name');

    // Removing a card or goal waits behind an Undo toast; leaving the page sends it
    const toast = q('#toast');
    const cardCount = document.querySelectorAll('.breakdown-card').length;
    q('.breakdown-card .goal-remove').click();
    if (document.querySelectorAll('.breakdown-card').length !== cardCount - 1 || toast.hidden || !/Card removed/.test(toast.textContent)) fails.push('removing a card hides it and shows the Undo toast');
    q('#toast-undo').click();
    if (document.querySelectorAll('.breakdown-card').length !== cardCount || !toast.hidden) fails.push('Undo brings the card back');
    const goalCount = document.querySelectorAll('.goal-tile').length;
    q('.goal-tile .goal-remove').click();
    if (document.querySelectorAll('.goal-tile').length !== goalCount - 1 || !/Goal removed/.test(toast.textContent)) fails.push('removing a goal hides it behind the Undo toast');
    q('#toast-undo').click();
    if (document.querySelectorAll('.goal-tile').length !== goalCount) fails.push('Undo brings the goal back');
    q('.breakdown-card .goal-remove').click();
    window.dispatchEvent(new Event('pagehide'));
    let removed = false;
    for (let t = 0; t < 30 && !removed; t++) {
      await sleep(100);
      removed = (await savedTitles()).length === cardCount - 1;
    }
    if (!removed) fails.push('a waiting removal is sent when the page is left');

    // Annotations: + Note creates, Settings relabels and removes
    window.closeMenu();
    const toggle = q('.note-toggle');
    if (!toggle) { fails.push('+ Note button on the chart'); return fails; }
    toggle.click();
    const form = q('#note-form');
    if (form.hidden || document.activeElement !== form.elements.label) fails.push('+ Note opens the form and focuses the text');
    form.elements.label.value = 'Smoke note';
    form.requestSubmit();
    await waitFor(() => [...document.querySelectorAll('#chart-card .chart-note + .mark-tip')].some((t) => /Smoke note/.test(t.textContent)), 'new note on the chart', 8000);
    window.openMenu();
    const item = [...document.querySelectorAll('#note-list .note-item')].find((i) => i.querySelector('input').value === 'Smoke note');
    if (!item) { fails.push('note listed in Settings'); return fails; }
    const field = item.querySelector('input');
    field.value = 'Smoke note, clarified';
    field.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => [...document.querySelectorAll('#chart-card .chart-note + .mark-tip')].some((t) => /Smoke note, clarified/.test(t.textContent)), 'relabelled note on the chart', 8000);
    item.querySelector('button').click();
    await waitFor(() => ![...document.querySelectorAll('#chart-card .chart-note + .mark-tip')].some((t) => /Smoke note/.test(t.textContent)), 'removed note leaves the chart', 8000);
    window.closeMenu();
    q('.note-toggle').click();
    q('.note-form-hint button').click();
    if (!q('#note-form').hidden || !q('#menu-panel').classList.contains('open')) fails.push('note form hint closes the form and opens Settings');
    if (q('#notes-body').hidden || q('[aria-controls="notes-body"]').getAttribute('aria-expanded') !== 'true' || !q('#goals-body').hidden) fails.push('the note form hint opens Settings on Chart notes alone');
    window.closeMenu();

    // Settings opens as an overview: notes, excluded IPs and goals folded to a summary each
    window.openMenu();
    const menuFolds = ['notes', 'excluded', 'goals'];
    if (!menuFolds.every((k) => q(`#${k}-body`).hidden && q(`[aria-controls="${k}-body"]`).getAttribute('aria-expanded') === 'false')) fails.push('Settings opens with notes, excluded IPs and goals folded');
    const menuSummary = (k) => q(`#${k}-summary`).textContent;
    if (!/^(None in this period|[\d,]+ notes?)$/.test(menuSummary('notes')) || !/^(No goals yet|[\d,]+ goals?)$/.test(menuSummary('goals'))) fails.push(`folded notes and goals say how many (say ${menuSummary('notes')}, ${menuSummary('goals')})`);
    if ((menuSummary('notes') === 'None in this period') === q('#notes-empty').hidden) fails.push('Chart notes says where to add one exactly when there are none');
    await waitFor(() => /^Your IP is counted$/.test(menuSummary('excluded')), `folded excluded IPs say your IP is counted (say ${menuSummary('excluded')})`);
    q('[aria-controls="excluded-body"]').click();
    if (q('#excluded-body').hidden || !q('#excluded-mine').offsetParent) fails.push('a click on Excluded IPs opens it');

    // Excluded IPs: Settings shows your own address, Exclude it lists it, × counts it again
    if (await waitFor(() => q('#excluded-mine code') && q('#excluded-mine button'), 'your own address in Settings')) {
      const mine = q('#excluded-mine code').textContent;
      const row = () => [...document.querySelectorAll('#excluded-list .excluded-item')].find((i) => i.getAttribute('data-ip') === mine);
      q('#excluded-mine button').click();
      if (await waitFor(() => row() && /is not counted/.test(q('#excluded-mine').textContent), 'own address excluded and listed', 8000)) {
        if (!/^1 excluded · your IP is not counted$/.test(menuSummary('excluded'))) fails.push(`the summary follows an exclusion (says ${menuSummary('excluded')})`);
        row().querySelector('button').click();
        await waitFor(() => !row() && q('#excluded-mine button'), 'own address counted again', 8000);
      }
    }
    window.closeMenu();
    window.openMenu();
    if (!q('#excluded-body').hidden) fails.push('Settings folds again the next time it opens');
    window.closeMenu();

    // A tracked site with no visits in a whole period: whoever runs the install is told where to
    // look, since a script taken off the site looks just like this
    {
      const realFetch = window.fetch;
      window.fetch = (url, ...rest) => /\?api&days=30(&|$)/.test(String(url))
        ? realFetch(url, ...rest).then((r) => r.json()).then((d) => {
          d.totals = { views: 0, visitors: 0 };
          return new Response(JSON.stringify(d), { headers: { 'Content-Type': 'application/json' } });
        })
        : realFetch(url, ...rest);
      q('.period-btn[data-days="30"]').click();
      if (await waitFor(() => q('#app .empty'), 'a period without visits')) {
        const text = q('#app .empty').textContent;
        if (!/^No visits in the last 30 days\. If the site had visitors, check that the tracking script is still on its pages\.$/.test(text) || q('#snippet-code')) {
          fails.push(`a period without visits says where to look, without the snippet (says "${text}")`);
        }
      }
      window.fetch = realFetch;
      q('.period-btn[data-days="30"]').click();
      await waitFor(() => q('#chart-card'), 'the dashboard back after a period without visits');
    }
    return fails;
  };
  const result2 = await send('Runtime.evaluate', { expression: `(${loggedIn.toString()})()`, awaitPromise: true, returnByValue: true });
  if (result2.exceptionDetails) errors.push(`Logged-in steps threw: ${result2.exceptionDetails.exception?.description}`);
  failures.push(...(Array.isArray(result2.result?.value) ? result2.result.value : []));

  // 7. A hostile site name already in the database renders as text in the chart and the site overview
  const hostileSite = 'x"><img src=x onerror="window.__xss=1">' + "');window.__xss=2;('";
  execFileSync('php', ['-d', `date.timezone=${TIMEZONE}`, '-r', `
    $db = new PDO('sqlite:' . $argv[1]);
    $now = date('Y-m-d H:i:s');
    $db->prepare("INSERT INTO pageviews (site, path, visitor_hash, created_at) VALUES (?, '/', 'xss-site', '$now')")->execute([$argv[2]]);
  `, dbPath, hostileSite]);
  await send('Runtime.evaluate', { expression: `localStorage.setItem('puls-site', ${JSON.stringify(hostileSite)})` });
  const wait5 = loaded();
  await send('Page.navigate', { url: `${base}/` });
  await wait5;
  const hostileSiteSteps = async (name) => {
    const fails = [];
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const q = (s) => document.querySelector(s);
    const waitFor = async (fn, what, ms = 5000) => {
      for (let t = 0; t < ms; t += 100) { if (fn()) return true; await sleep(100); }
      fails.push(`timed out waiting for ${what}`);
      return false;
    };
    if (!await waitFor(() => q('#chart-card .card-subtitle'), 'chart for the hostile site')) return fails;
    if (!q('#chart-card .card-subtitle').textContent.startsWith(name)) fails.push('hostile site name shown as text in the chart subtitle');
    // Its pageviews come from no script that measures engaged time: a dash, not a time no visit had
    const time = [...document.querySelectorAll('.stat')].find((s) => s.querySelector('.stat-label')?.textContent === 'Time / visitor')?.querySelector('.stat-value')?.textContent;
    if (time !== '–') fails.push(`Time / visitor shows a dash where nothing was measured (shows ${time})`);
    selectSite('');
    if (await waitFor(() => q('.site-overview-row'), 'site overview with the hostile site')) {
      if (![...document.querySelectorAll('.site-overview-name')].some((n) => n.textContent.startsWith(name))) fails.push('hostile site name shown as text in the site overview');
    }
    await sleep(300);
    if (document.querySelector('#app [onerror]')) fails.push('no injected attribute from a hostile site name');
    if (window.__xss !== undefined) fails.push('no injected script ran from a hostile site name');
    return fails;
  };
  const result4 = await send('Runtime.evaluate', { expression: `(${hostileSiteSteps.toString()})(${JSON.stringify(hostileSite)})`, awaitPromise: true, returnByValue: true });
  if (result4.exceptionDetails) errors.push(`Hostile site steps threw: ${result4.exceptionDetails.exception?.description}`);
  failures.push(...(Array.isArray(result4.result?.value) ? result4.result.value : []));

  // 8. At phone width (the hostile steps left the page on All sites) a group header keeps its
  // name and numbers on one line, and the page does not scroll sideways. The viewport is
  // emulated over the protocol: no window changes size
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  const phoneSteps = async () => {
    const fails = [];
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const q = (s) => document.querySelector(s);
    const waitFor = async (fn, what, ms = 5000) => {
      for (let t = 0; t < ms; t += 100) { if (fn()) return true; await sleep(100); }
      fails.push(`timed out waiting for ${what}`);
      return false;
    };
    if (!await waitFor(() => window.innerWidth <= 400 && q('.site-overview-group .site-overview-trend'), 'the grouped overview at phone width')) return fails;
    await sleep(300);
    const head = q('.site-overview-group');
    const name = head.querySelector('.site-overview-group-name').getBoundingClientRect();
    const trend = head.querySelector('.site-overview-trend').getBoundingClientRect();
    if (Math.abs(name.top - trend.top) > 4 || name.right > trend.left) fails.push(`a group header keeps its name and numbers on one line at phone width (name ${Math.round(name.left)}-${Math.round(name.right)}, trend at ${Math.round(trend.left)}, tops ${Math.round(name.top)} and ${Math.round(trend.top)})`);
    if (document.documentElement.scrollWidth > window.innerWidth) fails.push(`the dashboard scrolls sideways at phone width (${document.documentElement.scrollWidth} > ${window.innerWidth})`);
    return fails;
  };
  const result5 = await send('Runtime.evaluate', { expression: `(${phoneSteps.toString()})()`, awaitPromise: true, returnByValue: true });
  if (result5.exceptionDetails) errors.push(`Phone-width steps threw: ${result5.exceptionDetails.exception?.description}`);
  failures.push(...(Array.isArray(result5.result?.value) ? result5.result.value : []));
  await send('Emulation.clearDeviceMetricsOverride');

  // 8. Installed app (PWA) with a custom date range: pull-to-refresh reloads that same range
  const day = (ago) => new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10);
  const range = { from: day(20), to: day(10) };
  await send('Runtime.evaluate', { expression: `localStorage.setItem('puls-from', '${range.from}'); localStorage.setItem('puls-to', '${range.to}')` });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(navigator, 'standalone', { value: true })` });
  // The page's first answer for the range comes late, so its first load can be seen
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const f = window.fetch; let slow = true; window.fetch = function(url) { if (slow && /[?]api&from=/.test(String(url))) { slow = false; return new Promise((r) => setTimeout(r, 1500)).then(() => f.apply(this, arguments)); } return f.apply(this, arguments); }; })()` });
  const wait4 = loaded();
  await send('Page.navigate', { url: `${base}/` });
  await wait4;
  const installed = async (range) => {
    const fails = [];
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const waitFor = async (fn, what, ms = 5000) => {
      for (let t = 0; t < ms; t += 100) { if (fn()) return true; await sleep(100); }
      fails.push(`timed out waiting for ${what}`);
      return false;
    };
    // The first load is the page loader too: the bar, and the line naming the range after 300 ms
    // (no spinner); nothing of it is left once the dashboard is in
    const status = document.getElementById('load-status');
    const label = [range.from, range.to].map((d) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })).join(' \u2013 ');
    if (await waitFor(() => document.body.hasAttribute('data-first-load') && !status.hidden && getComputedStyle(status).opacity === '1', 'the line on the first load')) {
      if (status.textContent !== `Loading ${label}\u2026`) fails.push(`the first load's line names the range (got ${status.textContent})`);
      if (!document.body.hasAttribute('data-loading') || document.getElementById('app').getAttribute('aria-busy') !== 'true' || document.querySelector('.loading-spinner')) fails.push('the first load shows the page loader and no spinner');
    }
    if (!await waitFor(() => document.querySelector('#chart-card'), 'dashboard in the installed app')) return fails;
    if (!await waitFor(() => !document.body.hasAttribute('data-loading') && !document.body.hasAttribute('data-first-load') && status.hidden && document.getElementById('app').getAttribute('aria-busy') === 'false', 'no loading state left after the first load')) return fails;
    const urls = [];
    const realFetch = window.fetch;
    window.fetch = function(url) { urls.push(String(url)); return realFetch.apply(this, arguments); };
    const touch = (type, y) => document.dispatchEvent(new TouchEvent(type, {
      bubbles: true, touches: y === undefined ? [] : [new Touch({ identifier: 1, target: document.body, clientY: y })],
    }));
    window.scrollTo(0, 0);
    touch('touchstart', 10);
    touch('touchmove', 160);
    touch('touchend');
    if (!await waitFor(() => urls.some((u) => u.includes('?api')), 'pull-to-refresh request')) return fails;
    if (document.body.hasAttribute('data-loading')) fails.push('pull-to-refresh shows its own spinner, not the page loader as well');
    const url = urls.find((u) => u.includes('?api'));
    if (!url.includes(`from=${range.from}`) || !url.includes(`to=${range.to}`)) fails.push(`pull-to-refresh keeps the custom date range (requested ${url})`);
    return fails;
  };
  const result3 = await send('Runtime.evaluate', { expression: `(${installed.toString()})(${JSON.stringify(range)})`, awaitPromise: true, returnByValue: true });
  if (result3.exceptionDetails) errors.push(`Installed-app steps threw: ${result3.exceptionDetails.exception?.description}`);
  failures.push(...(Array.isArray(result3.result?.value) ? result3.result.value : []));

  // 9. The chart's Pageviews | Visitors tab is remembered across a reload
  await send('Runtime.evaluate', { expression: `localStorage.removeItem('puls-from'); localStorage.removeItem('puls-to')` });
  const pickTab = async (tab) => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let t = 0; t < 5000 && !document.querySelector('#chart-card .card-tab[data-chart]'); t += 100) await sleep(100);
    const el = document.querySelector(`#chart-card .card-tab[data-chart="${tab}"]`);
    if (!el) return 'no chart tab to click';
    el.click();
    return localStorage.getItem('puls-chart') === tab ? '' : `picking ${tab} is not stored`;
  };
  const readTab = async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let t = 0; t < 5000 && !document.querySelector('#chart-card .card-tab.active[data-chart]'); t += 100) await sleep(100);
    return document.querySelector('#chart-card .card-tab.active[data-chart]')?.dataset.chart || 'none';
  };
  for (const tab of ['visitors', 'views']) {
    const picked = await send('Runtime.evaluate', { expression: `(${pickTab.toString()})(${JSON.stringify(tab)})`, awaitPromise: true, returnByValue: true });
    if (picked.result?.value) failures.push(picked.result.value);
    const wait6 = loaded();
    await send('Page.navigate', { url: `${base}/` });
    await wait6;
    const shown = await send('Runtime.evaluate', { expression: `(${readTab.toString()})()`, awaitPromise: true, returnByValue: true });
    if (shown.result?.value !== tab) failures.push(`chart opens on ${tab} after picking it (showed ${shown.result?.value})`);
  }

  // 9b. An open hours card is remembered across a reload, and opens on the latest day
  await send('Runtime.evaluate', { expression: `localStorage.setItem('puls-hours', '1')` });
  const wait6b = loaded();
  await send('Page.navigate', { url: `${base}/` });
  await wait6b;
  const hoursOnLoad = async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let t = 0; t < 5000 && !document.querySelector('#hours-card .hours-chart'); t += 100) await sleep(100);
    const days = [...document.querySelectorAll('#chart-card .chart-col[data-date]')];
    const picked = document.querySelector('#chart-card .chart-col.selected');
    localStorage.removeItem('puls-hours');
    if (!document.querySelector('#hours-card .hours-chart')) return 'no hours card after a reload with it open';
    return picked && picked === days.at(-1) ? '' : `the remembered card opens on the latest day (picked ${picked?.dataset.date})`;
  };
  const hoursShown = await send('Runtime.evaluate', { expression: `(${hoursOnLoad.toString()})()`, awaitPromise: true, returnByValue: true });
  if (hoursShown.result?.value) failures.push(hoursShown.result.value);

  // 9c. Posts turned off stay off across a reload
  await send('Runtime.evaluate', { expression: `localStorage.setItem('puls-posts', '0')` });
  const wait6c = loaded();
  await send('Page.navigate', { url: `${base}/` });
  await wait6c;
  const postsOnLoad = async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let t = 0; t < 5000 && !document.querySelector('#chart-card .posts-toggle'); t += 100) await sleep(100);
    const toggle = document.querySelector('#chart-card .posts-toggle');
    const off = toggle && toggle.getAttribute('aria-pressed') === 'false' && !document.querySelector('#chart-card .chart-post');
    localStorage.removeItem('puls-posts');
    return off ? '' : 'Posts turned off are hidden after a reload';
  };
  const postsShown = await send('Runtime.evaluate', { expression: `(${postsOnLoad.toString()})()`, awaitPromise: true, returnByValue: true });
  if (postsShown.result?.value) failures.push(postsShown.result.value);

  // 9d. Imported history: its days are in the chart under their note, and bounce rate and time say
  // which days they count, or that a period of imported days alone has none. Then a period of
  // Puls's own after them: no trend against the imported days, and Compare names their tool
  for (const [from, to, want] of [[day(60), day(0), 'Counted since'], [day(60), day(40), 'Not in the Google Analytics history'], [day(29), day(0), 'switch']]) {
    const site = await send('Runtime.evaluate', { expression: `(() => { const s = localStorage.getItem('puls-site'); localStorage.setItem('puls-site', 'blog.example.com'); localStorage.setItem('puls-from', '${from}'); localStorage.setItem('puls-to', '${to}'); return s; })()`, returnByValue: true });
    const waitImported = loaded();
    await send('Page.navigate', { url: `${base}/` });
    await waitImported;
    const importedView = async (want) => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      if (want === 'switch') {
        for (let t = 0; t < 5000 && !document.querySelector('.stat'); t += 100) await sleep(100);
        const fails = [];
        const stats = [...document.querySelectorAll('.stat')];
        if (stats.slice(0, 4).some((s) => s.querySelector('.stat-trend'))) fails.push('no trend arrows against a previous period of imported days');
        if (document.querySelector('.stat-note')) fails.push('a period of Puls\'s own days alone has no "Counted since"');
        // Compare as an earlier step left it, put back afterwards
        const wasOn = !!document.querySelector('.chart-legend-top');
        if (!wasOn) document.querySelector('[data-action="toggle-compare"]')?.click();
        for (let t = 0; t < 3000 && !document.querySelector('.chart-legend-top'); t += 100) await sleep(100);
        const legend = document.querySelector('.chart-legend-top')?.textContent || '';
        if (!legend.includes('Previous period, partly from Google Analytics')) fails.push(`Compare says its previous period is partly imported (says "${legend}")`);
        if (!wasOn) document.querySelector('[data-action="toggle-compare"]')?.click();
        return fails;
      }
      const notes = () => [...document.querySelectorAll('.stat-note')].map((n) => n.textContent);
      for (let t = 0; t < 5000 && notes().length < 2; t += 100) await sleep(100);
      const fails = [];
      if (notes().length !== 2 || !notes().every((n) => n.startsWith(want))) fails.push(`bounce rate and time say "${want}" (say ${notes().join(' | ') || 'nothing'})`);
      if (!document.querySelector('#chart-card .chart-col.in-note')) fails.push('the imported days lie under their note on the chart');
      if (want !== 'Counted since' && [...document.querySelectorAll('.stat-value')][2]?.textContent !== '–') fails.push('a period of imported days alone shows no bounce rate');
      // The import carried days and pages: browsers count Puls's own days, pages do not say so
      if (!document.querySelector('[data-panel="browsers"] .panel-note')?.textContent.startsWith(want)) fails.push(`browsers, which the import did not carry, say "${want}"`);
      if (document.querySelector('[data-panel="popular"] .panel-note')) fails.push('pages, which the import carried, have no note');
      // Goals count Puls's own days, and each tile says how many: the 35 after the import, so 7 a
      // week is 35. A period of imported days alone shows a dash and no target bar
      const goalTile = [...document.querySelectorAll('.goal-tile')].find((t) => t.textContent.includes('Front page'));
      const target = goalTile?.querySelector('.goal-target')?.textContent || '';
      const goalNote = goalTile?.querySelector('.goal-note')?.textContent || '';
      if (want === 'Counted since' && (!/ \/ 35\b/.test(target) || !goalNote.startsWith('In the 35 days since'))) fails.push(`a goal counts and says Puls's own 35 days (says "${goalNote}", target "${target}")`);
      if (want !== 'Counted since' && (goalTile?.querySelector('.goal-value')?.textContent !== '–' || !goalTile?.querySelector('.goal-meta')?.textContent.startsWith(want) || goalTile?.querySelector('.goal-meter') || !target.startsWith('Target 7 per week'))) fails.push(`a goal over imported days alone shows a dash, "${want}" and its target without a bar`);
      if (want === 'Counted since') {
        // The chart opens on the latest days, past the band: its label is pinned at the left edge
        // only while the band is there and its own label is scrolled out
        const scroller = document.querySelector('#chart-card .chart-scroll'), pin = document.querySelector('#chart-card .chart-note-pin');
        const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        await frame();
        if (!pin || !pin.hidden) fails.push('no pinned note label while the band is out of view');
        const inBand = [...scroller.querySelectorAll('.chart-col[data-band]')][8];
        scroller.scrollLeft = inBand ? inBand.offsetLeft : 0;
        await frame();
        await sleep(50);
        if (!pin || pin.hidden || pin.textContent !== 'Imported from Google Analytics') fails.push(`the band's label stays at the chart's edge while the band is there (pin shows "${pin?.hidden ? '' : pin?.textContent}")`);
        // An imported day without hours says so in its hours card, rather than showing none
        inBand?.click();
        for (let t = 0; t < 5000 && !document.querySelector('.hours-missing'); t += 100) await sleep(100);
        if (document.querySelector('.hours-missing')?.textContent !== 'The Google Analytics history has no hours for this day.') fails.push('an imported day without hours says so in its hours card');
        document.querySelector('[data-action="close-hours"]')?.click();
      }
      return fails;
    };
    const r = await send('Runtime.evaluate', { expression: `(${importedView.toString()})(${JSON.stringify(want)})`, awaitPromise: true, returnByValue: true });
    failures.push(...(r.result?.value || ['imported history view did not run']));
    await send('Runtime.evaluate', { expression: `localStorage.removeItem('puls-from'); localStorage.removeItem('puls-to'); ${site.result?.value ? `localStorage.setItem('puls-site', ${JSON.stringify(site.result.value)})` : `localStorage.removeItem('puls-site')`}` });
  }

  // 10. A viewer in another time zone: the footer names the install's, in plain words, and so
  // does an open hours card
  await send('Emulation.setTimezoneOverride', { timezoneId: 'America/New_York' });
  await send('Runtime.evaluate', { expression: `localStorage.setItem('puls-hours', '1')` });
  const wait7 = loaded();
  await send('Page.navigate', { url: `${base}/` });
  await wait7;
  const zoneFoot = async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let t = 0; t < 5000 && !document.querySelector('#app .foot'); t += 100) await sleep(100);
    return document.querySelector('#app .foot')?.firstElementChild.textContent || '';
  };
  const footText = (await send('Runtime.evaluate', { expression: `(${zoneFoot.toString()})()`, awaitPromise: true, returnByValue: true })).result?.value || '';
  if (!/updated \d\d:\d\d, Stockholm time$/.test(footText)) failures.push(`footer names the install's zone for a viewer elsewhere (shows "${footText}")`);
  const zoneHours = async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let t = 0; t < 5000 && !document.querySelector('#hours-card .hours-chart'); t += 100) await sleep(100);
    localStorage.removeItem('puls-hours');
    return document.querySelector('#hours-card .card-subtitle')?.textContent || '';
  };
  const hoursSub = (await send('Runtime.evaluate', { expression: `(${zoneHours.toString()})()`, awaitPromise: true, returnByValue: true })).result?.value || '';
  if (!/^By hour, Stockholm time \u00b7 /.test(hoursSub)) failures.push(`the hours card names the install's zone for a viewer elsewhere (shows "${hoursSub}")`);
  await send('Emulation.setTimezoneOverride', { timezoneId: TIMEZONE });

  // 10b. Reduce Motion: no animation repeats forever, since the reset cuts a cycle to 0.01 ms and
  // one that never ends strobes (the live dot did), and picking a page in search jumps to the top
  // instead of scrolling there smoothly
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const waitMotion = loaded();
  await send('Page.navigate', { url: `${base}/` });
  await waitMotion;
  const motionSteps = async () => {
    const fails = [];
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let t = 0; t < 5000 && !document.querySelector('#chart-card'); t += 100) await sleep(100);
    if (!document.querySelector('.live-dot')) fails.push('no live dot to check');
    // The pull-to-refresh spinner and the loading bar run only for a moment: shown while counting
    const ptr = document.getElementById('ptr');
    ptr.classList.add('refreshing');
    document.body.setAttribute('data-loading', '');
    await sleep(50);
    const endless = document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations === Infinity);
    if (endless.length) fails.push(`no animation repeats forever with Reduce Motion (found ${endless.map((a) => a.animationName + ' on ' + a.effect.target?.className).join(', ')})`);
    ptr.classList.remove('refreshing');
    document.body.removeAttribute('data-loading');
    const scrolls = [];
    const realScrollTo = window.scrollTo;
    window.scrollTo = (...args) => scrolls.push(args[0]);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));
    const input = document.querySelector('#cmd-input');
    input.value = '/pri';
    input.dispatchEvent(new Event('input'));
    for (let t = 0; t < 3000 && !document.querySelector('#cmd-results .cmd-item[data-path]'); t += 100) await sleep(100);
    document.querySelector('#cmd-results .cmd-item[data-path]')?.click();
    window.scrollTo = realScrollTo;
    if (scrolls.length !== 1 || scrolls[0]?.behavior === 'smooth') fails.push(`picking a page in search jumps to the top without a smooth scroll (scrolled ${JSON.stringify(scrolls)})`);
    return fails;
  };
  const resultMotion = await send('Runtime.evaluate', { expression: `(${motionSteps.toString()})()`, awaitPromise: true, returnByValue: true });
  if (resultMotion.exceptionDetails) errors.push(`Reduce Motion steps threw: ${resultMotion.exceptionDetails.exception?.description}`);
  failures.push(...(Array.isArray(resultMotion.result?.value) ? resultMotion.result.value : []));
  await send('Emulation.setEmulatedMedia', { features: [] });

  // 11. The tracking script on a page: sendBeacon is recorded instead of sent, so what the script
  // would send is checked without a row in the database. puls.page() counts the current URL or a
  // path through the same rules as a pageview (data-query, data-collapse-ids), once per URL, never
  // another site's; calls queued before the script loaded are sent in order
  // A token for a group: its dashboard picks among the group's sites, and shows no others
  const groupToken = execFileSync('php', [join(root, 'puls'), 'share:create', '--groups=Shops', '--label=Smoke', '--expires=never'], { env, encoding: 'utf8', input: '' }).match(/PULS_SHARE_TOKEN=(\S+)/)?.[1];
  const wait8 = loaded();
  await send('Page.navigate', { url: `${base}/?share=${groupToken}` });
  await wait8;
  const groupSteps = async (token) => {
    const fails = [];
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const q = (s) => document.querySelector(s);
    const waitFor = async (fn, what) => {
      for (let t = 0; t < 5000; t += 100) { if (fn()) return true; await sleep(100); }
      fails.push(`timed out waiting for ${what}`);
      return false;
    };
    const saved = localStorage.getItem('puls-site');
    if (!await waitFor(() => q('#chart-card'), 'the dashboard of a token for a group')) return fails;
    const read = await (await fetch('/?api&sites&share=' + token)).json();
    if (read.slice().sort().join() !== 'demo.example.com,shop.example.com') fails.push(`a token for a group reads its sites and no others (reads ${read})`);
    if (q('#site-picker').hidden) fails.push('the dashboard of a token for a group has the site picker');
    if (q('#site-btn-label').textContent !== 'All sites') fails.push('the dashboard of a token for a group opens on its sites together');
    if (!q('#menu-btn').offsetParent || !/^Shows the group .+: 2 sites\. /.test(q('#link-shows').textContent)) fails.push(`the dashboard of a token for a group has the menu, which names its group and sites (says "${q('#link-shows').textContent}")`);
    q('#site-btn').click();
    const option = await waitFor(() => q('#site-menu [data-site="shop.example.com"]'), 'a site of the group in the picker') && q('#site-menu [data-site="shop.example.com"]');
    if (option) {
      if ([...document.querySelectorAll('#site-menu [data-site]')].filter((o) => o.dataset.site).length !== 2) fails.push('the picker of a token for a group lists only its sites');
      option.click();
      await waitFor(() => q('#chart-card .card-subtitle')?.textContent.startsWith('shop.example.com'), 'a site picked on a token for a group');
    }
    if (localStorage.getItem('puls-site') !== saved) fails.push('a shared dashboard leaves the viewer\'s own saved site alone');
    return fails;
  };
  const result7 = await send('Runtime.evaluate', { expression: `(${groupSteps.toString()})(${JSON.stringify(groupToken)})`, awaitPromise: true, returnByValue: true });
  if (result7.exceptionDetails) errors.push(`Group token steps threw: ${result7.exceptionDetails.exception?.description}`);
  failures.push(...(Array.isArray(result7.result?.value) ? result7.result.value : []));

  const trackerSteps = async () => {
    const fails = [];
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const sent = [];
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
    navigator.sendBeacon = (url, body) => { sent.push({ url: String(url), body: JSON.parse(body) }); return true; };
    // A pageview carries the referrer; a page's engaged time goes to ?collect too, without it
    const pages = () => sent.filter((b) => b.url.endsWith('?collect') && 'r' in b.body).map((b) => b.body.u);
    const engaged = () => sent.filter((b) => b.url.endsWith('?collect') && !('r' in b.body)).map((b) => b.body);
    window.puls = { q: [], track: function () { this.q.push(arguments); }, page: function () { this.q.push({ page: arguments }); } };
    window.puls.page('/queued/7');
    window.puls.track('queued_event', { a: 1 });
    const el = document.createElement('script');
    el.src = '/?js';
    el.dataset.site = 'smoke-tracker';
    el.dataset.query = 'page';
    el.dataset.collapseIds = '';
    document.head.appendChild(el);
    for (let t = 0; t < 5000 && pages().length < 2; t += 100) await sleep(100);
    // The pageview on load runs through requestIdleCallback, which passes an object: it must count as "/"
    if (pages().join() !== '/queued/:id,/') fails.push(`a queued puls.page() is sent before the pageview on load, through the id rule (sent ${pages().join(', ')})`);
    const ev = sent.find((b) => b.url.endsWith('?event'));
    if (ev?.body.event_name !== 'queued_event' || sent.indexOf(ev) !== 1) fails.push('a queued puls.track() is still sent, in its place in the queue');
    if (!sent.every((b) => b.body.site === 'smoke-tracker')) fails.push('every beacon names the site from data-site');
    history.replaceState(null, '', '/?page=2&q=secret');
    window.puls.page();
    window.puls.page();
    window.puls.page('/products/42?page=3&ref=x');
    window.puls.page('https://other.example/elsewhere');
    window.puls.page(location.origin + '/full/9');
    history.replaceState(null, '', '/');
    const after = pages().slice(2);
    if (after.join() !== '/?page=2,/products/:id?page=3,/full/:id') fails.push(`puls.page() counts the current URL once, a path and a full URL on this site through data-query and the id rule, and nothing for another site (sent ${after.join(', ')})`);
    if (!sent.filter((b) => b.url.endsWith('?collect') && 'r' in b.body).every((b) => b.body.e === 0)) fails.push('a pageview says it is measured (e: 0)');

    // Engaged time: the total so far when the page is hidden, the same total once, and before the
    // next pageview; nothing for a page left within a second
    let hidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    const visibility = (h) => { hidden = h; document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); };
    window.puls.page('/read-me');
    await sleep(1200);
    visibility(true);
    window.dispatchEvent(new Event('pagehide'));
    const first = engaged();
    if (first.length !== 1 || first[0].u !== '/read-me' || first[0].e < 1000 || first[0].e > 5000 || first[0].site !== 'smoke-tracker') fails.push(`hiding the page sends its engaged time once, as a total (sent ${JSON.stringify(first)})`);
    await sleep(400);
    visibility(false);
    await sleep(300);
    window.puls.page('/next');
    window.puls.page('/quick');
    const all = engaged();
    const nextAt = sent.findIndex((b) => b.body.u === '/next' && 'r' in b.body);
    const lastReadMe = sent.findLastIndex((b) => b.body.u === '/read-me' && !('r' in b.body));
    if (all.length !== 2 || all[1].u !== '/read-me' || all[1].e <= all[0].e || all[1].e > all[0].e + 1500 || lastReadMe > nextAt) fails.push(`the next pageview first sends the engaged time so far, without the time hidden (sent ${JSON.stringify(all)})`);

    // Two minutes after the last input it stops counting, so a page left open adds two minutes, not
    // ten; a playing video's timeupdate counts as input. The clock is moved by hand
    const realNow = Date.now;
    let clock = realNow.call(Date);
    Date.now = () => clock;
    window.puls.page('/left-open');
    clock += 10 * 60000;
    visibility(true);
    const leftOpen = () => engaged().filter((b) => b.u === '/left-open').map((b) => b.e);
    if (leftOpen().join() !== '120000') fails.push(`a page left open ten minutes without input counts two (sent ${leftOpen().join(', ')})`);
    clock += 60000;
    visibility(false);
    const video = document.body.appendChild(document.createElement('video'));
    clock += 100000;
    video.dispatchEvent(new Event('timeupdate'));
    clock += 100000;
    visibility(true);
    if (leftOpen().join() !== '120000,320000') fails.push(`a playing video keeps the time counting (sent ${leftOpen().join(', ')}; 240000 would mean it did not)`);
    video.remove();
    Date.now = realNow;
    delete document.hidden;
    return fails;
  };
  const result6 = await send('Runtime.evaluate', { expression: `(${trackerSteps.toString()})()`, awaitPromise: true, returnByValue: true });
  if (result6.exceptionDetails) errors.push(`Tracker steps threw: ${result6.exceptionDetails.exception?.description}`);
  failures.push(...(Array.isArray(result6.result?.value) ? result6.result.value : []));

  // 12. data-strict, on a page without the dashboard's own script: every read that the strictest
  // reading of the ePrivacy rules counts as access to the device is watched, and the script may make
  // none (referrer, width, webdriver, visibility, localStorage), nor listen for input, visibility,
  // leaving, the opt-out hash or clicks (data-outbound and data-auto-events are off). It still sends
  // the page's own address with its campaign, a single-page app's navigation and puls.track()
  const waitStrict = loaded();
  await send('Page.navigate', { url: `${base}/?health` });
  await waitStrict;
  const strictSteps = async () => {
    const fails = [];
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const sent = [];
    const reads = [];
    const listened = [];
    navigator.sendBeacon = (url, body) => { sent.push({ url: String(url), body: JSON.parse(body) }); return true; };
    const watch = (obj, name, value) => Object.defineProperty(obj, name, { configurable: true, get: () => { reads.push(name); return value; } });
    watch(document, 'referrer', 'https://elsewhere.example/');
    watch(document, 'visibilityState', 'visible');
    watch(document, 'hidden', false);
    watch(window, 'innerWidth', 1280);
    watch(navigator, 'webdriver', false);
    const storage = {};
    for (const m of ['getItem', 'setItem', 'removeItem']) {
      storage[m] = Storage.prototype[m];
      Storage.prototype[m] = function () { reads.push(`localStorage.${m}`); return storage[m].apply(this, arguments); };
    }
    const add = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type) { listened.push(type); return add.apply(this, arguments); };
    const logged = [];
    const consoleLog = console.log;
    console.log = (...args) => { logged.push(args.join(' ')); };
    try {
      history.replaceState(null, '', '/?health&utm_source=newsletter');
      const el = document.createElement('script');
      el.src = '/?js';
      el.dataset.site = 'smoke-strict';
      el.dataset.strict = '';
      el.dataset.outbound = '';
      el.dataset.autoEvents = '';
      el.dataset.debug = '';
      document.head.appendChild(el);
      const pages = () => sent.filter((b) => b.url.endsWith('?collect')).map((b) => b.body);
      for (let t = 0; t < 5000 && !pages().length; t += 100) await sleep(100);
      const first = pages()[0];
      if (!first) return ['data-strict still counts the pageview on load'];
      if (Object.keys(first).sort().join() !== 'site,u,utm,v' || first.u !== '/?health&utm_source=newsletter' || first.utm?.source !== 'newsletter' || first.site !== 'smoke-strict') fails.push(`data-strict sends the page's address, its campaign and the site, and nothing the browser holds (sent ${JSON.stringify(first)})`);
      history.pushState(null, '', '/spa');
      for (let t = 0; t < 2000 && pages().length < 2; t += 100) await sleep(100);
      window.puls.page('/next');
      for (let t = 0; t < 2000 && pages().length < 3; t += 100) await sleep(100);
      if (pages().map((b) => b.u).slice(1).join() !== '/spa,/next') fails.push(`data-strict counts a single-page app's navigation and puls.page() (sent ${pages().map((b) => b.u).join(', ')})`);
      window.puls.track('strict_event', { a: 1 });
      if (!sent.some((b) => b.url.endsWith('?event') && b.body.event_name === 'strict_event')) fails.push('data-strict still sends puls.track()');
      if (reads.length) fails.push(`data-strict reads nothing from the browser (read ${[...new Set(reads)].join(', ')})`);
      const kept = listened.filter((t) => t !== 'popstate');
      if (kept.length) fails.push(`data-strict listens for navigation only (also listened for ${[...new Set(kept)].join(', ')})`);
      if (!logged.some((l) => l.startsWith('[puls] strict:'))) fails.push('with data-debug, the console says strict mode is on');
    } finally {
      console.log = consoleLog;
      EventTarget.prototype.addEventListener = add;
      for (const m of Object.keys(storage)) Storage.prototype[m] = storage[m];
    }
    return fails;
  };
  const resultStrict = await send('Runtime.evaluate', { expression: `(${strictSteps.toString()})()`, awaitPromise: true, returnByValue: true });
  if (resultStrict.exceptionDetails) errors.push(`Strict tracker steps threw: ${resultStrict.exceptionDetails.exception?.description}`);
  failures.push(...(Array.isArray(resultStrict.result?.value) ? resultStrict.result.value : []));

  // A white-labelled install on a 12-hour clock, on a server of its own: a shared link's tab names
  // the install, not Puls (the dashboard's tab title, the login page's comes from PHP), and a post's
  // time reads as the install's other clock times. Its shared pages also carry the tracking script of
  // another Puls (the main server here, another origin), which the policy must let through: a
  // violation fails the run
  const WL_PORT = await freePort();
  children.push(spawn('php', ['-S', `localhost:${WL_PORT}`, '-t', join(root, 'public')], { env: { ...env, APP_NAME: 'Acme Stats', TIME_FORMAT: '12h', TRACK_SHARED_URL: `http://localhost:${PHP_PORT}`, TRACK_SHARED_SITE: 'smoke-shared' }, stdio: 'ignore' }));
  await waitForHttp(`http://localhost:${WL_PORT}/?health`);
  const wait9 = loaded();
  await send('Page.navigate', { url: `http://localhost:${WL_PORT}/?share=${token}` });
  await wait9;
  const whiteLabelSteps = async () => {
    const fails = [];
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let t = 0; t < 5000 && !document.querySelector('#chart-card'); t += 100) await sleep(100);
    if (!document.querySelector('#chart-card')) return ['timed out waiting for a shared dashboard on a white-labelled install'];
    const tracker = document.querySelector('script[data-site="smoke-shared"]');
    if (!tracker || tracker.dataset.path !== '/' || tracker.dataset.query !== 'none') fails.push('a shared page carries the tracking script named in TRACK_SHARED_URL, with a fixed page and no query');
    else if (!performance.getEntriesByType('resource').some((e) => e.name === tracker.src)) fails.push('the shared page\'s tracking script loaded from the other Puls');
    if (!document.title.endsWith('Acme Stats') || document.title.includes('Puls')) fails.push(`a shared dashboard on a white-labelled install names the install in its tab (says ${document.title})`);
    const hints = [...document.querySelectorAll('#chart-card .tip-hint-posts')].map((e) => e.textContent).join(', ');
    if (!hints.includes('Post at 12:00 PM')) fails.push(`a post's time in the tooltip follows TIME_FORMAT=12h (says ${hints})`);
    const postDay = document.querySelector('#chart-card .chart-col.has-post');
    if (!postDay) return [...fails, 'no day with posts on the 12-hour install'];
    postDay.click();
    for (let t = 0; t < 5000 && !document.querySelector('#hours-card .hours-posts'); t += 100) await sleep(100);
    const times = [...document.querySelectorAll('#hours-card .hours-post-time')].map((e) => e.textContent).join(', ');
    if (times !== '8:15 AM, 7:40 PM') fails.push(`a post's time in the hours card follows TIME_FORMAT=12h (says ${times})`);
    return fails;
  };
  const result8 = await send('Runtime.evaluate', { expression: `(${whiteLabelSteps.toString()})()`, awaitPromise: true, returnByValue: true });
  if (result8.exceptionDetails) errors.push(`White-label steps threw: ${result8.exceptionDetails.exception?.description}`);
  failures.push(...(Array.isArray(result8.result?.value) ? result8.result.value : []));

  ws.close();
  failures.push(...errors);
  if (failures.length) {
    console.error(`Dashboard smoke test FAILED (${failures.length}):`);
    failures.forEach((f) => console.error('  - ' + f));
    process.exitCode = 1;
  } else {
    console.log('Dashboard smoke test passed: load, section order, islands kept across a refresh, bots, pages to fix and tools folded with a summary (a click opens and is remembered), release markers (newest by number, tip on hover or tap, one line), a long note\'s tooltip wrapped and inside the chart at a scrolled edge, posts (a dot on their day in the main and event chart, how many in the tooltip\'s hint line, which keeps its height so the tallest day\'s fits, the count in the day\'s label, a Posts button only when the period has one, off remembered across a reload; the day\'s posts in its hours card with a link only to a web address and a dot under their hour), breakdown card (count, sparkline, Show all) and its details, arranging cards (keys, drag), renaming a card in place (Enter, saved on blur), undo for card and goal removal, hostile event, path and site names render as text, entry page bounce, annotations (shared view, add, relabel, remove), excluding your own address in Settings, Settings as an overview (folded with a summary that follows changes, the note hint opens Chart notes, folded again on the next open), keyboard drill-down, group by version, funnel incl. unseen event, compare, 90 days, a day without visits (a faint bar that says 0, its tooltip at full strength, no Compare without visits before), chart tab remembered, times in the configured zone (named in the footer for a viewer elsewhere), Today period wording, a period without visits on a tracked site (Today says the page updates by itself, a longer one where to look, no snippet), light theme, All sites (site picker: list under its button, arrow keys, Home and End, typing a name, the mouse moving the one highlight, Escape, a click outside and CMD+K close it; site overview, a row opens the site and is remembered; sites under their group in the picker and the overview, a group\'s header sums its sites, Other sites only counted, a group folds on its header and is remembered, headers on one line at phone width), sites in CMD+K (listed at once, filtered with names that start with the query first, a group\'s name matching its sites, / for pages only, Enter opens the first), a dash for Time / session and Bounce rate under a page filter, logged-in goal for an unseen event (dimmed tile, target bar), tabs pattern, dialog focus trap, status announcements, the tracking script\'s puls.page() (queued, the current URL once, a path or a full URL through data-query and the id rule, another site ignored; engaged time sent when hidden and before the next pageview, once per total, nothing under a second, two minutes at most after the last input, a playing video as input), data-strict (only the page\'s address, its campaign and the site, said in the console with data-debug, a single-page app\'s navigation and puls.track(), nothing read from the browser and no listener but navigation), a white-labelled install\'s name in a shared link\'s tab, a post\'s time on a 12-hour install, a shared page\'s tracking script from another Puls, Reduce Motion (no animation repeats forever, no smooth scroll), imported history (its days under their note, whose label stays at the chart\'s edge while scrolling, bounce rate, time, goals and the cards of kinds it lacks saying which days they count, a goal\'s target over Puls\'s own days and a dash for a period without them, an imported day without hours saying so, no trend arrows against imported days and Compare naming their tool). No JS errors.');
  }
}

main()
  .catch((e) => { console.error('Smoke test error:', e.message); process.exitCode = 1; })
  .finally(cleanup);
