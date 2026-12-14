# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.33.1] - 2026-12-14

### Fixed

- **Removing old bot visits no longer holds up tracking on an install with millions of them.** Each batch of 5000 that the clean-up after midnight removes read every visit still to be removed, so after a lower `BOT_RETENTION_DAYS` a batch could take seconds while tracking waited for it. Each batch now reads only its own visits.

- **A backup that would leave less than 1 GB free now stops with exit 1 instead of filling the disk.** It writes a copy as large as the database before compressing it, and nothing looked at the space first, so on a nearly full disk it took the last of it while it ran, and every site and database on the server failed to write until it was done. It now looks before the copy and while compressing, and stops where it would leave less than 1 GB free (a twentieth of a disk smaller than 20 GB). It says how much to free, removes what it wrote and keeps the older backups, so no new backup is written that night: a job that pings or copies only after a backup that worked will tell you ([backups](docs/install.md#backups)). Its sizes from 1 GB up now read in GB.

- **An install's sign-in page and dashboard no longer show up in search results.** Only a share link's answers asked search engines not to index them, so a search engine that found an install's address could index its sign-in page. Every answer except the tracking script now carries `X-Robots-Tag: noindex`, and the sign-in page and the dashboard also carry a `robots` meta tag. The tracking script is left alone, as it belongs to the sites that load it. An address already indexed drops out the next time the search engine reads it.

## [1.33.0] - 2026-12-04

### Added

- **`data-strict` on the script tag counts pageviews from the page's address alone, without reading the referrer, the window, the page's visibility or the browser's storage.** The standard script stores nothing in the visitor's browser unless you opt your own browser out, but it reads the referrer, the window's width, `navigator.webdriver`, whether the page is visible and in use, and the per-browser opt-out in `localStorage`, and the strictest readings of the EU's ePrivacy rules (the EU data protection authorities' joint guidelines, and Germany's for § 25 TDDDG) count any such read as access that needs consent. In strict mode the script sends the path, the query as `data-query` leaves it, UTM parameters, the site and the version, says so in the console with `data-debug`, and Puls adds the browser, language and country from the request as before. The site gives up referring sites, devices, engaged time, the `#puls-ignore` opt-out (exclude by IP instead; a browser opted out before is counted again), `data-outbound` and `data-auto-events`; `puls.track()` and a single-page app's navigation work as before. The README no longer says Puls works without a consent banner: it says what the script reads, and leaves the judgement to the site's owner. Reported by @flowdee (#219).

- **A site's history from Google Analytics, or the tool it used before, can be imported, so the chart does not start on the day Puls did.** `php puls import` reads GA4's own report exports as they are downloaded (Pages and screens, User acquisition, Traffic acquisition and its sources, each with Date as secondary dimension), in English or Swedish, from files or piped over ssh with `-`, so they never have to lie on the server. `tools/ga4-export.php` gets every kind Puls keeps from GA4's Data API, hours, campaigns and countries too, and any other tool can write Puls's CSV of rows per day. Only the days before a site's first pageview are imported, so no day counts twice; a new import replaces the last and says so, `--dry-run` shows what it would do, and `import:remove` takes it out. Before anything is written it stops at what would import wrong figures: reports of different periods (GA4 goes back to its default between them) or properties, a missing report with the days' totals, page titles instead of paths, and a site Puls has not seen, most often a misspelt name (`--new` for one before its first visit). A chart note spans the imported days. Bounce rate, time per visitor, entry and exit pages, goals, events and any card the import had no rows for count only Puls's own days and say so, naming the tool ("Counted since Nov 4", "Not in the Google Analytics history"), since another tool counts those another way or not at all. A goal's share, target and sparkline cover the same days, and its tile says how many. No change is shown against a previous period of imported days while the period itself is Puls's own, since that compares two tools rather than two periods, and Compare says its previous period is from Google Analytics. A page, channel or language filter leaves the imported days out and says so. In the API, `imported` and `previousImported` say which days are imported, `bounceRate` is `null` for a period of imported days alone, and a channel's `pages_per_visitor` is `null` when its visitors came without views ([import history](docs/import.md)).

- **A share link pasted into a chat shows the site it opens, that it is view only, and an image.** A preview (Slack, Teams, iMessage, WhatsApp) reads the page without running its script, so it showed the title Puls and a description of the tool written for a developer, on a white-labelled install too. The title now starts with the site, or the groups (`shop.example – website statistics`), the description says the link is view only, with no sign-up or login, and that only people with the link can open it, and the image is the mark and "Your website's visitors" over the day bars, the same for every link and readable in the square a chat crops it to. It holds no figures, since a preview service keeps the image on its own servers and shows it to everyone in a channel. Only an install with an `APP_NAME` of its own names itself as the site, since a chat otherwise shows the install's address, which the reader may know, and one with its own `APP_NAME` or `APP_ACCENT` shows no image. The image's address comes from `APP_URL`, else the address the page was opened on, with `https` from `X-Forwarded-Proto` when the proxy is in `TRUSTED_PROXIES` ([when a link is pasted](docs/configuration.md#when-a-link-is-pasted)).

### Changed

- **A note over a range of days keeps its name in view.** Its label sits on its first day, and the chart opens on the latest days, so a campaign that began before them showed as a tint behind the bars with no name. While the band reaches the chart's left edge, its label stays there, as the month does at the foot, and each day under it names the note in its tooltip and to a screen reader.

- **A share link is never indexed by a search engine.** Every answer to a share token, the dashboard and the API, carries `X-Robots-Tag: noindex`, and the page a `robots` meta tag, so a link that ends up on a public page does not put a site's statistics in a search engine. The live demo is a share link, so it is left out too.

- **The channels AI and Social can be told apart.** Both were violet, with a difference of 6 where 15 is the least for two colours to be told apart, and almost none for a colour-blind reader. AI is blue and Social wine, pale pink in dark mode, in the channels, and Social the same in Bots. The fifth slice of a donut is blue too. Each still has its name and number beside it.

### Fixed

- **Puls no longer stalls for a minute or two at midnight.** The first bot visits after midnight each looked up which old bot visits to remove, and on an install with millions of them SQLite answered through an index and a sort that took 30 seconds on a small server, the time PHP-FPM gives a request: each was stopped and the next began again, until one finished. Meanwhile PHP's workers ran out, so tracking calls for every site timed out, and on a server where PHP serves other sites too, those waited as well. The lookup now reads the visits in time order and stops at the first it keeps, in a few milliseconds.

- **A deploy reaches a browser that had the dashboard open before it, not only a release.** The dashboard's and the login page's scripts and stylesheets were linked with the release's number alone, and Nginx serves them without a cache lifetime, so a browser kept the old ones for hours by its own guess and ran the old script against the new API. Their addresses now carry a hash of the files as well, so a changed file is a new address.

- **A long chart note's tooltip wraps and stays inside the chart.** It ran on one line as wide as the note, so a long note was cut off at the chart's edge, also on a day a scroll had brought to the edge, which only the first and last day were kept inside of. It now wraps at 300 pixels and is moved in when it would stick out.

- **A day nobody visited is in the chart as a faint bar that says 0.** It was left out, so the days around it stood side by side as if they followed each other, the month's name went missing when its 1st had no visits, and Compare paired days by their place in the list: after a day without visits, each day was compared with the wrong one in the previous period. The API's `pageviews` and `previousPageviews` now list every day of the period up to today, a day without pageviews as 0, and Compare is offered when the previous period had visits. An hour without visits, or a day without the event in an event's chart, is the same faint bar, and an hour's tooltip is no longer faded with it.

- **Today before its first visit says so, instead of asking for the tracking snippet.** A period without visits showed what a new install shows, "No data yet. Add the tracking snippet below", on a site that had visits the day before. Today now says there have been no visits yet and that the page updates by itself. A longer period without visits says so too, and tells whoever runs the install to check that the tracking script is still on the site's pages, since a script taken off a site looks just like that. A shared link never shows the snippet, and an install with no visits at all still gets it.

- **A `%2B` in a path is a plus from the pixel and Nginx too.** The pixel, the Nginx mirror and the status log decoded the path a second time as form data, where a plus is a space, so a crawler's visit to `/c%2B%2B` was filed under `/c  ` in Bots and Pages to fix, beside the pageviews' `/c++`. A path that was percent-encoded before it was put in the URL is still decoded.

## [1.32.0] - 2026-11-19

### Added

- **Each release is a Docker image, `ghcr.io/webready-se/puls`, so Docker runs Puls without building it.** For amd64 and arm64 (a Raspberry Pi or an ARM server too), tagged `latest`, the minor version and the exact version, and started and checked for a healthy answer before it is published. `docker-compose.yml` runs the image instead of building the checkout, and [Docker](docs/install.md#docker) shows a first start with a long random password for the login, shown once. Building it yourself still works.
- **`php puls backup` writes a checked, compressed copy of the database.** It copies one moment while tracking goes on writing (`VACUUM INTO`), checks the copy, compresses it with gzip and reads it back, and only then removes the backups beyond the newest 7 (`--keep=N`); a copy that fails a check is removed instead. The copies go to `data/backups/` (or a folder you name), readable by their owner only, under a name that starts with a dot until they are whole, so a job that copies them off the server never takes half a backup. A copy leaves out the day's salt for the visitor hash: with it and the web server's access log, that day's hashes could be computed again, which the salt deleted each day is there to prevent. Two runs at once, such as two scheduled jobs at the same minute, take turns on a lock, and a run says it backed up only when the copy is in place. [Backups](docs/install.md#backups) has the nightly job, copying them off the server with rclone, and restoring one, and the Forge section says how to close `data/` to the server's other users.
- **Posts from Instagram, Facebook or a blog show on their day, next to the traffic.** A tool on the same server that collects a site's posts hands each one over with `php puls posts:add --json`, and the dashboard shows a small dot under the day's bar, how many in the day's tooltip, and, under the day's hours, each post with its time and a link, so a post at 08:15 sits beside the visits hour by hour. A Posts button beside Compare hides them, remembered per viewer; it shows only when the period has a post, so a site without posts sees nothing new. The same post sent again is taken once, a caption stays on one line, and a link is kept only to a web address. `posts:list` shows what arrived and `posts:remove` takes one out. The API has the period's newest 500 in `posts` and their number in `postsTotal`, and the Markdown report lists the latest 20. Puls does not fetch posts itself: what the platforms show (likes, reach) stays there, and what is new is the post next to its visits. How to send them: [posts next to traffic](docs/integrations.md#posts-next-to-traffic).
- **Time / visitor: engaged time.** The script now counts engaged time, the time a page is on screen and in use, which Chartbeat and Parse.ly also count with a shorter pause: paused while the tab is hidden, stopped two minutes after the last input (mouse, keyboard, scroll, touch, or a video playing), and at most 30 minutes a page, and the card that said Time / session shows the median of each visitor's engaged time in a day, visits of one page included, of the visitors who had a page on screen for at least a second (a background tab or a program that loads a page and leaves is no reader, and would hold a small site's median at 0 s). Filtered to one page, it is the time on that page. Time / session was the time between a visitor's first and last pageview, which left out every visit of one page and the time on the last page, and had no limit: on a site of one page it was mostly the time between two visits. A period from before the upgrade shows a dash, since nothing in it was measured, and its trend starts once both periods were. A copy of the script cached from before measures nothing until the browser fetches it again, within an hour. The API adds `medianEngagedSeconds` and keeps `medianSessionSeconds` for scripts that read it; the Markdown report gives the new figure. It will read lower than Google Analytics' engagement time: a median, and no time counted with nobody there. The script is about 2.3 KB gzipped, up from 2.0 KB. How it works: [engaged time](docs/integrations.md#engaged-time).
- **`--yes` for a script that removes.** `sites:remove`, `user:remove` and `share:revoke` ask before they act, so a script had to pipe the right answer, and `sites:remove` wants the site's name typed, so a piped `y` aborted it. `--yes` skips the question and prints what was done; without it, they ask as before.
- **Group a site before its first visit.** `sites:group` refuses a name it has not seen a visit from, to catch a typo, so a hub setting up many sites had to wait for each one's first pageview. The refusal now says what to do: check the name with `sites:list`, or open the site once in a browser, which also shows that the script is in place. `--new` groups it now, and `sites:list` shows it under its group as "no visits yet" until one comes. A name is stored as a pageview stores it, so an international domain typed as `xn--...` matches.
- **Rename a site into one that already has visits.** `sites:rename` refuses a name that has visits, so a site whose script was changed to its new name before the rename (from `shop` to `shop.example`, say) was left with two sites and no way to join them. `--merge` moves the old name into the new one: visits, events, bots, broken links, notes, releases and share links follow, counts the two share (bots per day, hits on a broken link) are added, and a goal, card, excluded IP or group that both names have stays as the new name has it. The script's name can then change first and the rename follow, and a run some days later picks up visits a cached page still sent under the old name. A visitor seen under both names on the same day counts twice that day, since the site name is part of the visitor hash, and the command says how many days that is. A new name is stored as the tracker stores it, so `xn--...` matches an international domain.
- **A public shared link can be counted by a Puls.** With `TRACK_SHARED_URL` set to another Puls's address (and `TRACK_SHARED_SITE` for the name it files them under), shared pages carry that Puls's tracking script, so whoever publishes a demo sees how many came and from where. The page is always stored as `/` with no query and the referrer a shared page hands on is its domain alone, so the token never leaves the install; the policy lets that one address through and nothing else, and the dashboard behind the login is never counted. Off by default.
- **A page in the pages card filters the dashboard on it.** A click on a page in the Popular, Entry or Exit list, or in their Show all, does what picking it in search did, which few found.

### Changed

- **An option a command does not take stops it, before it does anything.** Every command dropped an unknown option without a word, so `posts:list <site> --from=2026-10-01` listed the last 30 days as if nothing came before, and `sites:clean-paths <site> --query --dry_run` rewrote the paths it was asked only to show. Now it exits with 1 and names the options the command takes, with the closest one when it looks like a typo (`--dry_run`, `--expire`), and a value option without its value (`--keep 3`) says how to write it. A script that passed an option by mistake now stops instead of running; `--yes` may still stand anywhere.
- **A misspelt command exits with 1.** `php puls stats:biuld` showed the help and exited 0, so a script or a nightly job looked like it had run. It now ends with what was wrong and the closest command ("Unknown command sites:lst. Did you mean sites:list?"); `php puls`, `help` and `--help` still exit 0.
- **Each tracked visit costs the server less.** The database now syncs to disk at checkpoints instead of on every write (`synchronous=NORMAL` in WAL mode), and a pageview's write went from about 1 ms to 0.1 ms on a server with one vCPU. On a crash of the server or a power loss the last writes before it can be lost; the database itself stays intact, and a PHP error or a stopped process loses nothing.
- **The day whose hours are open stands out, and the chart eases back when they close.** Its bar had a ring of white and the accent; now the other days step back, its bar is a shade deeper and its value and date are in the accent, so it is found at a glance in either theme. Pointing at another day shows that one in full, where brighter made a stepped-back bar paler, and closing the hours brings the others back over a moment instead of at once (at once with Reduce Motion).
- **What opens eases in.** The drill-down panel, the site and date pickers, the toast, the hours under the chart, a folded section and an event's details now fade in over 0.15 to 0.2 s, as Cmd+K and the settings panel already did, in the ranges Google's Material uses, so they move as people know from other apps. Closing stays at once, nothing plays again when the dashboard refreshes, and Reduce Motion stops it all.
- **A list says where its filter is set, and stays whole under it.** Under a channel filter the Channels list looked the same as without one; the channel filtered on is now marked, a tint in its own colour and its name in weight, and the others step back. A page filter left the pages and the channels out: now the pages stay whole, the page marked, so the reader can switch, and the channels show where that page's visitors came from. The API's `pages`, `entryPages` and `exitPages` stay whole under `path` too, as `channels` did under `channel`; the page's own figures are in `totals`.
- **A shared link has the menu too, with what works there.** Its reader can pick light or dark, export what is on screen, and see what the link shows, that anyone with it sees the figures, and until when it works. What needs a login (goals, chart notes, excluded IPs, Log out) is left out rather than shown disabled.

### Fixed

- **Pages to fix lists the pages that link to a broken link, not the link itself.** Scanners send the address they probe as the referrer, on the site's host, with and without www and on its IP, so those took the first places in "linked from" and a page that really links there was hidden under "and N more". A referrer with the broken link's own path, or on a bare IP, is now left out in the dashboard, the API and the Markdown report, also for the referrers stored before.
- **Pages to fix says since when a link's hits are counted.** Nginx keeps one running count per broken link, from the day it was first seen, while the section sat under a period, so a report for 7 days and one for 30 showed the same hits as if they were that period's. The Markdown report now says "40 hits since 2026-09-01" and that the section lists the links seen in the last 30 days whatever the period; the dashboard says "since Sep 1" beside the hits where there is room, and its header "seen in the last 30 days".
- **The Markdown report works on a site with a broken link that was reached from another page.** `?api&format=md` answered 500 with an empty body when a page under Pages to fix had a referring page, since the report passed the list of those pages where it expected one. Each is now its own code span, the first three and how many more.
- **The live dot holds still with Reduce Motion.** The reset for Reduce Motion cut every animation to 0.01 ms but kept its repeats, so the dot beside "online now" ran a whole pulse on every frame and strobed, and the pull-to-refresh spinner in the installed app did the same. Animations now run once and stop. Picking a page in search also jumps to the top instead of scrolling there, since a smooth scroll from script does not see the reset. Reported by @isaacgerg (#181).
- **The CLI says "all sites" everywhere.** `user:list` and the pickers in `user:edit` and `user:remove` still said "alla" in Swedish for a user with every site; 1.28.0 fixed it in the other places only.
- **A full URL sent as the page is stored as its path.** A pageview sent by hand or from a server with `u` as a whole URL (`https://shop.example/boots`) was stored as `https:/shop.example/boots`, a page of its own. Puls now keeps the path and query and drops the host, since the site is named in `site`. The script sends a path and was not affected; stored rows keep their old path.
- **A previous period's bar stays in sight when pointed at.** In Compare, pointing at the grey bar of the period before made it brighter, which in light mode turned it white, so it seemed to disappear under the pointer. It now shows fuller instead.
- **An event's tooltip shows whole with Compare on.** In an event's details, the tooltip over a day sits above the whole day while comparing, and the chart's box, which clips what rises above it, had room only for the one without Compare, so its first lines were cut. The box now makes room for it while comparing, as the main chart's does.
- **A Forge site with a user of its own keeps its data across deploys.** Puls looked for Forge's release folders under `/home/forge` only, so on a site with website isolation (its own Linux user) the database and `users.json` were made inside the release and lost on the next deploy. Any `releases/<id>` with a `current` link beside it now counts, as the warning for an old release already did. A site that has run this way has its data in the release folder; move `data/` and `users.json` from `current/` to the site root before deploying again.

## [1.31.0] - 2026-11-09

### Added

- **What a daily script needs from the API.** `tokenExpires` says a token's last day, and the Markdown report warns in the last 14 days. `?api&botDays` gives bot visits per day, site and bot, `&bot=` narrows the crawled pages to one bot, and `?api&botAgents` or `php puls bots:unknown` lists the user agents behind visits Puls has no name for. `language=sv` narrows a view to one language.
- **`llms.txt`.** The repository has an `llms.txt` that tells an agent how to read an install, and the source of the dashboard and of a shared link points at it, with nothing to see on the page. The settings menu has a line about the read API and AI assistants, above Log out. Both are left out under white-label, and an install itself does not serve the file.
- **A report for your AI assistant.** `?api&format=md` answers with the dashboard's data as Markdown: a short guide for the assistant, then the numbers day by day, pages, sources, goals, events, bots and pages to fix. Everything a visitor's browser sent sits on one line in a code span, so a path cannot pass itself off as an instruction to an assistant that can change your code. It says how to look closer: one site of several, one page, one event by a key in its data, one day by hour. `share:create` now prints the command for it. The JSON also says `version`, `completeThrough`, the latest day whose figures will not change, and `scope`, what a token for groups reads.
- **A token can read groups.** `php puls share:create Shops`, or `--groups=Shops,Private` for several, makes one token for every site in them, also sites added later, so a script or an AI assistant reads them all with one token. `?api&sites` lists its sites, `&site=` picks one, and its read-only dashboard gets the site picker. `share:edit` changes a token's label, last day or groups while the token stays the same, `share:list` says what each token reads and when it was last used, and `sites:group` says which tokens read the sites it moves.
- **Long periods load in a fraction of a second.** The dashboard reads a summary per site and day instead of every pageview of the period: on a small server (1 vCPU, 1 GB RAM) 90 days went from 6.5 s to about 1 s, and with 2 million pageviews on a laptop a year went from 27 s to 0.5 s. The figures are exact, since the visitor hash changes every day. Today is always read from the pageviews, and a view filtered to one page or one channel still reads every pageview of its period. After upgrading, the first views of a long period sum the days they need, 31 at a time, and read the pageviews meanwhile; `php puls stats:build` sums every day at once. One figure moves: on All sites, for days before 1.30.0 (when the site became part of the visitor hash), a person who visited two of the install's sites the same day is now counted once per site, as everyone since 1.30.0 is.
- **A day in the chart opens its hours.** Click a day and a card under the chart shows it hour by hour, in Pageviews or Visitors as the chart's tab says; click another day to switch, the same day or the card's × to close. The card is closed until a day is clicked, and stays open across visits once opened, as Compare does; today's hours still to come have no bar. The chart's days are one tab stop: the arrow keys, Home and End move between them, Enter opens one. The API gives the same with `?api&hours=YYYY-MM-DD`. Idea and first version by @isaacgerg (#104).
- **A slow load shows that it is under way.** Choosing a long period, a custom range, another site or a filter left the old view on screen until the answer came, with no sign that anything was happening. Now a bar runs along the header and the page dims, both after a moment so a quick answer flashes neither, and after a second a line under the header says what is loading ("Loading the last 90 days…"), also told to screen readers. Opening the dashboard looks the same, with the bar and the line after 300 ms instead of a spinner and "Loading stats...". Pull-to-refresh shows only its own spinner, and the 60 s refresh stays quiet.
- **`puls.page()` counts a pageview the script cannot see.** The script counts a page on load and on `pushState` and `popstate`, so a listing that loads more with `replaceState` (endless scroll) or an app that changes views without the History API never counted pages 2 and on. `puls.page()` counts the current URL, `puls.page('/products?page=2')` a path you name, through the same rules as an automatic pageview (`data-query`, `data-collapse-ids`, `data-collapse-tokens`, the opt-out, the same URL once). The queue stub takes it before the script has loaded; the stub and its CSP hash in `docs/integrations.md` are new, and the old stub still works. `replaceState` is still not counted by itself: sites use it for filters and tabs, which are not new pages.
- **Sites in groups.** A hub with many sites puts them in groups with `php puls sites:group Shops shop-a.example shop-b.example` (as many sites as you like in one command, or interactively by number), and `sites:ungroup` takes them out. The All sites overview then lists the sites under their group, with the group's visitors, views and trend in a header, the groups by views and the sites without one under "Other sites" last. A group folds to its header on a click, keeping its sums, and the choice is remembered per viewer; a group of more than six sites shows its five biggest with "Show 6 more sites (12 views)" for the rest, so a hub of thirty sites stays one screen. The site picker lists them under group headers too (named for screen readers), and its filter and ⌘K match a group's name as well, so "shop" finds every site in Shops; ⌘K names the group after a site. A site is in one group or none, and a group exists as long as a site points to it. `sites:list` shows the groups, a rename keeps the group and a removal drops it. The API lists them with `?api&groups`, and `siteOverview` rows carry `group` and `prev_views`.

### Changed

- **AI assistants are a channel of their own.** Visitors from ChatGPT, Perplexity, Claude, Copilot and Gemini now count under AI. They were under Referral, and ChatGPT's under Campaign, since it adds `utm_source=chatgpt.com` to its links. Visits already stored move too, so the channels change for past days as well, and a paid campaign stays under Paid. Upgrading counts the daily summary anew, a little at a time, or at once with `php puls stats:build`.
- **The CLI warns when it runs from an old release.** On a zero-downtime deploy a shell left in an old release ran old code against the live database, with nothing to say so. It now says where the live release is, on stderr, and still runs. `docs/install.md` has a small shell function that runs `puls` from anywhere in the site.
- **New tokens work for 90 days.** A forgotten token then stops by itself; `--expires=never` keeps one going, and has to be chosen. They start with `puls_`, so secret scanning can recognise them, and `share:create` prints the lines for the reading project's `.env` and a command that keeps the token out of logs. An expired token now gets `401` with the day it expired and how to extend it, where it got a bare `404`. Tokens you already have keep working as they are.
- **Bots no longer slow the dashboard.** A site with many pages gets far more crawler visits than visitors, and every load of the dashboard read them all: on an install with 570,000 bot visits, 11 s over 30 days of all sites. The totals in the Bots header now come from a count per day that is kept as each visit is stored, and the most crawled pages and the latest activity are fetched when the section is open. The header also says all the visits, where it used to add up only the ten biggest bots. `BOT_RETENTION_DAYS` (default 90, as before) sets how long each visit is kept, and the counts stay after that. The read API answers as before; `bots=summary` leaves out the two lists, and `botDetail` asks for only them.
- **Vaka's mark in the footer.** The credit shows the marks of the tools that are released and public, each linked, and Vaka now is.
- **Campaigns name the platform.** The UTM list says Instagram, Facebook, Messenger and Audience Network where Meta's ads send `ig`, `fb`, `msg` and `an`, and Google Ads for `google` with `cpc`, `ppc` or `paid`. Only the label changes: hovering a row shows what was sent, and the API and the exports keep it.
- **Ties in the dashboard's lists come in a fixed order.** Pages, sources, campaigns, countries, browsers, channels and entry and exit pages with the same count are listed by name, and the best day and peak hour take the earliest; before, the order of a tie was up to the database and could change between two loads.
- **The chart names the month.** The dates under the bars said only the day and the weekday ("3 Tue"), so a long period or a custom range, scrolled back, did not say which month a day was in. Each month now starts on a line under the dates, at a small tick between the 31st and the 1st, and the month in view stays at the chart's left edge while it scrolls, until the next month's label reaches it. The bars are 12 px lower to make room, so the chart keeps its height. The dates read "Tue 3"; tooltips, notes and a release's "First seen" read "Tue, Nov 3", with the year when it is not this one; a drill-down chart over more than 31 days labels its dates "Nov 3".
- **The 60 s refresh leaves a finished range alone.** A range that ends before today cannot change, and a long range is the dearest request the dashboard makes: a tab left open on January to September asked the server for all of it again every minute.
- **`php puls nginx:config` prints a mirror block that works on Forge as it is.** It has `resolver 127.0.0.53` (systemd-resolved) instead of Google's, no request body sent to Puls, and timeouts of a few seconds so a slow Puls never holds a visitor's connection. The mirror snippet in `docs/integrations.md` has the same lines; it lacked `resolver` and `proxy_ssl_server_name on`, and failed silently without them: Nginx logs "no resolver defined" and drops the mirror, and without SNI the copy reaches the server's default HTTPS site instead of Puls. The docs now also say how to see that the mirror fires, that server-level `if` rules apply to the mirror too, and that a page can mirror more than once.
- **The docs say why a `fetch()` to Puls can fail on Forge, and how to fix it.** Forge's default `try_files $uri $uri/ ...` answers an `OPTIONS` request with 405 before PHP runs, so a `fetch()` with a JSON content type fails its preflight (`sendBeacon` and the tracking script are not affected). `docs/install.md` says how to change the line.
- **The docs say that a site name in punycode and the same name in Unicode are one site.** `docs/integrations.md` has it under `data-site`.
- **The checklist for a new site starts with `ALLOWED_ORIGINS`.** A domain that is not in it gets `403` on every pageview, so the site never appears, and neither Puls nor the site says why. The checklist in `docs/integrations.md` has a `curl` that tells whether a domain is let in, without storing anything.
- **The docs no longer say that the `<noscript>` pixel counts visitors without JavaScript.** It logs bots only, as it always has, and most crawlers fetch the HTML alone and never request it, which `docs/install.md` now says where it offers the pixel on Apache.
- **The Laravel example in `docs/integrations.md` has the pixel.** Where it should be was an `@if` with only a comment in it.
- **A short dash where a long one was.** For an empty value in the CLI's lists, between a site and its period above the chart, before a campaign in the UTM list, and in the titles of a shared dashboard and the login page.

### Fixed

- **An unknown token says so.** A share link or read token that is not valid got an empty page. It now says what is wrong, also when the address has a second `?` where it needs `&`, which looks right at a glance. The status is still `404`.
- **`share:list` no longer waits in a script.** It ended by asking whether to show a link, so over ssh without a terminal it stayed running for good and its output never reached a pipe. It now asks only at a terminal.
- **Show all works on a shared link and on a custom date range.** On a shared link it said "No data yet", since it asked without the share token, and on a custom range it listed the last days instead of the range. It now asks for what is on screen.
- **What a page posts is no longer listed as a crawled page.** A crawler that renders a page also runs its script, and the Nginx mirror copied what that script posted, so an endpoint the page calls could top the most crawled pages. The mirror's endpoint now counts GET and HEAD only. Visits already logged go with the 90 days bot visits are kept.
- **A browser that sends no language no longer counts as a visitor.** A program that drives a real browser runs the script and shows a browser's user agent, so it was counted as a person: on one site that looked like most of its visitors. A browser people use sends `Accept-Language` with every request, so a pageview without it now goes to Bots as "Automated browser", and an event without it is dropped. On an install with 23,000 visitors in 30 days this affects 0.2% of them, none on a phone and none from a campaign. Visits already stored stay as they are, so a site with such traffic shows a drop from this release on. A request you send to `?collect` or `?event` yourself needs the header too, see [Automated Browsers](docs/integrations.md#automated-browsers).
- **The dashboard's requests no longer wait for each other.** The data request kept the login session locked while it read the period, so every other request from the same browser waited for it: the hours of a day, a drill-down, the next refresh, a second tab. On a long period on a small server that added seconds, a day's hours taking 10 s instead of 35 ms. The session is now released as soon as the login is checked.
- **Meta's ads crawler, AI search indexer and AI fetcher are named instead of counted as "Unknown crawler".** `meta-externalads` (Meta Ads, Social), `meta-webindexer` (Meta AI search, AI) and `meta-externalfetcher` (Meta AI fetcher, AI) fell through to the generic pattern, since their user agents link to Meta's crawler page. The fetcher gets a link a person asked Meta AI about, so it may skip robots.txt, as ChatGPT-User does. Visits already stored under the unknown name are renamed when Puls upgrades. Reported by @isaacgerg (#124).
- **The date range button opens its picker from its icon too.** A click on the icon itself opened it and closed it again at once, so only the edge around it worked. It broke in 1.30.0, when the inline handlers became one listener per event type, since the picker's stopPropagation no longer kept the click from reaching the listener that closes it.
- **A custom date range is told to screen readers.** A period or a site change says "Showing …, last 7 days: … pageviews", a range said nothing. It does now, with its dates as words ("Oct 14 to Oct 24") rather than read out digit by digit.
- **Only the latest load is drawn.** A slow answer for a period chosen earlier could replace the view chosen after it: click 90 days, then 7 days before the 90 have loaded, and the 90 days arrived last and were drawn under the 7-day button.
- **Pages per visitor of a channel rounds the same in every view.** It could say 1.9 where 2 was right. Read from the pageviews (with a filter, or before the days were summed), it was rounded in the database, which holds 1.95 as 1.9499...; read from the summary, in PHP. Both round in PHP now.
- **A shared link on a white-labelled install names the install in the browser tab.** It said "Puls", where the rest of the page used the install's name.
- **A dash where nothing was measured.** Time / session said `< 10s` when every visit was one page, and under a page filter, which measures neither session length nor bounce, where Bounce rate also said `0%`. Both show a dash now, with no trend against the period before. The Markdown report leaves both lines out; it already did for the time, and said "Bounce rate: 0%" under `&path=`.
- **`php puls sites:list` keeps a long site name apart from its dates.** A name of 22 characters or more ran into its first date ("a-long-shop-name.example2026-11-02"). The site column is now as wide as the longest name needs, under a group too, so every column stays under its header.

## [1.30.0] - 2026-11-02

### Added

- **30 more bots have a name instead of "Unknown bot", "Unknown crawler" or "Unknown client".** From a pass over three months of two installs' unknown visits: Amazonbot, Exa, ElevenLabs, Reflection AI, Azure AI Search, Google Vertex AI, DuckAssist, Linkup and img2dataset (AI); AdsBot-Google, PetalBot, Sogou, SeznamBot, Yisou and Seekport (search engines); KakaoTalk and Snapchat (link previews); Semrush Site Audit, SE Ranking, DataForSEO, Babbar, Serpstat, Awario and DomainStats (SEO); Cookiebot and Stripe (monitors); and Webready's own Snoka and Vaka. Visits already stored under an unknown name are renamed on the first request after the upgrade, so the Bots tab shows the new names for the whole retention period, not only from today

### Changed

- **The dashboard is three files: `dashboard.html`, `dashboard.css` and `dashboard.js`.** Nothing changes on screen. External files are what a strict Content Security Policy allows, so this is the first step towards one; between releases the browser also keeps the stylesheet and script cached, since their URLs carry the version. If you upgrade by copying files by hand rather than from the release zip, copy all of `public/`
- **The dashboard opens faster on a large install, All sites most of all.** On a benchmark database of 2 million pageviews over a year, All sites for 30 days went from about 10 s to 3.3 s and one site from 3.1 s to 2.6 s. One covering index on pageviews replaces two (a migration on the first request after the upgrade, about 2 s on 2 million rows), the planner gets sampled statistics once a day, the session median is computed in SQL instead of fetching every visit's length into PHP, and the rows are read once where two queries read them before (a table and its count beyond the limit, entry and exit pages, the summary's top page and source). `scripts/seed-benchmark.php` and `scripts/benchmark.php` are in the repository to measure such changes on seeded data
- **The site is part of the visitor hash, so a visit cannot be joined across sites.** One person on two sites of the same install got the same daily hash on both; now each site gets its own. No migration: the hash already changes every day with the salt. On All sites a visitor on two sites counts as two from today
- **Goals and saved cards stay on their site; All sites no longer shows them.** Across several sites a goal's rate was counted against every site's visitors, so it came out lower than on the site itself, and the cards of every site piled up on the overview. An install that tracks a single site still shows them on All sites, since that view is the site
- **Settings opens as an overview, with Chart notes, Excluded IPs and Goals folded to a line each.** The line says what is set ("1 goal", "2 excluded · your IP is counted"), and a click opens one. They fold again each time Settings opens, so it stays short; "Edit or remove notes in Settings" under a new chart note opens it on Chart notes. Appearance and Export stay as they are
- **The site picker is a button with the sites in a list under it, instead of the browser's own dropdown.** In the ⌘K palette's look. It opens on the site on screen, marked Current; the arrow keys, Home and End and Enter pick one, typing the start of a name moves to it (the same letter again to the next), and Escape or a click outside closes it. A screen reader hears it as the site picker, not only a domain. With 8 sites or more it has a filter field, where names that start with what you type come first. On a phone the list spans the screen, and the filter does not take focus, so the keyboard does not cover the list

### Fixed

- **A single-page app no longer counts a pageview twice for the same URL.** The tracker sent one on every `pushState` and `popstate`, also when only the hash or the history state changed; it now remembers the last URL sent and skips an unchanged one
- **The Nginx mirror snippet in `docs/integrations.md` has the `$is_bot` map and the `if` line it lacked.** Without them `mirror` copies every request, so a site set up from the docs sent every visitor's page and asset requests to Puls, where they were listed as "Unknown client". `php puls nginx:config` already printed them; the docs did not
- **The CSP advice in `docs/integrations.md` covers the `<noscript>` pixel and the `puls.track` stub, not only the tracking script.** It names `img-src` for the pixel, and the hash that lets the stub run without `'unsafe-inline'` (or a file of your own for it)
- **The `<noscript>` pixel has no inline style any more, which a strict `style-src` blocked.** In the docs, the dashboard's tracking snippet and `php puls nginx:config`. The GIF is transparent, so it never showed

### Security

- **A strict Content Security Policy on every page Puls serves: `script-src 'self'; style-src 'self'`.** Until now the dashboard allowed inline script and style, so one missed escaping of a page path or event name could run script in your browser (as in v1.26.1); now it can only show as text. The dashboard has no inline handlers, styles or scripts any more, and the smoke test fails on any violation, so none can come back. The login page's styles and script are files too (`login.css`, `login.js`), and the theme script is `theme.js`. If you upgrade by copying files by hand rather than from the release zip, copy all of `public/`

## [1.29.0] - 2026-10-28

### Added

- `TIMEZONE` in `.env` sets the time zone for stored times, days and hours, such as `TIMEZONE=Europe/Stockholm`. Without it Puls uses PHP's, which is UTC on most servers and in Docker, and puts Peak hour and midnight one or two hours off for a site in Sweden. The dashboard footer names the zone when it differs from the reader's own ("Stockholm time"). Changing it on a running install applies to new visits only (`docs/configuration.md`).
- `TIME_FORMAT=12h` shows clock times as 2 PM instead of 14:00 (24h is the default).
- The API gives the server's `now` and `timezone`, and `summary.peakHourStart` as a number.
- ⌘K lists your sites as soon as it opens, with the one on screen marked, and typing filters them (names that start with what you type first) while pages are searched below. The first result is highlighted as you type, so Enter opens it. A query that starts with `/` searches pages only, as the hint under the results says. With one site the palette searches pages as before. Screen readers now hear the results as a list, grouped into sites and pages, and which row is highlighted.

### Changed

- Bots & crawlers and Pages to fix are folded to their headers, which say what is inside ("1,128 visits from 8 bots", "2 not found, 3 redirects in the last 30 days"), so the dashboard ends calmly and a folded section still tells when it is worth opening. A click opens one, and each viewer's choice is remembered (`puls-bots-open` and `puls-broken-open` in local storage). Show tools became a Tools header like them, which the keyboard now reaches too.
- The chart remembers whether it shows Pageviews or Visitors, as it already remembers Compare, so the dashboard opens on the tab you picked last (`puls-chart` in local storage). Contributed by @isaacgerg (#103).

### Fixed

- The dashboard could jump to the login page about once an hour. The hourly new session id deleted the old session at once, so a request already on its way with the old id got a 401. The old id now leads to the new one for a minute, as the PHP manual advises for requests in flight, and counts for nothing after that.
- Session files were never deleted on Debian and Ubuntu (Forge), where PHP's own clean-up is off and its cron job only knows PHP's default directory, not Puls's `data/sessions`. Puls now deletes session files unused for `SESSION_LIFETIME`, once a day.
- The tooltip on a chart's first day was cut off at the chart's left edge, and on narrow charts the last day's at the right. It now stays centred where it fits and shifts inward only as far as needed, with its arrow still on the day.
- Times in the dashboard ("5 min ago", bot activity, event details, pages to fix) assumed the server ran on UTC. On a server in another zone they were off by its offset; they now count from the server's own clock.
- Pages to fix covered the last 30 days by SQLite's clock, which is always UTC, instead of the server's.
- A share link with an expiry date stayed valid one or two hours too long on a server not on UTC: the check used SQLite's clock, which is always UTC. `share:create` also stamped new links in UTC. A test now fails if code reads SQLite's clock.
- A release marker named the version that sorts last as text, so on a day with 2.9.0 and 2.10.0 it showed 2.9.0. It now names the newest by version number.
- Every version or note behind a chart marker ("2.21.1 +5") shows in a tooltip on hover or a tap, newest first. It was the browser's own title, slow to appear and missing on phones.
- The line from a marker label down to its bar was drawn in two parts that could land a pixel apart; it is now one line. On the first and last day a label stays centred where it fits and shifts inward only as far as needed, so it is no longer clipped at the chart's edge.
- The install steps in the README and `docs/install.md` ran `cd puls-*` after unzipping, which also matched the zip itself: zsh and bash 5 stopped there, and only the old bash on macOS carried on. They now run `cd puls-*/`, which matches only the folder.

## [1.28.0] - 2026-10-26

### Added

- A footer shared with Puls's sibling tools, on the dashboard and on shared dashboards: Puls's version and when the view was updated on the left, and "Made by Webready in Sweden" on the right, with the marks of Webready's released open source tools (today Puls), each linked; a tool joins once it is public. `FOOTER_CREDIT=false` turns the credit off. Under white-label the footer keeps "Powered by Puls" instead. The version comes from a new `PULS_VERSION` constant.

### Changed

- `user:add` and `user:edit` suggest a password: press Enter for a generated one (four groups of five characters without look-alikes such as l and 1), shown once. A password you type needs at least 10 characters (was 8) and, on a terminal, the same again. `user:add` without a name asks for one instead of stopping, and ends with where to sign in. The CLI said "alla sajter" in Swedish for a user with access to all sites; it says "all sites" now.
- The colours follow the Webready open source design kit, shared with Puls's sibling tools. Links, buttons and active tabs use a deeper red (`#BE123C`) that is readable as text: the coral reached a contrast of only 3.1:1 against white. The coral stays for the logo, the bars and the charts, and the logo is a flat tile without a gradient. Secondary text and the green and red for up and down are a little darker for contrast, and filled buttons have dark text in dark mode.
- White-label: `APP_ACCENT` colours the logo, the bars and the charts, and links and buttons only where it is readable as text, checked for light and dark mode separately.
- The dashboard and the login page use Figtree, the typeface shared by Puls's sibling tools. It is served by Puls itself (`public/fonts/`, 20 KB), so no request leaves your server, and the CSP allows fonts from it (`font-src 'self'`). The name next to the logo and the big numbers are set a little larger and bolder.

### Fixed

- The release zip left out the app icons in `public/` (`icon-180.png`, `icon-192.png`, `icon-512.png`), so an install from the zip had no icon on the home screen. The zip now holds all of `public/`.
- White-label: the bars in the page, event and browser lists, the channel fallback and the chart's gradient stayed coral whatever `APP_ACCENT` said. They follow it now. The login page in dark mode also ignored `APP_ACCENT`.

## [1.27.0] - 2026-10-26

### Added

- Excluded IPs in Settings. The dashboard lists a site's excluded addresses and ranges, with those for all sites, and shows your own address as Puls sees it, with a button to exclude it. Add an address or range with an optional label, or remove one. Only a user with access to every site can change the all-sites rows. Endpoints: `GET /?excluded&site=x`, `POST /?exclude_add`, `POST /?exclude_remove`. Rows are stored as `exclude:add` stores them, so the CLI and the dashboard share one list. Contributed by @isaacgerg (#81).
- The read API takes the share token as a header too: `Authorization: Bearer TOKEN` instead of `&share=TOKEN`, which keeps it out of URLs, server logs and shell history. `&share=` keeps working. On Apache, the `.htaccess` in the install guide now passes the header on to PHP.
- Documentation: `docs/api.md` shows how to let an AI coding assistant read a site's numbers with a share token from the site's own project, and that paths, referrers and event names are visitor input it should treat as data.

### Changed

- The copyright holder in LICENSE is now Webready Sweden AB and contributors. The license is still MIT, so nothing changes for anyone using Puls.

### Fixed

- The 24h button is now called Today: it has always shown today since midnight, not the last 24 hours (7 and 30 days are calendar days too). The chart and the screen reader status say "today" instead of "last 1 days". Reported by @isaacgerg (#80).

### Security

- CSV exports defuse spreadsheet formulas. A value sent by visitors (event data and its keys, paths, referrers, campaign values) that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading apostrophe, so Excel or Google Sheets shows it as text instead of running it, e.g. as a disguised link. Numbers, negative ones included, are left alone. Applies to the dashboard's CSV export and to the event CSV from the read API.

## [1.26.1] - 2026-10-25

### Changed

- The summary row (best day, peak hour, top page, top source) comes before the goals, so the Goals heading no longer seems to cover it.

### Security

- A site name could run script in the dashboard. Anyone can post pageviews with any site name (`ALLOWED_ORIGINS` checks the `Origin` header, which only browsers are held to), and the chart showed the chosen site's name without escaping it. A name like `<img src=x onerror=...>` ran in the session of a logged-in user who picked that site in the site menu. The chart now escapes the name, and new site names are stored without angle brackets, quotes, backticks, backslashes and control characters. Names already stored are shown as text. A site that sends one of these characters in `data-site` is stored under the name without it from now on.
- The login lockout counted failed attempts in the session, so a client that dropped its session cookie could keep guessing passwords. Failed logins are now counted per IP address in the audit log: `MAX_LOGIN_ATTEMPTS` failures within `LOCKOUT_MINUTES` lock that address out, and a successful login from it starts the count over. Behind a reverse proxy, set `TRUSTED_PROXIES`: otherwise every client has the proxy's address, and one person's failed logins lock out everyone.

## [1.26.0] - 2026-10-21

### Added

- Saved cards can be put in any order. Drag a card by its grip, with the mouse or a finger, or focus the grip and use the arrow keys. The order is saved per site, so everyone with access and shared links see the same order, and a new card goes last. In the all-sites view, cards are grouped by site. Migration v23 adds the `position` column; existing cards keep their order.
- A goal can have a target, such as 10 per week, 3 per day or 100 per month. The goal shows a bar toward the target, scaled to the period on screen: 10 per week is 43 over 30 days. Set it with Set target on the goal. Migration v24 adds the `target` and `target_period` columns.

### Changed

- The dashboard shows the chart right after the numbers, then goals, the summary, pages and sources. Saved cards come after pages and sources, so many cards no longer push the chart down the page.
- The 60-second refresh replaces only the parts of the dashboard whose content changed. Everything else stays as it is: an open drill-down, the chosen tab, the chart's scroll position and whatever is under the pointer. Before, it redrew the whole page, so content jumped and a click could land on another card. The refresh also waits while the tab is hidden or you used the page in the last 10 seconds, and a refresh that fails keeps the current view instead of showing an error.
- Removing a saved card or a goal shows an Undo button for six seconds before the removal is saved. Leaving the page in that time saves it right away.
- Saved cards show the number of events in the period, the change against the previous period and a daily sparkline under the title. They list the top five values, and Show all expands the card in place (up to 50 values; Details has the rest). Cards side by side are the same height. The API returns `count`, `previousCount` and `series` for each saved card, and up to 50 `rows` instead of 10.
- Goals are tiles like the numbers at the top: the visitors who converted, their share of all visitors, the change against the previous period and a daily sparkline. A goal without hits in the period is dimmed. The API returns `previousConversions`, `series`, `target` and `targetPeriod` for each goal.

### Removed

- `APP_KEY` and `php puls key:generate`. Since 1.25.0 the visitor hash uses a daily random salt, so the key was not used for anything. `.env` is now optional: copy `.env.example` when you want to change a setting. A leftover `APP_KEY` in `.env` is ignored, so existing installs need no change.

### Fixed

- Requests that arrived while an upgrade migrated the database failed with "database is locked": `?health` answered 503 and pageviews were dropped. They now wait for the migration and are handled normally. Seen as failed Forge health checks right after a deploy.
- Pull-to-refresh in the installed app (PWA) reloaded the last N days even when a custom date range was chosen, and left out the share token on a shared dashboard. It now reloads the same view as the dashboard.
- A user with access to two or more sites, but not all, could not load the all-sites view: the site overview query failed. Users with access to every site, or to one site, were not affected.

### Security

- In the all-sites view, a user with access to two or more sites, but not all, saw the names and paths of goals on sites they have no access to (with zero conversions). Goals are now limited to the user's sites.

## [1.25.0] - 2026-10-16

### Changed

- The visitor id is salted with a random value that exists for one day and is deleted at the first request of the next day, instead of with `APP_KEY`. Before, whoever had `APP_KEY` and a visitor's IP and user agent could compute that visitor's hash for any past date; now no one can, so stored pageviews and events cannot be tied back to a visitor. Unique visitors, sessions, bounce rate and funnels are counted as before. The upgrade replaces every stored hash with a random value, one per old hash, so history keeps its numbers. Visitors on the day of the upgrade are counted twice, once before and once after. `APP_KEY` is still required.

## [1.24.0] - 2026-10-15

### Added

- Exclude your own visits. `php puls exclude:add <site> <ip>` stops storing pageviews and events from an address or CIDR range (IPv4 or IPv6) on one site, or on all sites with `*`. `exclude:list` and `exclude:remove` manage the list. Opening a tracked page with `#puls-ignore` stops counting that browser on that site, and `#puls-track` turns it back on (stored in `localStorage`, no cookie). Bot visits and broken links are logged as before.
- `data-collapse-tokens` on the tracking script sends token path segments as `:token` (`/movement/ckx3abc9def0ghi1jkl2mno3p` becomes `/movement/:token`), for pageviews and event page paths. A token is a whole segment of 16 or more letters and digits containing both, or a UUID, the same rule as `sites:clean-paths --tokens`. Single-page apps with cuids or UUIDs in their URLs get one Top pages row per page type, which `data-path` could not give them since it is fixed per page.

### Changed

- The `+ Note` form says where to edit or remove notes, with a link that opens Settings.
- The tracking script is cached for one hour instead of 24, with an ETag. Script changes and new attributes reach every visitor within an hour, and the hourly check is answered with an empty 304 when nothing changed.

### Fixed

- Puls behind a reverse proxy, load balancer or Cloudflare saw every visitor as the proxy, so unique visitors, sessions and bounce rate were counted by browser only. Set `TRUSTED_PROXIES` (IPs or CIDR ranges) and Puls reads the visitor's address from `X-Forwarded-For` or `X-Real-IP` on requests from those proxies. The docs said these headers were read automatically; they were not for tracking. Puls behind Nginx and PHP-FPM on the same server, as on Laravel Forge, was not affected.
- The login audit log trusted `X-Forwarded-For` from anyone, so a client could record any address. It now uses the same rule.
- A wrong password now shows the login form with "Invalid username or password." Before, it showed an empty dashboard with no message and counted each attempt twice, so the lockout started after half of `MAX_LOGIN_ATTEMPTS`.
- Opening `/?login` while logged in goes straight to the dashboard instead of showing the login form.

## [1.23.0] - 2026-10-13

### Added

- `data-query` on the tracking script controls which query strings are sent with pageviews. `data-query="none"` drops them, `data-query="page,tab"` keeps only the listed parameters. The filtering happens in the browser, so the dropped values never reach Puls. Without the attribute nothing changes. Use it on sites where URLs can carry personal data, such as search terms or registration numbers.
- `data-collapse-ids` on the tracking script sends purely numeric path segments as `:id` (`/lead/1234` becomes `/lead/:id`), for pageviews and event page paths. Apps with record ids in their URLs get one row per page type in Top pages instead of one per record. Without the attribute nothing changes.
- `data-path` on the tracking script sets the path Puls receives instead of the page URL, for pageviews and event page paths. Use it on pages whose URL carries a personal link, e.g. `data-path="/:token"`, so the link never reaches Puls.
- `php puls sites:clean-paths [<site>] [--query|--keep=a,b] [--ids] [--tokens] [--dry-run]` applies the same cleaning to data already stored for one site: `--query` strips query strings (`--keep` keeps the listed parameters), `--ids` collapses numeric segments, `--tokens` replaces token segments (16+ letters and digits containing both, or a UUID) with `:token`. Rewrites pageview paths and event page paths in one transaction. `--dry-run` shows the row counts without writing. Without a site it asks for one, asks what to clean and confirms before writing.
- Meta ad clicks no longer split a page into many Top pages rows. Meta tags its ads automatically (`utm_source` fb, ig, msg or an) and appended `brid`, a value unique to each click. Puls now strips `brid` from the path for Meta traffic only, since on other traffic it can be a real query parameter. Migration v20 cleans stored pageviews the same way. Meta's `media_type` (video/image) is kept: it is the only record of which ad format a visitor came from.
- Documentation: `docs/api.md` describes the read API (parameters, response fields, share tokens, CSV), and `docs/integrations.md` gains a reference of all script attributes, a checklist for new sites and a section on keeping personal data out of URLs.

### Fixed

- Charts for long periods (30 or 90 days on a normal screen) are wider than the card and scroll. They opened on the oldest days, so the latest days and their markers were out of view. They now open on the latest days; scroll left for older ones. The 60-second refresh keeps the position of a chart you scrolled back in.
- Hovering a chart bar showed its tooltip behind the bar value and the release or note labels. The tooltip is now on top.
- The line of a release marker or note showed as a short stub between the bar and the date. It now ends behind the bar.

## [1.22.0] — 2026-10-12

### Added

- Bounce rate per entry page. `entryPages` in the API gains `bounces` and `bounceRate`, the dashboard shows the rate next to each entry page, and the CSV export has both columns. Same definition as the site bounce rate (visitors with a single pageview), so the bounces across entry pages add up to the site figure.
- Chart notes. Mark a date, or a date range with an optional end date, with a short text such as "Film on Facebook", so spikes without a referrer stay explainable later. **+ Note** on the pageview chart adds one; Settings changes the text or removes it. A single day shows as a line, a range as a tinted band, in a different colour from release markers and stacked above them on the same day. Notes are per site, appear on event trends and on shared dashboards (read-only), and are in the API as `annotations`. Migration v19 adds the `annotations` table, and `sites:rename`/`sites:remove` include it.

### Changed

- The API returns up to 50 custom events by default instead of 10, so a client usually gets every event name in one call. `expand=events` still returns all of them. The dashboard card still shows the top 10.

## [1.21.1] — 2026-10-12

### Security

- Stored XSS in the dashboard. Event names, paths and other values sent to the public tracking endpoints were escaped for text but not for quotes, so a crafted name could add attributes, such as an event handler, to the logged-in dashboard. Escaping now covers quotes, and values passed to inline click handlers are encoded as JavaScript strings. Self-hosters should update.

## [1.21.0] — 2026-10-09

### Added

- Accessibility (completes Epic 12). Card tabs follow the ARIA tabs pattern with arrow keys, Home and End. Show all, search and Settings are modal dialogs: focus moves in, Tab stays inside, Escape closes and focus returns to where it was. Every clickable element is reachable and operable from the keyboard. A screen reader status line announces period and site changes and opened drill-downs, but not the 60-second refresh. No visual change.

### Fixed

- Release markers on charts covered the bar's value when the bar was among the tallest, and the marker line ran through the date label. The label now sits above the value with a short stem down to the line, the value gets a background over the line, and the line stops above the date.

### Changed

- README screenshots regenerated. `scripts/screenshots.sh` runs the migrations on the seeded demo database and adds app versions and a saved card, so release markers and breakdown cards show.

- Feature tests run against a fresh database and users file in a temp directory per run, instead of the database configured in `.env`. Tests no longer leave rows in a local database or depend on rows from earlier runs, and test temp files are removed afterwards.

## [1.20.0] — 2026-10-09

### Added

- Goals and funnels for events that have not happened yet. The goal search offers the typed text as a new event goal (or page goal for `/paths`), and such goals show No hits yet. The funnel's Then field is free text with seen events as suggestions.
- Details button on breakdown cards opens the event drill-down inside the card, grouped on the card's key. It reopens in place after a refresh or period change.
- The smoke test covers these, keyboard activation of rows and a logged-in pass.

### Fixed

- Event, outbound and channel rows can be reached and opened from the keyboard (role=button, tabindex, Enter and Space, focus ring). The settings close button is labelled Close settings.

## [1.19.1] — 2026-10-09

### Fixed

- On a brand-new install the first request could fail: the fresh schema lacked the `app_versions` and `breakdowns` tables (added in 1.17.0 and 1.18.0 as migrations only), and migrations did not run until the second request. Migrations now always run after the schema is created, so a new database starts on the current version with every table.

### Changed

- Funnel query joins a per-visitor aggregate of the second event instead of running a correlated lookup per visitor. Same results (verified row for row on a 500,000-event database), but a 30-day funnel there went from 25 s to no measurable cost on top of the drill-down.

### Added

- Dashboard smoke test (`node scripts/smoke.mjs`): seeds a demo database with the old schema, serves it, drives headless Chrome over the DevTools protocol through load, release markers, breakdown cards, event drill-down, group by version, funnel, compare and the 90-day view, and fails on any JavaScript error or missing element. Runs in CI as its own job. No npm dependencies.

## [1.19.0] — 2026-10-09

### Security

- Users restricted to specific sites could add and remove goals on any site through `?goal_add` and `?goal_remove`. Both now return 403 for a site outside the user's access, using the same check as the breakdown endpoints.

### Changed

- Custom events are kept for 400 days instead of 90, so a season can be compared with the same season a year later. Set `EVENTS_RETENTION_DAYS` in `.env` to change it, or `0` to keep events forever. Existing installs keep more history from the next daily cleanup on; nothing already deleted comes back.

## [1.18.0] — 2026-10-09

### Added

- Saved breakdowns: "Save as card" in an event drill-down keeps that grouping on the dashboard as its own card with the top ten values, NEW badges and the count of new values. Click the title to rename it. Cards show on shared dashboards read-only. API: `breakdowns` in the dashboard response, `?breakdown_add` and `?breakdown_remove` (authenticated, checked against the user's site access).

### Changed

- Migration v18 adds a `breakdowns` table. `sites:rename` and `sites:remove` include it.
- The 60-second refresh skips a cycle while a card title is being edited.

## [1.17.0] — 2026-10-09

### Added

- `data-version` on the tracking script sends an app version with every pageview and event. The day a version is first seen is marked on the pageview chart and on event trends, and the event drill-down can group by version. API: `versions` (version, first_seen) in the dashboard and drill-down responses, and `@version` as a group key.

### Changed

- Migration v17 adds `app_version` to `pageviews` and `events` and a small `app_versions` table with the first-seen date per site and version.
- The funnel picker lists events by use, most used first, instead of alphabetically. A site with more than 200 event names no longer drops recent ones from the list.
- `sites:rename` and `sites:remove` include `app_versions` and skip tables a not-yet-migrated database does not have.

## [1.16.0] — 2026-10-09

### Added

- Two-step funnel in the event drill-down: pick a second event under "Then" to see how many visitors who did the first went on to the second the same day, with the rate, change vs previous period and a per-day bar. API: `?api&event=a&then=b` returns `funnel`, and the drill-down lists `eventNames` for the picker.

## [1.15.0] — 2026-10-09

### Added

- Goals can target an event name as well as a page path. The goal picker in the menu lists events under their own heading, and the Goals card marks event goals. Conversions count distinct visitors who triggered the event. Migration v16 adds a `type` column to `goals`.
- Event drill-down flags values that did not occur in the previous period with a `new` badge and shows how many are new. API: each `eventGroup` row carries `new`, plus `eventGroupNew`.
- CSV download in the event drill-down: every row in the period with `created_at`, `page_path` and one column per data key. API: `?api&event=<name>&format=csv`, also through share tokens.

### Changed

- The `form_submit` auto-event listens in the bubble phase and is skipped when the page called `preventDefault()`, so JavaScript-handled forms and search boxes are not counted as submissions. It now records a `form` field from `data-puls-event`, `name` or `id` on the form.
- Event drill-down requests (`?api&event=<name>`) no longer run every dashboard query. The response carries only what the panel needs: totals, daily visitors for the rate, and the event fields.
- Event drill-down chart for periods over 31 days drops per-bar values and shows about six date labels, so 90 days fit without horizontal scrolling. Hover still shows the detail per day.

### Fixed

- The 60-second dashboard refresh reset every card to its first tab and closed any open event drill-down. Tab selection and the open drill-down (including its group-by choice) now survive a refresh and a period change.

## [1.14.0] — 2026-10-09

### Added

- Event drill-down shows a day-by-day trend for the event, as count or per 100 visitors, with the previous period overlaid when Compare is on. Totals, unique visitors, rate and change versus the previous period sit above the chart.
- Group by any data key in the event drill-down. Keys are discovered from the event's recent rows and offered as chips; the most common key is selected on open. Each value is listed with count and unique visitors. The raw recent rows remain available under Recent.
- API: `?api&event=<name>` now returns `eventSeries`, `previousEventSeries`, `eventTotals`, `previousEventTotals`, `eventKeys`, `eventGroup` and `eventGroupKey`. `&group=<key>` picks the key, `&group=` disables grouping. Available through share tokens.

## [1.13.0] — 2026-10-09

### Added

- `data-debug` on the tracking script logs every pageview and event to the browser console as it is sent. Beacons are fire-and-forget, so this is the first way to see from the browser what Puls received.
- Queue stub for `puls.track` calls made before the script has loaded. Pages add `window.puls = window.puls || { q: [], track: function () { this.q.push(arguments) } }` and the script drains the queue on init. Documented in `docs/integrations.md`.
- Event naming and data conventions, TypeScript declaration and payload limits in `docs/integrations.md`.

### Fixed

- Event deduplication ignored `event_data`, so two events with the same name but different data from one visitor within 10 seconds kept only the first. A search box sending `search_miss` for two different queries lost the second. The dedup key now includes the data.
- Unique visitors per event were queried but never shown in the Events list.

## [1.12.0] — 2026-08-21

### Fixed

- Docker image built on PHP 8.2, below the 8.3 floor declared in `composer.json` and below every version covered by CI. It now ships PHP 8.4.
- `composer install` failed on PHP 8.3 even though 8.3 is the supported floor: `composer.lock` had been resolved on a newer PHP and pulled Symfony packages requiring 8.4+. Composer now resolves the lock against the floor via `config.platform.php`.

### Changed

- Site list query (`?api&sites`, hit on every dashboard load) no longer scans the whole `pageviews` table. A recursive loose index scan replaces `SELECT DISTINCT`, so cost follows the number of sites rather than the number of rows: 92 ms to 0.01 ms on a 2,000,000-row table. Behaviour is unchanged.
- Dependabot now watches GitHub Actions and the Composer dev dependencies.

## [1.11.0] — 2026-05-22

### Added

- Live visitors per site on the all-sites overview — a small green pulsing badge next to each site name, counting distinct visitors in the last 5 minutes. Only shown when > 0; refreshes with the existing 60 s dashboard reload (no extra polling).

### Fixed

- Compare overlay: "previous period" no longer renders 0 for the rightmost bar. The current period spanned `days + 1` calendar dates while previous spanned `days`, so index-aligned chart bars always mismatched on the last entry (most visible at 24h, where 1 of 2 bars was blank). Both periods now span exactly `days` dates.
- CMD+K search dialog: removed the rectangular keyboard-focus outline that the global `:focus-visible` rule drew inside the rounded dialog chrome.

## [1.10.2] — 2026-05-13

### Fixed

- Tracking script: defer initial beacon send via `requestIdleCallback` (with `setTimeout` fallback) so reading `innerWidth` no longer triggers a forced reflow on the critical path. PageSpeed previously attributed ~116 ms of layout time to this read.

## [1.10.1] — 2026-04-16

### Fixed

- PWA icons (`icon-180.png`, `icon-192.png`, `icon-512.png`) regenerated in coral — previously still rendered in the old indigo default
- Favicon in `dashboard.html` had a hardcoded indigo fill — now coral (login page favicon already picked up the change via `APP_ACCENT`)

## [1.10.0] — 2026-04-16

### Changed

- Default accent palette switched from generic indigo (`#6366f1`) to Webready's brand colors: `#f16272` coral as primary, `#19acca` teal as secondary
- Dashboard chart bars, donut segments, and UTM wizard now use the coral/teal palette
- Snippet and UTM wizard boxes switched from deep indigo gradient to neutral near-black (`#1a1a1a` -> `#0a0a0a`) so coral accents pop without a competing tinted background
- Login page dark mode fallback updated to match new palette
- Semantic colors preserved: channel colors (Paid/Organic/Social/etc.) and bot category tags remain distinct since they carry information
- `APP_ACCENT` env var still overrides everything - white-label customers see no change

## [1.9.0] — 2026-04-16

### Changed

- Accessibility sweep continuing Epic 12 after the quick wins in 1.8.x
- Login form: `autocomplete="username"` / `"current-password"` attributes so password managers work, error banner gets `role="alert"` and is linked to inputs via `aria-describedby`
- Visible keyboard focus indicators: global `:focus-visible` rule shows an accent outline on any interactive element when reached via keyboard (mouse clicks unchanged)
- Date picker and goal search inputs gain an accent glow on focus to match other form fields
- Unlabeled inputs get `aria-label`: date range inputs, goal search, command palette
- Muted text darkened in light mode (`#64748b` → `#475569`) to meet WCAG AA contrast (4.25:1 → 7.49:1). Dark mode unchanged.

## [1.8.0] — 2026-04-06

### Added

- Docker support — Alpine + PHP built-in server image with auto-setup entrypoint (generates APP_KEY, creates admin from ADMIN_PASSWORD env var)
- White-label branding — APP_NAME, APP_TAGLINE, APP_ACCENT env vars customize login, dashboard, manifest, and favicon
- One-click deploy — Render (with deploy button), Railway, and Fly.io configs with persistent disk support
- docker-compose.yml for single-command local setup

### Changed

- Footer shows "Powered by Puls" when custom APP_NAME is set
- Logo icon box-shadow uses CSS color-mix for dynamic accent color support

## [1.7.0] — 2026-04-06

### Added

- Comparison mode — overlay previous period in chart with combined tooltip and % delta
- Automated screenshot pipeline — `bash scripts/screenshots.sh` generates all README screenshots from seeded demo data
- Dashboard supports URL hash params for state control (`#theme=dark&compare=1&tabs=...`)

### Changed

- README screenshots refreshed with 5 views: dashboard, compare, events+countries, bots, light mode
- README restructured with feature list, Why Puls, and Privacy sections

### Fixed

- Migration tracking now uses per-database `PRAGMA user_version` instead of shared file flag

## [1.6.0] — 2026-04-04

### Added

- Goals/conversions — set target pages and track conversion rate per goal
- Goal picker in hamburger menu — searchable page list for adding/removing goals
- Target icon on page rows with improved visibility (always slightly visible, not just on hover)
- Country/region stats — detect visitor country from Accept-Language header, new Countries tab with flag emojis
- Backfill migration (v15) populates country for existing data from unambiguous language codes
- Expanded language name mapping — Romanian, Albanian, Lithuanian, Ukrainian, Hindi, Croatian, Persian, Bulgarian, etc.

### Fixed

- Invalid UTF-8 bytes from scanner bots in broken_links caused empty API responses
- API now uses `JSON_INVALID_UTF8_SUBSTITUTE` to safely handle malformed data
- Sanitize invalid UTF-8 before storing in broken_links
- Added `/etc/passwd` to scanner noise path filter

## [1.5.0] — 2026-03-31

### Added

- Summary insight cards — Best day, Peak hour, Top page, Top source shown below stat cards
- Outbound link drill-down — click an outbound URL to see which pages the clicks came from
- Event drill-down for outbound uses `&event_url=` API parameter for URL-specific filtering

### Fixed

- Auto-events use capture phase to work with `stopPropagation` (JS-handled forms like fetch/preventDefault)
- Tracking script supports `data-*` attributes on dynamically injected scripts (querySelector fallback)

## [1.4.0] — 2026-03-31

### Added

- Custom date range picker — calendar icon opens from/to date selector, backend supports `&from=&to=` parameters
- Auto event tracking — `data-auto-events` attribute for zero-config tracking of phone clicks, email clicks, file downloads, and form submissions via event delegation
- Event drill-down — click an event name in the dashboard to see individual occurrences with data (number, email, action), page path, and timestamp
- `data-auto-events` documented in README with data captured table

### Changed

- All snippet examples now include `data-outbound` by default
- Expanded `puls.track` documentation with script attributes table and practical examples
- All API queries refactored to use `$dateFilter`/`$dateParams` for consistent date filtering
- Auto-events use capture phase to work with `stopPropagation` (JS-handled forms)

### Fixed

- Tracking script supports `data-*` attributes on dynamically injected script tags (querySelector fallback)
- Dark mode calendar picker icon now visible (CSS filter invert)

## [1.3.0] — 2026-03-30

### Added

- Site overview card — shows all sites with visitors, views, trend, and first seen date on All Sites view
- Persist site and period selection across page reloads via localStorage
- Puls logo is now clickable — returns to All Sites view
- Path-scoped docs-sync rule to keep README/CLAUDE.md up to date

### Changed

- Updated README.md and CLAUDE.md with current features, endpoints, and config options

## [1.2.0] — 2026-03-30

### Added

- Data export — CSV/JSON download from hamburger menu (client-side, respects site/period)
- `IGNORED_BOTS` env variable — exclude bot UA patterns from bot_visits tracking
- PHP syntax check hook — catches .php errors immediately after edit
- Proactive release checks in session continuity rules

### Changed

- broken_links table redesigned — UNIQUE on `(site, path, status)` instead of `(site, path, status, referrer)`, referrers aggregated into single comma-separated column
- Time format — "yesterday HH:MM" replaced with "X hr ago" (up to 48h)
- CLI uses `readline()` for interactive input (arrow keys, Ctrl+A, Home/End)
- `nginx:config` defaults to APP_URL when set
- Schema version 12 → 13
- Test suite: 142 tests (276 assertions)

### Fixed

- Mobile layout for bot activity — no more horizontal scroll, time always right-aligned
- `.env` parser strips double quotes from values
- `share:create` uses correct variable for expiry date

## [1.1.0] — 2026-03-27

### Added

- Custom events tracking — `puls.track('event', {data})` JS API
- Outbound link tracking — `data-outbound` attribute for external link clicks
- Events and Outbound tabs in dashboard Traffic card
- Shareable dashboards — token-based read-only links (`/?share=<token>`)
- CMD+K search in shared dashboards
- Interactive CLI — all commands work without arguments (pickers + prompts)
- `share:create` / `share:list` / `share:revoke` CLI commands
- Share API with site-scoped access
- CSRF token auto-refresh on idle login page
- Release validation smoke test in CI
- Testing strategy documented in CLAUDE.md

### Fixed

- Events API path filter uses correct column (`page_path` instead of `path`)
- Session persistence — dedicated session directory prevents premature GC
- Share page rendering with full URL display

### Changed

- Schema version 10 → 12 (share_tokens, events tables)
- Test suite expanded to 138 tests (266 assertions)
- CLI help text shows optional arguments with `[brackets]`

## [1.0.0] — 2026-03-26

First public release.

### Core

- Single PHP file backend — no frameworks, no runtime dependencies
- SQLite with WAL mode and automatic migrations (schema v10)
- Cookieless, privacy-first tracking with daily-rotating visitor hashes
- Session-based auth with CSRF protection and brute-force lockout
- Multi-user support with per-site access control
- CLI tool (`php puls`) for all management tasks
- Health check endpoint (`/?health`)
- CORS support with domain-based `ALLOWED_ORIGINS`
- Laravel Forge zero-downtime deploy auto-detection
- Apache and shared hosting support

### Tracking

- JavaScript tracker (~15KB) with `sendBeacon`
- Noscript tracking pixel for JS-disabled visitors
- Server-side bot tracking via Nginx mirror (`/?log`)
- Broken link tracking (404/301) via Nginx `post_action` (`/?status_log`)
- UTM campaign tracking (source, medium, campaign, term, content)
- Google Ads detection (gad_source, gad_campaignid — JS + server-side)
- Path normalization — strips fbclid, gclid, utm_*, gad_*, gbraid, wbraid, _gl, ved
- Referrer grouping — Facebook, Instagram, Twitter/X, Google, LinkedIn, etc.
- IDN/punycode decode on referrers and site names
- Self-referral filtering
- Bot detection — 25+ bots (AI crawlers, search engines, social, SEO, monitors)
- Deduplication — same bot + path + site within 10s is skipped

### Dashboard

- Charts, tables, and donut charts
- Multi-site hub with site selector
- Traffic channels — Paid / Campaign / Organic / Social / Referral / Direct
- Tabbed cards — Chart, Pages, Traffic, Visitors
- Overlay drill-down with "Show all" on all lists
- Trend indicators with previous period comparison
- Bounce rate and median session length
- Entry/exit pages
- Realtime view — "N online now" badge
- Bot activity timeline
- Broken links per status code with expand/collapse
- CMD+K command palette with page filtering
- Dark mode (System / Dark / Light)
- Guided UTM link wizard (3-step)
- PWA — installable, pull-to-refresh
- Auto-refresh every 60 seconds

### CLI

- `key:generate` — generate APP_KEY and create .env
- `user:add` / `user:edit` / `user:remove` / `user:list` — user management
- `sites:list` / `sites:rename` / `sites:remove` — site management
- `nginx:config` — interactive Nginx config generator

### Security

- Content-Security-Policy and security headers
- Parameterized SQL queries throughout
- APP_KEY validation at startup
- CSRF token invalidated after login
- Origin rejection returns 403
- Collect endpoint payload size limit (10 KB)
- Hourly session ID regeneration
- Audit log for login attempts
- Data retention - auto-cleanup of old bot visits and broken links (pageviews are kept)

### CI

- Pest test suite (108 tests, 200 assertions)
- GitHub Actions on PHP 8.3 / 8.4 / 8.5
- Pre-push hook — tests run before every push

[1.33.1]: https://github.com/webready-se/puls/releases/tag/v1.33.1
[1.33.0]: https://github.com/webready-se/puls/releases/tag/v1.33.0
[1.32.0]: https://github.com/webready-se/puls/releases/tag/v1.32.0
[1.31.0]: https://github.com/webready-se/puls/releases/tag/v1.31.0
[1.30.0]: https://github.com/webready-se/puls/releases/tag/v1.30.0
[1.29.0]: https://github.com/webready-se/puls/releases/tag/v1.29.0
[1.28.0]: https://github.com/webready-se/puls/releases/tag/v1.28.0
[1.27.0]: https://github.com/webready-se/puls/releases/tag/v1.27.0
[1.26.1]: https://github.com/webready-se/puls/releases/tag/v1.26.1
[1.26.0]: https://github.com/webready-se/puls/releases/tag/v1.26.0
[1.25.0]: https://github.com/webready-se/puls/releases/tag/v1.25.0
[1.24.0]: https://github.com/webready-se/puls/releases/tag/v1.24.0
[1.23.0]: https://github.com/webready-se/puls/releases/tag/v1.23.0
[1.22.0]: https://github.com/webready-se/puls/releases/tag/v1.22.0
[1.21.1]: https://github.com/webready-se/puls/releases/tag/v1.21.1
[1.21.0]: https://github.com/webready-se/puls/releases/tag/v1.21.0
[1.20.0]: https://github.com/webready-se/puls/releases/tag/v1.20.0
[1.19.1]: https://github.com/webready-se/puls/releases/tag/v1.19.1
[1.19.0]: https://github.com/webready-se/puls/releases/tag/v1.19.0
[1.18.0]: https://github.com/webready-se/puls/releases/tag/v1.18.0
[1.17.0]: https://github.com/webready-se/puls/releases/tag/v1.17.0
[1.16.0]: https://github.com/webready-se/puls/releases/tag/v1.16.0
[1.15.0]: https://github.com/webready-se/puls/releases/tag/v1.15.0
[1.14.0]: https://github.com/webready-se/puls/releases/tag/v1.14.0
[1.13.0]: https://github.com/webready-se/puls/releases/tag/v1.13.0
[1.12.0]: https://github.com/webready-se/puls/releases/tag/v1.12.0
[1.11.0]: https://github.com/webready-se/puls/releases/tag/v1.11.0
[1.10.2]: https://github.com/webready-se/puls/releases/tag/v1.10.2
[1.10.1]: https://github.com/webready-se/puls/releases/tag/v1.10.1
[1.10.0]: https://github.com/webready-se/puls/releases/tag/v1.10.0
[1.9.0]: https://github.com/webready-se/puls/releases/tag/v1.9.0
[1.8.0]: https://github.com/webready-se/puls/releases/tag/v1.8.0
[1.7.0]: https://github.com/webready-se/puls/releases/tag/v1.7.0
[1.6.0]: https://github.com/webready-se/puls/releases/tag/v1.6.0
[1.5.0]: https://github.com/webready-se/puls/releases/tag/v1.5.0
[1.4.0]: https://github.com/webready-se/puls/releases/tag/v1.4.0
[1.3.0]: https://github.com/webready-se/puls/releases/tag/v1.3.0
[1.2.0]: https://github.com/webready-se/puls/releases/tag/v1.2.0
[1.1.0]: https://github.com/webready-se/puls/releases/tag/v1.1.0
[1.0.0]: https://github.com/webready-se/puls/releases/tag/v1.0.0
