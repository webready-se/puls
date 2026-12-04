# Integrations

Puls works with any website or framework that serves HTML. The tracking script is a single `<script>` tag — no npm packages, no build plugins.

## Quick Start (any site)

```html
<script defer src="https://your-puls-domain/?js" data-site="my-site" data-outbound></script>
```

Puls automatically tracks:

- Page views (including SPA client-side navigation via `pushState`/`popstate`, and [`puls.page()`](#counting-a-pageview-yourself) for the rest)
- Referrers, UTM parameters, browsers, devices, languages
- [Engaged time](#engaged-time): how long each page is in use

### Engaged time

The script counts engaged time, the time a page is on screen and in use, which Chartbeat and Parse.ly also count with a shorter pause. It pauses while the tab is hidden, and stops two minutes after the last input (mouse, keyboard, scroll, touch, or a video or audio playing on the page), until the next. So a page left open while nobody is there, or on a computer that went to sleep without hiding it, adds two minutes at most, and a page counts at most 30 minutes in all. When the page is hidden or left, and before the next pageview of a single-page app, it sends the total so far to `?collect` as `{u, site, e}` (milliseconds), nothing for a page left within a second. No id leaves the browser: Puls finds the pageview by the same visitor hash as the pageview's, the site and the path, among the last 4 hours. A pageview from the script carries `e: 0`, which marks it as measured, so pages counted by an older copy of the script, or sent by a server, stay out of the measure rather than count as no time at all.

The dashboard's **Time / visitor** is the median of each visitor's engaged time over a day, visits of one page included; filtered to one page, it is the time on that page.

Expect it to be lower than the time in Google Analytics or Plausible, for two reasons. They show an average, which a few tabs left open pull up, where a median is the time a typical visitor spent. And they count a page in focus whether or not anyone is there, where Puls stops two minutes after the last input.

### Script attributes

| Attribute | What it does |
|-----------|--------------|
| `data-site="name"` | Site name. Separates data in a multi-site setup. Defaults to the hostname. Angle brackets, quotes, backticks, backslashes and control characters are removed. An internationalized domain is stored in Unicode whether it arrives as punycode or not (`xn--bcher-kva.example` and `bücher.example` are one site), from the script, the pixel and the Nginx mirror alike |
| `data-outbound` | Tracks clicks on external links as `outbound_click` ([more](#outbound-link-tracking)) |
| `data-auto-events` | Tracks phone and email clicks, downloads and form submissions ([more](#auto-event-tracking)) |
| `data-version="2.6.0"` | App version on every pageview and event, shown as release markers ([more](#app-version)) |
| `data-query="none"` | Query strings to send: `none` drops them, `page,tab` keeps only those parameters ([more](#keeping-personal-data-out-of-urls)) |
| `data-collapse-ids` | Sends numeric path segments as `:id`, so `/lead/1234` becomes `/lead/:id` ([more](#keeping-personal-data-out-of-urls)) |
| `data-collapse-tokens` | Sends token segments (cuid, UUID and similar ids) as `:token`, so `/movement/ckx3abc...` becomes `/movement/:token` ([more](#keeping-personal-data-out-of-urls)) |
| `data-path="/:token"` | Path to send instead of the page URL ([more](#keeping-personal-data-out-of-urls)) |
| `data-strict` | Sends only the page's address: no referrer, window width, `webdriver`, visibility or `localStorage`, so no sources, devices or engaged time ([more](#strict-mode)) |
| `data-debug` | Logs every pageview and event to the console ([more](#debug-mode)) |

### Checklist for a new site or app

1. If the install sets [`ALLOWED_ORIGINS`](configuration.md#allowed-origins), add the site's domain to it first. Until then every pageview and event from the site gets `403`, so nothing appears in Puls, and the site itself shows no error. This asks whether a domain is let in, and stores nothing: `204` means it is, `403` that it is not.

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' -X OPTIONS 'https://your-puls-domain/?collect' \
     -H 'Origin: https://example.com' -H 'Access-Control-Request-Method: POST'
   ```

2. Add the script tag with `data-site`. The site appears in Puls as soon as its first pageview arrives.
3. Look at your URLs. If any carry search terms, filters with names, record ids or personal links, add `data-query`, `data-collapse-ids`, `data-collapse-tokens` or `data-path` before going live (see below).
4. If you deploy with versions, add `data-version` so releases show on the charts.
5. Add `puls.track` calls for the actions that matter (signups, searches, form results), following the [naming and data conventions](#naming-and-data-conventions).
6. Create users or share links with the CLI: `php puls user:add client --sites=my-site` or `php puls share:create my-site`. A share link also gives read-only [API access](api.md).

## Keeping personal data out of URLs

Puls stores what your site sends. It does not inspect or mask data, so keeping personal data out is the sending site's job, and the script gives you the controls for it. Tracking parameters (`utm_*`, `gclid`, `fbclid` and similar) are always stripped from paths.

**Query strings.** By default the full query string is sent with each pageview. If your URLs carry search terms, filters or anything typed by a user, drop them:

```html
<!-- Drop every query string -->
<script defer src="https://your-puls-domain/?js" data-site="my-app" data-query="none"></script>

<!-- Keep only page and tab, drop the rest -->
<script defer src="https://your-puls-domain/?js" data-site="my-app" data-query="page,tab"></script>
```

The filtering happens in the browser, so the dropped values never reach Puls. Campaign detection still works: UTM and Google Ads parameters are read before the query string is dropped.

**Record ids.** Apps with ids in their URLs get one Top pages row per record. `data-collapse-ids` sends purely numeric segments as `:id`, so `/lead/1234/edit` becomes `/lead/:id/edit`. Segments that only contain digits as part of a word, such as `/2026-report`, are left alone.

**Token ids.** Apps that use cuids, UUIDs or similar generated ids get the same one-row-per-record problem. `data-collapse-tokens` sends such segments as `:token`, so `/movement/ckx3abc9def0ghi1jkl2mno3p` becomes `/movement/:token`. A token is a whole segment of 16 or more letters and digits containing both, or a UUID: the same rule as `sites:clean-paths --tokens`. Words and hyphenated slugs are left alone. It works in single-page apps, since every view is checked, and can be combined with `data-collapse-ids`.

**Personal links.** Some pages are reached through a link that is itself a key, such as `/{token}` for a customer's claim or a password reset. `data-path` replaces the path Puls receives, for pageviews and events. Set it on those pages only:

```blade
{{-- Laravel: a page reached through a personal link --}}
<script defer src="https://your-puls-domain/?js" data-site="claims" data-path="/:token"></script>
```

`data-path` is fixed for the page. In a single-page app it would be sent for every view, so use it on server-rendered pages, and use `data-collapse-tokens` in single-page apps. If you also use the `<noscript>` pixel, send the same value there (`p=/:token`), since the pixel does not run the script.

**Data already stored.** If a site has sent this kind of data before, clean it with the CLI. It works per site and always shows the row counts first with `--dry-run`:

```bash
php puls sites:clean-paths my-app --query --ids --tokens --dry-run
php puls sites:clean-paths my-app --query --ids --tokens
```

`--query` drops query strings (`--keep=page,tab` keeps those parameters), `--ids` collapses numeric segments and `--tokens` replaces token segments (16 or more letters and digits containing both, or a UUID) with `:token`. Take a [backup](install.md#backups) first (`php puls backup`): the rewrite cannot be undone.

**Event data.** The same rule applies to `puls.track`: send stable ids such as a department or a page type, never names, email addresses, phone numbers or user ids.

## Strict mode

Puls sets no cookies and stores nothing in a visitor's browser, but the standard script reads a few things from it: the page the visitor came from (`document.referrer`), the window's width for the device, whether a program drives the browser (`navigator.webdriver`), whether the page is visible and in use for [engaged time](#engaged-time), and the [per-browser opt-out](#per-browser) in `localStorage`. The EU's ePrivacy rules (Article 5(3) of the ePrivacy Directive, written into each country's own law) ask for consent to read information from a visitor's device unless it is strictly necessary, and the strictest readings count any such read, cookies or not. The EU data protection authorities' joint guidelines (EDPB 2/2023) read it that way, and so do Germany's for § 25 TDDDG.

`data-strict` reads none of it. Any value turns it on, `false` too: leave the attribute out to turn it off.

```html
<script defer src="https://your-puls-domain/?js" data-site="my-site" data-strict></script>
```

The script then sends only what comes from the page's own address, which the browser already sent to your site to get the page: the path (or `data-path`), the part after `?` (all of it, unless [`data-query`](#keeping-personal-data-out-of-urls) drops some) and UTM parameters, with the site (`data-site`, or the page's hostname) and the version (`data-version`). A pageview's body in the browser's network tab looks like `{"u":"/products?page=2","site":"my-site","utm":{"source":"newsletter"},"v":"2.6.0"}`. If it has an `r`, `w` or `e`, strict mode is not on: check the attribute's spelling. With [`data-debug`](#debug-mode) the console says `strict` when it is.

It is still a script that sends a request to Puls, and that request carries the visitor's IP address, browser and language, as every request to a server does. Puls counts the browser and language from it, the country from the language, and the visitor from a hash of the IP address and user agent that changes every day; the address itself is not stored. Whether that needs consent on your site is for you to judge, with your own advice where it matters.

What you keep: pageviews and visitors, bounce rate, pages with their entries and exits, countries, languages and browsers, campaigns, events and goals (`puls.track()` still works, since your site decides what it sends), a single-page app's navigation, `puls.page()`, and bot tracking.

What you give up:

- **Sources.** You keep visits from Google Ads clicks that carry `gad_source` (auto-tagging adds it) and from links you tag yourself (`?utm_source=newsletter`, which most newsletter tools can add). Visits from search engines, AI assistants, sites that link to you and social media all count as Direct.
- **Devices.** Every pageview's device is Unknown.
- **Engaged time.** Time / visitor shows a dash.
- **The per-browser opt-out.** `#puls-ignore` does nothing, and a browser opted out before the switch is counted again: [exclude your own visits by IP](#by-ip-address) instead.
- **Automatic click events.** `data-outbound` and `data-auto-events` are off.

A browser driven by a program still goes to Bots when it sends no `Accept-Language` ([Automated Browsers](#automated-browsers)), though without the `webdriver` check a few more can be counted as visitors.

On a site that Puls already counts, add a [chart note](#chart-notes) on the day you switch: from that day Direct rises and devices are Unknown, Time / visitor counts only the days before it, and Compare shows the change as a fall in sources.

## Framework Examples

### WordPress

WordPress has no setting for a script tag, and a tag added to a theme is lost when the theme is updated or changed. A must-use plugin keeps it: create `wp-content/mu-plugins/puls.php` (make the `mu-plugins` folder if it is not there), and WordPress loads it on every page, with nothing to activate. It shows under Plugins > Must-Use, and deleting the file removes it.

```php
<?php
// Puls tracking. Visitors are counted, the site's own writers are not
defined('ABSPATH') || exit;

add_action('wp_footer', function () {
    if (current_user_can('edit_posts')) return;
    $path = wp_parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
    ?>
    <script defer src="https://your-puls-domain/?js" data-site="my-site" data-outbound></script>
    <noscript><img src="https://your-puls-domain/?pixel&s=my-site&p=<?= esc_attr($path) ?>" alt="" width="1" height="1"></noscript>
    <?php
});
```

Anyone logged in who can write posts is left out (administrators, editors, authors, contributors and WooCommerce shop managers), so writing and previewing does not count. Customers and subscribers are counted. The pixel is optional ([more](#bot-tracking-pixel-optional)).

- **A page cache** stores the page a visitor without a login gets, tag included, and builds a fresh page for anyone logged in, so the rule holds with a cache. Clear the cache once the file is in place: pages cached before it have no tag until they expire. If the cache plugin delays JavaScript until the first click or scroll, exclude `your-puls-domain` from that, or visitors who only read are not counted.
- **To check it**, open the site in a private window and search the page source for `your-puls-domain`. Logged in as an editor you will not find it, as intended.
- **A shop** sends more than pages: WooCommerce's order confirmation address carries the order number and its key (`/checkout/order-received/4711/?key=...`), and a search carries what the customer typed (`/?s=...`). Add `data-collapse-ids data-query="none"` to the script tag, or name the parameters to keep ([more](#keeping-personal-data-out-of-urls)). Campaigns are still detected.

Without access to the files, a code snippets plugin can run the block above as a PHP snippet, without its first line (`<?php`), and keeps the rule. One that only takes HTML for the footer takes the `<script>` line as it stands, but counts every visit, your own included: [exclude your own visits](#excluding-your-own-visits) by IP or per browser.

### Next.js

**Pages Router** (`_document.tsx`):

```tsx
import Document, { Head, Html, Main, NextScript } from 'next/document'

export default class MyDocument extends Document {
  render() {
    return (
      <Html>
        <Head />
        <body>
          <Main />
          <NextScript />
          <script defer src="https://your-puls-domain/?js" data-site="my-site" data-outbound />
        </body>
      </Html>
    )
  }
}
```

**App Router** (`app/layout.tsx`):

```tsx
import Script from 'next/script'

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html>
      <body>
        {children}
        <Script
          src="https://your-puls-domain/?js"
          data-site="my-site"
          data-outbound
          strategy="afterInteractive"
        />
      </body>
    </html>
  )
}
```

No custom route change listeners needed — Puls detects Next.js navigation automatically.

### Astro

In your base layout (`src/layouts/Layout.astro`):

```astro
<html>
  <head>
    <script defer src="https://your-puls-domain/?js" data-site="my-site" data-outbound></script>
  </head>
  <body>
    <slot />
  </body>
</html>
```

For static sites, you can also add a `<noscript>` pixel, which logs crawlers that load images but don't run JavaScript ([more](#bot-tracking-pixel-optional)):

```astro
---
const path = Astro.url.pathname
---
<noscript>
  <img src={`https://your-puls-domain/?pixel&s=my-site&p=${path}`}
       alt="" width="1" height="1" />
</noscript>
```

Astro renders the path server-side, so the pixel gets the correct page path.

### Laravel (Blade)

In your base layout (`resources/views/layouts/app.blade.php`):

```blade
<body>
    @yield('content')

    <script defer src="https://your-puls-domain/?js" data-site="my-site" data-outbound></script>
    <noscript>
        <img src="https://your-puls-domain/?pixel&s=my-site&p={{ request()->getPathInfo() }}"
             alt="" width="1" height="1" />
    </noscript>
</body>
```

The pixel is optional ([more](#bot-tracking-pixel-optional)), and `getPathInfo()` gives it the page's path with its leading slash.

### Statamic

In your Antlers layout (`resources/views/layout.antlers.html`):

```antlers
<body>
    {{ template_content }}

    <script defer src="https://your-puls-domain/?js" data-site="my-site" data-outbound></script>
    <noscript>
        <img src="https://your-puls-domain/?pixel&s=my-site&p={{ url }}"
             alt="" width="1" height="1" />
    </noscript>
</body>
```

### React SPA (Vite / Create React App)

In `index.html`:

```html
<body>
  <div id="root"></div>
  <script defer src="https://your-puls-domain/?js" data-site="my-site" data-outbound></script>
</body>
```

Puls hooks into `pushState` and `popstate` automatically — no React Router integration needed. A view that changes the URL with `replaceState`, or without the History API at all, calls [`puls.page()`](#counting-a-pageview-yourself).

### Static HTML

```html
<script defer src="https://your-puls-domain/?js" data-site="my-site" data-outbound></script>
```

That's it. Works on any HTML page.

## Counting a pageview yourself

The script counts a pageview on load and on every `pushState` and `popstate`. A page it cannot see needs a call: a listing that loads more with `history.replaceState` (endless scroll), or an app that changes its views without the History API.

```js
// After the URL has changed: counts the current URL
puls.page();

// Or name the path yourself
puls.page('/products/shoes?page=2');
```

A call goes through the same rules as an automatic pageview: `data-query`, `data-collapse-ids`, `data-collapse-tokens` and the [per-browser opt-out](#per-browser) apply, and the same URL twice in a row counts once, so `puls.page()` right after a `pushState` the script already counted does nothing. A path you pass is used instead of `data-path` for that call. A full URL on the same site works too; one on another site is ignored, with a line in [debug mode](#debug-mode).

The query rules apply to a path you pass as well, so with `data-query="none"` page 2 and page 3 of `/products?page=2` are both `/products` and count once. Keep the parameter that tells pages apart (`data-query="page"`) if each page should count.

`replaceState` is not counted by itself on purpose: sites use it for filters, sorting and tabs, which are not new pages, and with query strings kept every filter change would count. A call says what the site means.

## Custom Events

Track any interaction with `puls.track(name, data)`. Events appear in the dashboard under Traffic > Events. Click an event to open its drill-down:

- **Trend** — one bar per day for the selected period, as count or per 100 visitors, with the previous period overlaid when Compare is on.
- **Group by** — one chip per key found in the event's data. Pick `query` on a `search_miss` event and you get every searched value with count and unique visitors. The most common key is selected on open. **Recent** shows the raw rows instead.
- **New values** — in a grouping, values that did not occur in the previous period carry a `new` badge, and the count of new values is shown next to the chips. "New searches with no result this week" is one click.
- **Totals** — events, visitors, rate per 100 visitors and the change versus the previous period.
- **CSV** — every row in the period with `created_at`, `page_path` and one column per data key.

**Save as card** keeps a grouping on the dashboard: with an event grouped on a key, click **Save as card** and it appears as its own card under Goals, with the top ten values, NEW badges and how many values are new. Click **Details** on a card to open the full drill-down (trend, funnel, CSV) inside it. Click the card title to rename it, for example "Missed searches" for `search_miss` grouped by `query`. Cards follow the selected period and also show on shared dashboards, read-only. API: `breakdowns` in the dashboard response.

Any event can also be a **goal**: open the menu, open Goals, search, and pick the event name from the Events section. The Goals card then shows how many visitors triggered it and the conversion rate, next to page goals. This is the way to measure a conversion that has no thank-you page, such as `feedback_sent` or `pwa_install` in a single-page app. An event does not have to have happened yet: type its name in the goal search and pick **Add event goal**, and it shows No hits yet until the first one arrives. The funnel's **Then** field takes any event name the same way.

The same data is available as JSON: `?api&days=30&event=search_miss&group=query` returns `eventSeries`, `previousEventSeries`, `eventTotals`, `eventKeys`, `eventGroup` (each value with `count`, `visitors`, `new`) and `eventGroupNew`. Add `&format=csv` for the CSV instead. Both work with `&share=<token>` for read-only access, so a script can pull missed searches straight into a backlog:

```bash
curl -s 'https://your-puls-domain/?api&share=TOKEN&days=7&event=search_miss&format=csv' > missed-searches.csv
```

```javascript
// Form submission
document.querySelector('form').addEventListener('submit', function() {
  puls.track('form_submit', { form: 'contact' });
});

// Phone number click
document.querySelector('a[href^="tel:"]').addEventListener('click', function() {
  puls.track('phone_click');
});

// File download
puls.track('download', { file: 'brochure.pdf' });

// Signup with plan info
puls.track('signup', { plan: 'pro' });

// CTA button click
document.getElementById('cta').addEventListener('click', function() {
  puls.track('cta_click', { location: 'hero' });
});
```

The `data` parameter is optional. When provided, it is stored as JSON and visible in the dashboard drill-down.

### Naming and data conventions

- **Event names:** `snake_case`, past tense verb, max 100 characters. `feedback_sent`, `plant_added`, `search_miss` — not `sendFeedback` or `Plant Added`. Events are grouped by exact name, so keep them consistent.
- **Data keys:** short and stable (`query`, `crop`, `zone`), so the same key can be grouped across events over time.
- **Data values:** short strings, numbers or booleans. Trim and lowercase free text before sending (a search query, for example) so the same value is counted once.
- **No personal data.** Never send names, email addresses, phone numbers, user IDs or anything else that identifies a person. Puls stores no PII and events should not become the exception.
- **Limits:** `event_data` is stored as JSON and silently truncated at 1,000 characters. Keep payloads small.
- **Deduplication:** the same event name with the same data from the same visitor within 10 seconds is stored once. Different data within the window counts as separate events, so `search_miss {query: "kale"}` followed by `search_miss {query: "rhubarb"}` records both.

### Calling `puls.track` before the script has loaded

The script is loaded with `defer`, so `window.puls` does not exist until the page has parsed. Single-page apps often fire events earlier than that (reading settings from `localStorage` on first render, PWA launch). Add this stub before any code that tracks, and the script drains the queue when it initialises. It takes [`puls.page()`](#counting-a-pageview-yourself) calls too:

```html
<script>window.puls = window.puls || { q: [], track: function () { this.q.push(arguments) }, page: function () { this.q.push({ page: arguments }) } }</script>
<script src="https://your-puls-domain/?js" data-site="my-site" defer></script>
```

Queued calls are sent in order with the same `site` and `page_path` the live call would have used, before the pageview the script counts on load. The shorter stub from earlier versions, without `page`, still works.

### Debug mode

Add `data-debug` to the script tag to log every pageview and event to the browser console as it is sent:

```html
<script src="https://your-puls-domain/?js" data-site="my-site" data-debug defer></script>
```

```text
[puls] pageview /guides/carrot
[puls] draining 2 queued event(s)
[puls] event zone_set {zone: 4}
[puls] engaged /guides/carrot 48213
```

Beacons are fire-and-forget, so this is the only way to see from the browser what Puls received. Remove the attribute in production.

### App version

Add `data-version` to the script tag and every pageview and event carries it:

```html
<script src="https://your-puls-domain/?js" data-site="my-site" data-version="2.6.0" defer></script>
```

The day a version is first seen shows as a marker on the pageview chart and on each event's trend, so "before and after 2.6.0" is visible without looking up release dates. In an event drill-down, **Group by version** splits counts per version. Versions are cleaned to letters, digits and `. - + _`, max 50 characters. With Vite, `data-version="%npm_package_version%"` or an injected `import.meta.env` value keeps it in sync with `package.json`.

### Chart notes

Some spikes have no source in the data: a film shown in the Facebook or Instagram app sends no referrer, so its visitors land under Direct and Social. Click **+ Note** on the pageview chart to mark the date, with an optional end date for something that runs over several days, such as a campaign week. A single day shows as a line with its text, a range as a tinted band. Notes are per site, show on event trends too, and appear on shared dashboards, read-only. Change the text or remove a note under **Settings**. API: `annotations` in the dashboard response, `[{id, site, date, end_date, label}]`, every note that overlaps the period.

### Posts next to traffic

A post on Instagram, Facebook or a blog can show on the day it went out, next to the visits it brought: a small dot on the day's date line, how many in the day's tooltip, and, a click on the day away, the posts under that day's hours with a link to each. A **Posts** button beside Compare hides them, remembered per viewer; it shows only when the period has a post. The API has them as `posts`.

Puls does not fetch posts itself. A tool on the same server that collects a site's posts hands each one to the CLI, one post as JSON on stdin:

```bash
echo '{"id": "instagram:17900000000000001", "site": "shop.example", "at": "2026-11-03T08:15:00+00:00",
  "sources": ["instagram", "facebook"], "text": "The autumn collection is in",
  "url": "https://www.instagram.com/p/EXAMPLE/"}' | php /path/to/puls posts:add --json
```

- `id`: the sender's id for the post. The same id for the same site again is taken as done, so a sender that delivers at least once can send it again after a run that failed halfway
- `site`: the site as Puls names it (its `data-site`, or the domain). Puls takes posts for a site once it has had a visit, or a group (`sites:group --new`), so set the site up in Puls first
- `at`: when it went out, ISO 8601 with an offset. It shows on that day in the install's [time zone](configuration.md#time-zone)
- `sources`: where it went out, a list of short lowercase names (`instagram`, `facebook`, `rss`)
- `text` (optional): the caption, kept on one line and at most 280 characters
- `url` (optional): a link to the post; anything but `http://` or `https://` is dropped, and the post kept

It exits 0 when the post is stored or already there, and 1 with one line on stderr that says why otherwise (not a post, an unknown site, a locked database), so the sender can try again and show the line. Run the sender as the user the web server runs as (`forge` on Forge): SQLite keeps a `-wal` and a `-shm` file next to the database, and one created by another user can stop the dashboard from writing. A caption edited on the platform is not updated: the id is done. `php puls posts:list` shows what arrived, and `php puls posts:remove` takes out a post deleted on the platform or sent to the wrong site.

### TypeScript

Puls ships no npm package. Declare the global once in your project:

```typescript
// puls.d.ts
interface Puls {
  track(name: string, data?: Record<string, string | number | boolean>): void;
  page(path?: string): void;
}

declare global {
  interface Window {
    puls?: Puls;
  }
}

export {};
```

Then call it as `window.puls?.track('plant_added', { crop: 'carrot' })`. The optional chaining keeps the call safe if the script is blocked; combine it with the queue stub above if you need early events to survive.

## Auto Event Tracking

Add `data-auto-events` to the script tag to automatically track common interactions — no custom code needed:

```html
<script src="https://your-puls-domain/?js" data-site="my-site" data-outbound data-auto-events defer></script>
```

| Interaction | Event name | Data captured |
|---|---|---|
| Phone click (`tel:`) | `phone_click` | number, page |
| Email click (`mailto:`) | `email_click` | email, page |
| File download (PDF, DOC, XLS, ZIP, etc.) | `download` | file, url, page |
| Form submission | `form_submit` | form, action, page |

All events appear in the dashboard under Traffic > Events with full detail. No markup changes needed — Puls detects these interactions automatically via event delegation.

`form_submit` is skipped when the page called `preventDefault()` on the submit, so a search box or a form handled in JavaScript is not counted as a submission. The `form` field comes from `data-puls-event` on the form, falling back to its `name` or `id`, so several forms on one site can be told apart with **Group by form** in the dashboard:

```html
<form data-puls-event="newsletter" action="/subscribe" method="post">
```

If you handle the submit yourself and want to count only successful sends, call `puls.track('newsletter_sent')` after the response instead.

## Outbound Link Tracking

Add `data-outbound` to the script tag to auto-track clicks on external links:

```html
<script src="https://your-puls-domain/?js" data-site="my-site" data-outbound defer></script>
```

Clicks on links pointing to other domains are tracked as `outbound_click` events. Results appear in the dashboard under Traffic > Outbound, with drill-down showing which pages the clicks came from.

## Excluding Your Own Visits

Your own and your team's visits can be left out of the numbers in two ways. Both apply to pageviews and events only. Bot visits and broken links are logged as before.

### By IP address

Pageviews and events from an excluded address or range are dropped before anything is stored. Use it for an office or another network with a fixed IP.

In the dashboard, open **Settings**: the **Excluded IPs** line already says whether your IP is counted. Open it, and it shows your own address as Puls sees it, with **Exclude it** to stop counting it, and the site's list, where you can add an address or range with a label, or remove one with ×. Pick a site first when you can see several. Rows for all sites are listed too, and only a user with access to every site can add or remove them.

From the CLI:

```bash
php puls exclude:add my-site 81.2.3.4 --label=Office   # one address
php puls exclude:add my-site 81.2.3.0/24              # a range (CIDR)
php puls exclude:add '*' 2001:db8:1::/48              # IPv6 prefix, on all sites
php puls exclude:list [my-site]
php puls exclude:remove [my-site 81.2.3.4]
```

Without arguments, `exclude:add` asks for the site (or all sites), the address and a label. To find your address, search for "what is my ip" from the network you want to exclude. Home connections and phones often change IP, and IPv6 at home usually changes within a fixed prefix (often a `/56` or `/64`), so exclude the prefix rather than a single address, or use the per-browser opt-out below (not with `data-strict`).

If Puls runs behind a reverse proxy, load balancer or Cloudflare, set `TRUSTED_PROXIES` so it sees the visitor's address, see [Behind a Reverse Proxy](#behind-a-reverse-proxy-docker-cloudflare-load-balancers).

### Per browser

Open any page on the tracked site with `#puls-ignore` at the end of the address, for example `https://example.com/#puls-ignore`. A message confirms it, and from then on that browser sends nothing to Puls for that site. Open a page with `#puls-track` to be counted again.

It is stored in the browser's `localStorage` (no cookie), so it follows the device across networks but has to be done once per browser and site, and clearing the site's data resets it. With `data-debug`, skipped pageviews are logged to the console. With [`data-strict`](#strict-mode) the script never reads `localStorage`, so the opt-out does nothing there: exclude your IP instead.

## Bot Tracking Pixel (optional)

Add a `<noscript>` pixel to log crawlers that load images but don't run JavaScript. It logs bots only: a request whose user agent Puls does not know as a bot is ignored, so a person with JavaScript turned off is not counted. Most crawlers fetch the HTML alone and never request the pixel, so where you can use the [Nginx mirror](#server-side-bot-tracking-nginx-mirror), it sees far more of them.

```html
<noscript>
  <img
    src="https://your-puls-domain/?pixel&s=my-site&p=/current-path"
    alt=""
    width="1"
    height="1"
  />
</noscript>
```

The image is a transparent GIF, so it needs no inline style to hide it, and a strict [CSP](#content-security-policy-csp) has none to block. If the line it takes at the end of the page matters, hide it with a class from your own stylesheet.

For server-rendered sites (WordPress, Astro, Laravel, Statamic), you can inject the current path dynamically — see the framework examples above.

## Automated Browsers

A program that drives a real browser runs the tracking script and shows an ordinary browser's user agent, so its name says nothing. Browsers people use send an `Accept-Language` header with every request, so a pageview without one goes to Bots as "Automated browser" instead of counting as a visitor, and an event without one is dropped.

- A request you send to `?collect` or `?event` yourself, from a server or a test, needs the header to count.
- A proxy in front of Puls has to pass the header on. If every visit lands under "Automated browser", check that first.
- A program that sets the header counts as a visitor. Puls looks at no more than this per visit: a mistake here would remove real people from your numbers.

## Behind a Reverse Proxy (Docker, Cloudflare, load balancers)

This is about what sits in front of **Puls**, not the tracked site. The tracking script sends pageviews and events from the visitor's browser straight to Puls, so a proxy in front of your site does not matter.

Puls uses the visitor's IP address for the daily visitor hash (unique visitors, sessions, bounce rate, funnels), for [IP exclusion](#by-ip-address) and for the login lockout. By default it takes the address the connection comes from. That is right when visitors connect to Puls directly, as with Nginx and PHP-FPM on the same server (Laravel Forge, most VPS setups) or the Docker image with its port published directly.

If something forwards requests to Puls instead, such as Nginx, Caddy or Traefik in front of the Docker container, a load balancer, or Cloudflare with the proxy enabled, every request comes from the proxy. Puls then sees one address for everyone: unique visitors are counted by browser only, IP exclusion cannot match, and one person's failed logins lock out everyone. List the proxies in `.env`:

```env
TRUSTED_PROXIES=172.16.0.0/12          # e.g. the Docker network your proxy runs on
```

Comma-separated IPs or CIDR ranges. For Cloudflare, add its published ranges from <https://www.cloudflare.com/ips/>. Requests from a trusted proxy have the visitor's address read from `X-Forwarded-For` (from the right, skipping trusted proxies) or `X-Real-IP`. Requests from anywhere else keep the connection address, because anyone can send those headers.

The proxy must forward the visitor's address. For Nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

Caddy and Traefik send `X-Forwarded-For` by default.

## Server-side Bot Tracking (Nginx Mirror)

The JavaScript tracking script only runs in browsers. To also capture bots, crawlers, and automated clients, use Nginx's `mirror` directive to send a copy of each request to Puls:

```nginx
# Outside the server block: which user agents are sent to Puls
map $http_user_agent $is_bot {
    default 0;
    ~*(bot|crawl|spider|GPTBot|ClaudeBot|Bytespider|Meta-ExternalAgent|Applebot|Ahrefs|Semrush|facebookexternalhit) 1;
    ~*(axios|python-requests|Go-http-client|curl/|wget/|httpie|node-fetch|undici|ruby|perl|java/|scrapy|puppeteer|playwright|HeadlessChrome|PhantomJS|Pingdom) 1;
}

# Inside the server block
location / {
    mirror /_puls_log;
    # ...your existing proxy_pass or try_files
}

location = /_puls_log {
    internal;
    if ($is_bot = "0") { return 204; }
    resolver 127.0.0.53 valid=300s;   # systemd-resolved (Ubuntu, Forge); elsewhere your DNS server
    proxy_ssl_server_name on;
    proxy_pass https://your-puls-domain/?log&s=my-site&p=$request_uri;
    proxy_set_header Host your-puls-domain;
    proxy_pass_request_body off;
    proxy_set_header Content-Length "";
    proxy_connect_timeout 2s;
    proxy_send_timeout 2s;
    proxy_read_timeout 3s;
}
```

The `map` and the `if` line matter: `mirror` copies every request, and without them every visitor's page and asset requests reach Puls and are listed as "Unknown client". `php puls nginx:config` prints the whole block for a site, with the map.

Three lines are easy to leave out, and each failure is silent. `resolver`: a `proxy_pass` with a variable in it is resolved at runtime, and without one Nginx logs "no resolver defined" and drops the mirror. `proxy_ssl_server_name on`: without SNI the copy reaches the server's default HTTPS site instead of Puls. `proxy_pass_request_body off`: a mirror copies the request body too, and Puls has no use for it. The timeouts keep a slow Puls from holding the visitor's connection: the visitor's response is not delayed by the mirror, but the connection stays busy until the mirror has finished.

Puls deduplicates: the same bot on the same site and path counts once per 10 seconds, so a page that mirrors more than once is one visit.

Puls counts GET and HEAD only. A crawler that renders a page also runs its script, and the mirror copies what that script posts with its method, but an endpoint a page calls is not a page being read.

A site with many pages gets far more crawler visits than visitors, some hundreds per visitor. Puls only shows them, so stopping one is the site's choice: in `robots.txt` or Nginx, which also spares the site, or by leaving it out of the `map` above, which only keeps it out of Puls. `IGNORED_BOTS` drops a bot for the whole install, and `BOT_RETENTION_DAYS` sets how long each visit is kept.

### Checking that the mirror fires

A mirror leaves no trace by default. To see every copy and the status Puls answered, log the subrequests inside the location while you set it up:

```nginx
location = /_puls_log {
    internal;
    log_subrequest on;
    access_log /var/log/nginx/puls-mirror.log;
    # ...the lines above
}
```

Two things to know when the log stays empty or shows more than expected:

- The mirror runs the server block's rewrite-phase rules again (`if`, `rewrite` and `return` at server level), with `$uri` set to `/_puls_log`. A server-level rule that returns for a broad pattern, such as a maintenance page for every path without a dot, swallows every mirror without a trace. Put such rules in `location /`, or exclude `/_puls_log`.
- When `mirror` is set in the server block rather than in `location /`, an internal redirect from `try_files ... /index.php` or `error_page 404 /index.php` starts the request over and mirrors it again, so one page can arrive two or three times (deduplicated by Puls, see above). `mirror off;` in the locations for static files keeps assets out altogether.

## Zero-Downtime Deploys (Laravel Forge)

Puls auto-detects Forge's release directory structure (`/home/forge/site/releases/123/`). The database and user credentials are stored in the site root, not the release directory — so deploys don't lose data.

No symlinks or custom deploy scripts needed. The default Forge deploy script works out of the box:

```bash
$CREATE_RELEASE()
cd $FORGE_RELEASE_DIRECTORY
$ACTIVATE_RELEASE()
```

First-time setup:

```bash
cd /home/forge/your-site/current
php puls user:add admin
```

## Rate Limiting (Nginx)

If you set `ALLOWED_ORIGINS` in `.env`, Puls already rejects tracking data from unknown domains server-side. But as good practice, you can add Nginx rate limiting to protect against brute-force attempts on the login and excessive requests to the collect endpoint:

```nginx
# Outside server block
limit_req_zone $binary_remote_addr zone=puls_collect:10m rate=10r/s;
limit_req_zone $binary_remote_addr zone=puls_login:10m rate=5r/m;

# Inside server block
location / {
    # ...existing config
}

# Rate limit the collect endpoint
location = /index.php {
    limit_req zone=puls_collect burst=20 nodelay;
    # ...existing fastcgi config
}
```

For login protection, Puls already has built-in brute-force lockout per IP address (configurable via `MAX_LOGIN_ATTEMPTS` and `LOCKOUT_MINUTES` in `.env`).

## Content Security Policy (CSP)

If your site uses CSP headers, allow the Puls domain:

```text
script-src https://your-puls-domain;
connect-src https://your-puls-domain;
img-src https://your-puls-domain;
```

`script-src` loads the tracking script and `connect-src` lets it send pageviews and events. `img-src` is for the [`<noscript>` pixel](#bot-tracking-pixel-optional); without it the pixel is blocked.

The [stub for calling `puls.track` early](#calling-pulstrack-before-the-script-has-loaded) is an inline script, which a CSP without `'unsafe-inline'` blocks. Allow it by its hash:

```text
script-src https://your-puls-domain 'sha256-ueSBnEDwOUKd/Lkz3C9djkHPjh1SIXZ+32upwHRmORs=';
```

The shorter stub from earlier versions, without `page`, has the hash `'sha256-GAkijOUCDhWurpZ6NiC3T8Wnzrz6/IIAtXUhidMnKCE='`, so a site that keeps it keeps its policy.

The hash holds for the stub exactly as shown, on one line with nothing else between `<script>` and `</script>`. A line break, an indent or one changed space gives another hash, so a framework that reformats the stub needs its own (Chrome's console names the hash of an inline script it blocked). If your CSP uses a nonce, give the stub the nonce instead. Or put the line in a file on your own site, loaded before the Puls script, which `script-src 'self'` covers:

```html
<script src="/puls-stub.js"></script>
<script src="https://your-puls-domain/?js" data-site="my-site" defer></script>
```
