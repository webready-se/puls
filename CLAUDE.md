# CLAUDE.md

## Project Overview

**Puls** — Cookieless, lightweight analytics. One PHP file + SQLite. No frameworks, no dependencies.

- **Tagline:** "One file. No cookies. Full picture."
- **Subtitle:** "See your traffic. Respect their privacy."

## Architecture

Single PHP entry point (`public/index.php`) handles all routing:

| Endpoint | Auth | Purpose |
|----------|------|---------|
| `GET /?js` | No | Serves tracking JavaScript |
| `POST /?collect` | No | Receives pageview data (sendBeacon) |
| `POST /?event` | No | Receives custom event data (sendBeacon) |
| `GET /?pixel&s={site}&p={path}` | No | 1x1 GIF for bot detection |
| `GET /?log&s={site}&p={path}` | No | Server-side bot logging (Nginx mirror) |
| `GET /?status_log&s={site}&p={path}&status={code}` | No | Broken link/redirect tracking (Nginx post_action) |
| `GET /?health` | No | Health check (200/503) |
| `GET /?manifest` | No | PWA web app manifest |
| `GET /?csrf` | No | CSRF token refresh (AJAX) |
| `GET /?share=<token>` | No | Shared read-only dashboard, with a site picker for a token that reads groups |
| `GET /?api&share=<token>` | No | Shared JSON API (scoped to the token's site or groups); the token also works as `Authorization: Bearer <token>`. An expired token gets `401` with its day, an unknown one `404` |
| `GET /?api&days=7[&site=x]` | Yes | JSON API |
| `GET /?api&sites` | Yes | List tracked sites |
| `GET /?api&groups` | Yes | The site groups and their sites (`{group: [sites]}`, limited to the user's sites) |
| `GET /?api&format=md` | Yes | The same as `?api` as a Markdown report for an AI assistant; also with a share token |
| `GET /?api&botDays` | Yes | Bot visits per day, site and bot, from the counts; also with a share token |
| `GET /?api&botAgents` | Yes | The user agents behind unknown bots, or one with `&bot=`; also with a share token |
| `GET /?api&botDetail` | Yes | Only the most crawled pages and the latest bot activity, which read the rows (the dashboard asks when Bots is open; `&bots=summary` leaves them out of `?api`); also with a share token |
| `GET /?api&hours=YYYY-MM-DD` | Yes | One day's pageviews and visitors per hour, with the dashboard's filters (the hourly card), an imported day's from its import (`imported`); also with a share token |
| `GET /` | Yes | Dashboard |
| `POST /?login` | No | Login form submission |
| `POST /?goal_add` | Yes | Add a conversion goal (page path or event name) |
| `POST /?goal_remove` | Yes | Remove a conversion goal |
| `POST /?goal_target` | Yes | Set a goal's target (count per day, week or month); 0 clears it |
| `POST /?breakdown_add` | Yes | Save or rename an event breakdown card |
| `POST /?breakdown_remove` | Yes | Remove a breakdown card |
| `POST /?breakdown_order` | Yes | Save the order of a site's breakdown cards (`ids` in display order) |
| `POST /?annotation_add` | Yes | Add a chart note on a date or date range |
| `POST /?annotation_update` | Yes | Change a chart note's text |
| `POST /?annotation_remove` | Yes | Remove a chart note |
| `GET /?excluded&site=x` | Yes | A site's excluded IPs (and the all-sites ones), plus the caller's own address and whether it is excluded |
| `POST /?exclude_add` | Yes | Exclude an IP or CIDR range on a site (`*` = all sites, only for users with every site) |
| `POST /?exclude_remove` | Yes | Count an excluded IP or range again |
| `GET /?logout` | Yes | End session |

Static file requests (anything with `.` in path) return 404 early to prevent routing conflicts (e.g. favicon.ico triggering CSRF token regeneration), except the PWA icons and `og.png` where a server sends every request to PHP.

### Files

```text
public/index.php        — All backend logic (routing, tracking, API, auth, bot detection)
public/dashboard.html   — The dashboard's markup; PHP serves it with the branding injected and the version in the asset URLs
public/dashboard.css    - The dashboard's styles (the kit's tokens at the top), no build step
public/dashboard.js     - The dashboard's script: fetches the API, renders islands, drill-downs, settings
public/theme.js         - Runs in <head> on the dashboard and the login page: theme before the first paint, the install's accent from the config block
public/login.css, login.js - The login page's styles and its CSRF refresh
public/fonts/           - Figtree (variable woff2) and its SIL Open Font License, copied from the design kit
public/og.png           - The image a pasted share link shows (1200x630), drawn by scripts/og-image.mjs; left out under white-label
llms.txt                - For an AI agent: how to read an install. In the repository, not served by one; the dashboard and a shared link point at it from their <head> unless white-labelled
config.php              — Configuration (loads .env, auto-detects Forge paths)
.env.example            — Environment template (checked in)
.env                    - Optional environment config (gitignored, copy of .env.example)
puls                    — CLI entrypoint (all management commands, interactive with readline)
users.json              — User credentials (bcrypt hashed, auto-created by CLI)
data/puls.sqlite        — SQLite database (auto-created, gitignored)
composer.json           — Platform requirements (PHP 8.3+, pdo_sqlite) + dev dependencies (Pest)
phpunit.xml             — Test configuration (Pest)
tests/                  — Pest test suite (621 tests, unit + feature)
docs/integrations.md    - Tracking setup: script attributes, events, keeping personal data out of URLs, excluding own visits, reverse proxies
docs/api.md             - Read API reference (JSON/CSV, share tokens)
docs/install.md         - Install and run: release download, shared hosting, Nginx, Apache, Forge, Docker, upgrading
docs/configuration.md   - .env settings, users and access, share links, excluding own visits, white-label, CLI reference
docs/import.md          - Importing a site's history: GA4's report exports, the Data API tool, Puls's CSV for other tools
tools/ga4-export.php    - Writes a GA4 property's history as Puls's import CSV through the Data API; runs on the owner's computer from a clone (reads normalize_referrer from public/index.php), not in the release zip
scripts/hooks/pre-push  - Git hook: stops a push that sends a real name (see below), then runs Pest
scripts/hooks/pre-commit, commit-msg - Git hooks: stop a commit whose added lines or message name a real site, customer, server or person
scripts/hooks/real-names - Shared by the name hooks: prints lines that match .private/real-names.txt (gitignored; without it nothing is checked)
scripts/build-release.sh — Builds release zip with runtime files only
scripts/readme-media.mjs - Generates every README image, the drill-down GIF and the social preview (headless Chrome over DevTools protocol + demo DB, ffmpeg)
scripts/smoke.mjs       — Dashboard smoke test: headless Chrome over DevTools protocol, fails on JS errors (no npm deps)
scripts/og-image.mjs    - Draws public/og.png with headless Chrome; run again when the mark or the tagline changes
scripts/seed-demo.php   — Seeds a demo SQLite database with realistic fake data; for the live demo `--token`, `--group`, `--refresh` (reseed in place) and `--top-up`
scripts/seed-benchmark.php - Seeds a benchmark database: 2M pageviews over a year, the same every run (schema from index.php)
scripts/benchmark.php   - Times the dashboard API on a database as the dashboard asks for it, with query plans (`--explain`)
Dockerfile              — Alpine + PHP built-in server (~93MB image)
docker-entrypoint.sh    - Creates .env from .env.example, creates admin from ADMIN_PASSWORD env var
docker-compose.yml      — One-command setup with volume for /app/data
.dockerignore           — Excludes dev files from Docker build
.claude/hooks/php-lint.sh — PostToolUse hook: syntax-checks PHP after edit
.claude/hooks/no-real-names.sh - PreToolUse hook: stops a gh command whose text for GitHub names a real site, customer, server or person
```

**Sensitive files:** `users.json` (accounts, password hashes), `data/*.sqlite` (visitor data) and `.env` are gitignored and must stay that way. Change users and data only through the `puls` CLI. Don't print their contents, query real visitor data, or overwrite or delete them without asking first. Demos, experiments and benchmarks run on seeded data (`data/demo.sqlite` from `scripts/seed-demo.php`). A copy of a real install, when a bug needs one, goes in `.private/` (gitignored) and is deleted afterwards.

### Key Design Decisions

- **No framework** — pure PHP 8.3+, only requires `pdo_sqlite`
- **SQLite with WAL mode** — good concurrent read performance, single-file database; `synchronous=NORMAL`, so a crash or power loss can lose the latest writes but never the database, for a write about ten times cheaper (1 ms to 0.1 ms on a 1 vCPU server)
- **A daily summary for the dashboard** - `daily` holds per site and day what the dashboard counts (views, visitors, bounces, hours, paths with entries and exits, referrers, UTM, channels, countries, browsers, devices, languages, visit lengths), and a view without a path or channel filter reads it instead of the rows: exact, since the visitor hash changes every day. A cache: what rewrites pageviews deletes it (`sites:clean-paths`, `sites:rename`, `sites:remove`), and it is summed again as needed; today is always read from the rows. A new figure counted from pageviews goes in `range_rows()` and `summary_figures()` too, and the test comparing every field with the rows (`DailySummaryTest`) must pass
- **Bots counted per day, by a trigger** - `bot_days` holds visits per site, day and bot, kept by a trigger on `bot_visits`, so nothing that stores a visit can forget it. The dashboard's Bots header reads it, and the most crawled pages and latest activity (which read the rows) are fetched when the section is open (`bots=summary`, `botDetail`). Its own table, not a kind in `daily`: that is a cache that can be deleted and summed again, and the rows go after `BOT_RETENTION_DAYS` while the counts stay. Puls shows what bots do; stopping them is the site's (`robots.txt`, Nginx, the mirror's `map`)
- **One covering index on pageviews** - `(site, created_at, visitor_hash)`: the dashboard's visitor counts, bounces and sessions read it, not the rows. No index on the hash alone: nothing looks a visitor up, and the planner used it to scan the whole table for All sites. A sampled `ANALYZE` once a day (`refresh_statistics`) lets the planner walk the index site by site. Measure a query or index change with `scripts/seed-benchmark.php` and `scripts/benchmark.php` before and after
- **Session-based auth** — CSRF-protected, brute-force lockout per IP (failed logins counted in `audit_log`), bcrypt passwords; a new session id every hour, the old one leading to it for a minute so requests in flight stay logged in; session files in `data/sessions` deleted once a day (PHP's own clean-up does not reach them on Forge)
- **Per-user site access** — users can be restricted to specific sites
- **Self-contained dashboard** — no build tools, no CDN, works offline after load; three files (`dashboard.html`, `.css`, `.js`) plus `theme.js`, with the release and a hash of the files in their URLs (`asset_version()`), so every deploy, not only a release, is fetched and not read from cache
- **Dashboard islands** - `render()` wraps each section in `island(key, html)`, and `patchIslands()` replaces only the islands whose HTML changed since the last render of the same view, so the 60 s refresh leaves the rest of the DOM alone (hover, focus, open drill-downs, tabs, chart scroll). A new section goes through `island()` with a unique key; a list of cards is one `data-island-list` element with a `data-island` key per card
- **Privacy-first** - visitor hash of IP + UA + a random salt per day (`salts` table, deleted at the first request of the next day and left out of backups), so old hashes can never be recomputed; no cookies, no PII stored
- **Forge auto-detection** — `resolve_path()` in config.php detects `/releases/\d+/` pattern and resolves to site root
- **Sender owns the data** - Puls gives sites the controls (`data-query`, `data-path`, no PII in `puls.track`) and documents the risks, but does not inspect, mask or audit what they send. Masking was considered and declined: pattern matching would silently damage legitimate paths and give false confidence
- **A report an assistant can read safely** - `?api&format=md` (`report_markdown`, from the same data as the JSON). Its reader has write access to a site's code, and paths, referrers and event names are what any browser chose to send, so every such value goes through `md_code` (one line, a code span that cannot be closed early) and a name someone typed through `md_text`. A new section must keep to that, and it uses the bot totals only, so the report stays cheap on a site with many crawler visits
- **A token reads one site or some groups** - as the kit says: one token per reader, and no list of sites, since a group follows its sites and a list has to be kept up. To the API it is a user limited to those sites (`share_token_sites`), and a group without sites must never reach that as an empty list, which means every site there. Tokens made before the group work keep what they had: no prefix, and no last day unless given one
- **Share tokens in plain text** - hashing them was considered and declined: a token only reads statistics, which live in the same database, so anyone with the database already has what the token protects. Plain text lets `share:list` show a link again, and needs no migration that the CLI (which opens the database without running migrations) would have to handle
- **Times without an offset** - a stored time is the wall clock of the install's time zone (`TIMEZONE`, else php.ini) with no offset, so days and hours group in SQL as they are. Use PHP's clock, never SQLite's `date('now')`, which is UTC. The dashboard reads a stored time as UTC and formats it as UTC, which keeps that wall clock whatever the viewer's zone, and counts "x min ago" from the API's `now`
- **A browser that sends no language is a bot** - a program driving a real browser runs the script under a browser's user agent, so `detect_bot()` cannot see it. Browsers people use send `Accept-Language`, so `detect_script_bot()` sends a `?collect` without it to Bots and drops a `?event`. Only for those two: a crawler reading a page or the pixel is told apart by its user agent. Stored rows are not moved, since `language` is empty on every row older than the column. No more per-visit rules than this one without measuring what they cost: English, desktop, one page and no referrer also describes real people
- **`data-strict` reads nothing but the page's address** - the strictest readings of the EU's ePrivacy rules (the EDPB's guidelines on Article 5(3), Germany's authorities on § 25 TDDDG) count any read of the visitor's browser as access that needs consent, cookies or not. Under `data-strict` the script sends the path, the query as `data-query` leaves it, UTM parameters and the site, and reads no referrer, width, `webdriver`, visibility, input or `localStorage`, so no engaged time, no `#puls-ignore` and no automatic click events. The page's own address is read, since the browser sent it to the site to get the page. An attribute, so each site chooses; the pixel counting people was set aside (ROADMAP, Epic 25). A new read of the browser in the script must be skipped under `st`: the smoke test watches every such read and listener in strict mode and fails on one. Puls's docs say what it reads, never what a law allows
- **Engaged time, not time between pageviews** - the script counts the time a page is visible and in use (paused while hidden, stopped two minutes after the last input, a playing video's timeupdate counting as one, at most 30 minutes a page) and sends the total so far to `?collect` as `{u, site, e}` when the page is hidden or left; `record_engagement()` raises the visitor's latest pageview of that path within 4 hours to it (`MAX`, so a late or repeated send never lowers it). No id leaves the browser. A pageview from the script carries `e: 0`, so `engaged_ms` is NULL only where nothing was measured, and those rows stay out of the median rather than count as no time. Time / visitor is the median of each visitor's day summed, visits of one page included, and the time on a page under a path filter. A visitor with not a second on screen is left out, as the earlier measure left out visitors of one page: a page never shown is no reader, and on a small site such visitors held the median at 0 s. A visitor's time is cut to steps above a minute (`engaged_seconds_sql`), which keeps the median and holds the summary to a few hundred rows a day instead of thousands. The earlier measure (first to last pageview) stays in the API as `medianSessionSeconds` for scripts, and is not shown: on a site of one page it was mostly the time between two visits
- **Posts next to traffic** - a tool on the same server hands a site's posts to `php puls posts:add --json`, the only way in (a write token over HTTP waits until someone needs it), and the dashboard shows each as a dot on its day, in the day's tooltip and with its link in the hours card. A table of its own (`posts`), not chart notes with a kind: a few a week would bury the notes that matter. One word everywhere, posts: activity already means the bots' latest activity in the dashboard. A caption is stored on one line and a url only when it is a web address, since the dashboard makes it a link
- **Imported history beside, never in, the summary** - `php puls import` writes a site's history from another tool to `imported` (rows of `daily`'s shape: day, hour, path, referrer, utm, channel, country, browser, device, language, with views and visitors) and `imports` (source, days, the kinds it carried, its chart note), migration v35. Not into `daily`: that is a cache which migrations and path clean-ups empty and sum again from the rows, and imported days have none. Only days before a site's first pageview, so no day counts twice, and a new import of a site replaces the last. `summary_figures()` adds it to views and visitors only: bounces, entries, exits and engaged time stay Puls's own, and the cards say "Counted since". Goals count Puls's own days too (no import carries conversions): their rate is a share of `ownVisitors`, not of the totals. The notes name the tool ("Not in the Google Analytics history"), and no change is shown against a previous period of imported days while the period is Puls's own (`previousImported`): that compares two tools, not two periods. What would import wrong figures (reports of different periods or properties, a missing report with the days' totals, a site Puls has not seen) stops before anything is written A filter that reads the rows (page, channel, language) leaves it out, and `imported.shown` says so. The CLI reads GA4's report exports itself, and `-` for stdin, so the files stay on the owner's computer; GA4's channel and source names are copied into the CLI (it does not load `index.php`), with a test that fails if they drift
- **Data quality** — normalize_path strips tracking params (fbclid, gclid, utm_*) and, for Meta ad traffic only, Meta's per-click brid (media_type is kept: it records the ad format); normalize_referrer groups social domains, IDN decode

## Design

This tool follows the Webready open source design kit
(https://github.com/webready-se/open-source-design-kit, cloned next to this repo).
Read its README.md first, then the doc for what you are changing. Copy values and
files from it; never link to it at runtime or install it. When the kit and this
tool disagree, the kit wins, unless this tool's docs say why it differs.

**Calm by default.** The dashboard opens on what most site owners need: the numbers, the chart, pages and sources. More detail is one click away, so a new card or panel usually opens on demand (a click on a day, a row or a button) and can be closed again, rather than being always on. Anyone who wants it always there is served by remembering that it is open, as Compare and the chart tab are remembered, without making it everyone's default. Why: Puls is for busy site owners who are not analytics experts, and every section that is always on pushes the rest further down, on a phone most of all.

**Reduce Motion.** With `prefers-reduced-motion: reduce`, nothing moves or repeats. The reset at the end of `dashboard.css` runs every CSS animation once in 0.01 ms; the one iteration matters, since a cycle of 0.01 ms that repeats forever strobes. Motion asked for from script (a smooth scroll, `scrollIntoView` with `behavior: 'smooth'`, `element.animate`) does not see that reset, so it asks `matchMedia('(prefers-reduced-motion: reduce)')` itself. The smoke test runs the dashboard with Reduce Motion and fails on any animation that repeats forever. Why: motion is what some people get dizzy or sick from, and the setting is the only way they have to say so.

**Motion people know.** Puls moves the way the apps people use every day move, in the ranges Google's Material uses: 0.15 s for what opens over the page (a panel, a menu, a picker), 0.2 s for what opens in place (a section, the hours, an event's details), 0.3 to 0.4 s for what changes size or returns from a state (bars, the chart easing back), ease-out, and closing at once. Each opening plays once: a part that is redrawn gets it from `opening()` in dashboard.js, which takes the class off when done, so a refresh never plays it again. Why: motion that is invented draws the eye to itself; motion that is familiar only says where something came from.

Puls's copy of the kit's tokens is at the top of `public/dashboard.css`, with the kit version it was copied from. Where Puls differs on purpose:

- **Strict CSP, as the kit asks:** `script-src 'self'; style-src 'self'` on every page Puls serves. No inline script, style or handler anywhere: an element names its action in `data-action` (click) or `data-on-<event>` and carries its arguments in `data-*` attributes, one listener per event type dispatches (`actions` in dashboard.js); a bar's width, height or colour travels as `data-w` (percent), `data-h` (pixels), `data-bg` or `data-color` and is applied through the CSSOM by a MutationObserver; fixed values are classes at the end of dashboard.css; the branding and the share reach the page as a JSON data block (`#puls-config`), which the policy does not govern. The smoke test fails on any violation, so a new inline bit never ships
- **White-label.** `APP_ACCENT` sets `--accent-tile` (logo, bars, charts), and `--accent` (text, links, buttons) only where `accent_text_colours()` finds it readable, through `--brand-text` and `--brand-text-dark`
- **`--on-accent`** is Puls's own token for text on a filled `--accent` button: white in light mode, dark in dark mode, since the dark accent is light
- **Chart markers.** Releases are a coral label and notes teal, so the two can be told apart (the kit draws both as slate lines). Posts are a small dot in the accent between the bar and its date: told from a release by shape and place rather than colour, so a month of posts stays calm beside the bars

## Development

```bash
# Initial setup
php puls user:add admin

# Install dev dependencies + activate pre-push hook
composer install

# Run locally
php -S localhost:8080 -t public

# Run tests
./vendor/bin/pest

# Benchmark the dashboard API on 2M seeded pageviews (about 20 s to seed, 800 MB)
php scripts/seed-benchmark.php && php scripts/benchmark.php --explain

# Dashboard smoke test (needs Node 22+ and Chrome; runs in CI as its own job)
node scripts/smoke.mjs

# Add user with site restriction
php puls user:add client --sites=their-site
```

### Screenshots

All README images are generated from a seeded demo database:

```bash
node scripts/readme-media.mjs    # Requires: Node 22+, Chrome, ffmpeg
```

This seeds a temporary database with 30 days of fake data (`scripts/seed-demo.php`: `demo.example.com` and two smaller sites, sessions of one to five pages, nothing dated after now), adds goals with targets, saved cards, a release and a chart note, logs in, picks the demo site and drives headless Chrome over the DevTools protocol. Every image is cut to a dashboard element (`[data-island=...]`), so layout changes do not shift the crops. The drill-down GIF is recorded frame by frame with a drawn pointer and encoded with ffmpeg.

Images in `docs/screenshots/`: `dashboard` and `dashboard-light` (README hero, picked by the reader's color scheme), `dashboard-compare`, `events`, `cards`, `bots`, `drill-down.gif`, and `social-preview` (1280x640, uploaded by hand in the repository settings: GitHub has no API for it).

### Pre-push hook

Tests run automatically before every `git push`. The hook is configured via `composer post-install-cmd` — any contributor gets it after `composer install`. No manual setup needed.

The git hooks and a Claude Code hook also keep real names (sites, customers, servers, people) out of commits, pushes and texts sent to GitHub, from a gitignored list in `.private/real-names.txt`: see `.claude/rules/no-real-names.md`. Without the list, as in a fresh clone, they check nothing.

## Multi-site Hub

Puls is designed as a central hub for multiple sites. Add `data-site="name"` on the tracking script to separate data. Users with empty `sites` array see all sites; restricted users only see their assigned sites.

## Conventions

- English UI, code, and comments
- No external dependencies at runtime — keep it deployable as a file drop
- 4-space indentation in PHP, 2-space in HTML/CSS/JS
- All user input is truncated/sanitized before storage
- Pest for testing (dev dependency only)
- Public text (ROADMAP, docs, changelog) records decisions about Puls and their reasons, not what prompted them. Another public tool, a sibling as much as Plausible, is named when it explains a Puls decision, and one that is not public yet is not named at all (`.private/notes.md`, and the name list keeps it out); coordination between the repos and what was learned in them stays out of the repository's text

## Testing

Pest for tests. Two levels:

- **Unit** (`tests/Unit/`) — pure functions, CLI as subprocess
- **Feature** (`tests/Feature/`) — PHP dev server + HTTP requests

### When to write tests

| Change | Test? |
|--------|-------|
| New or changed API endpoint | Always |
| Bug fix | Always — write test first (TDD), verify it fails, then fix |
| CLI deterministic output (error messages, no-arg fallbacks) | Yes |
| Pure functions (normalize, detect, etc.) | Yes |
| Interactive STDIN prompts | No — manual testing |
| Frontend/dashboard JS | Smoke test — extend `scripts/smoke.mjs` when adding a dashboard feature |

### Principles

- Bug fix = test first. No exceptions.
- API tests are cheap (~5 lines with existing helpers). Write them.
- Don't test what you can't control (STDIN, browser JS).
- Pre-push hook enforces all tests pass before push.

---

## Roadmap

`ROADMAP.md` is the source of truth for what to build. Completed items stay — it's a historical document.

See `.claude/skills/roadmap/` for how Claude should interact with the roadmap.

---

## Session Continuity

On session start:
1. Check for uncommitted work: `git status` and `git stash list`
2. Read `ROADMAP.md` to understand current progress
3. Check for unreleased work: `git log $(git describe --tags --abbrev=0)..HEAD --oneline`
   — suggest a release only per the release policy below (batched, not per PR)
4. Check what others have sent: open issues (`gh issue list`), pull requests from others
   (`gh pr list --search '-author:@me'`) and private vulnerability reports
   (`gh api 'repos/webready-se/puls/security-advisories?state=triage'`). Mention each one
   and suggest a reply; a vulnerability report comes first (SECURITY.md promises a reply within 48 hours)

Merging to main deploys the production installs (Forge); that alone needs no release.
Tagged releases are for self-hosters and are batched, see `.claude/skills/release/`:
- Epic or coherent feature set completed → suggest a minor release, but not sooner than about a week after the last one: a self-hoster upgrades every time we tag, and a version needs time to be the stable one. Until then the next minor gathers more (the production installs already have it from main)
- Security, data loss, or broken install/upgrade fix → suggest a patch release immediately
- Tests, CI, docs, screenshots → never a release of their own
- `CHANGELOG.md` keeps exactly one `## [Unreleased]` section

Write a handoff when the user says "handoff", "bye", "done for today", or similar.
Handoffs go in `.claude/handoffs/` (gitignored), never `docs/handoffs/`: the repo is
public and handoffs name customers and sites. Do not create `docs/handoffs/`, since the
handoff command switches to it (shared, committed mode) whenever it exists.

---

## Memory

When you learn something about how the user prefers to work
(not a project decision, but a personal workflow preference),
suggest saving it with /memory so it persists across sessions.
