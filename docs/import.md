# Import history

A site that moves to Puls from another tool can bring its history along, so the chart does not start on the day Puls did. `php puls import` reads Google Analytics 4's own report exports as they are, and a plain CSV for any other tool.

- [What comes along](#what-comes-along)
- [From Google Analytics 4's reports](#from-google-analytics-4s-reports): four downloads, no setup
- [From Google Analytics 4's Data API](#from-google-analytics-4s-data-api): every kind Puls keeps, with a Google key
- [From another tool](#from-another-tool): Puls's CSV
- [Doing it again, or taking it out](#doing-it-again-or-taking-it-out)
- [Things to know](#things-to-know)

## What comes along

Only the days before a site's first pageview in Puls are imported, so no day is counted twice: a day Puls already counted is left out, and the command says how many it left out. A new import of a site replaces the last one, and says so. A site Puls has not seen yet is refused, since that is most often a misspelt name: `--new` imports into one before its first visit.

An import holds views and visitors per day, and per page, source, channel and the other lists the dashboard shows. It does not hold bounce rate, time per visitor, or entry and exit pages: another tool counts those another way or not at all, and a few days of Puls shown as a whole period would mislead. In the dashboard:

- **A note on the chart** spans the imported days, "Imported from Google Analytics", and each day under it says so in its tooltip
- **Bounce rate and Time / visitor** say "Counted since" the first day of Puls's own, or "Not in the Google Analytics history" for a period with no days of Puls's own. On All sites or a group, where another site's own days can lie before that day, they say "Leaves out the Google Analytics days"
- **A card the import has no rows for** says the same: entry and exit pages, events and outbound links always, and with GA4's report exports also campaigns, hours, countries, browsers, devices and languages
- **Goals** count Puls's own days, since no import carries conversions, and each tile says how many ("In the 30 days since Nov 4"): the share is of the visitors of those days, and a target covers those days. A period of imported days alone shows a dash
- **The change against the previous period** is left out of pageviews, visitors and pages per visitor while the previous period holds imported days and this one Puls's own: it would compare two tools that count differently, not two periods. Compare still draws the previous period, and says it is from Google Analytics
- **A day's hours** show the import's pageviews per hour when it carried them, and say so when it did not. Visitors per hour are never imported
- **A page, channel or language filter** leaves the imported days out, since a filter reads the stored visits, and a line under the filter says so

The read API carries the same: `imported` and `previousImported` say which days of the period and the previous one are imported and from where, `bounceRate` is `null` for a period of imported days alone, and the [Markdown report](api.md#use-it-from-an-ai-assistant) says which figures count only Puls's own days.

## From Google Analytics 4's reports

Four of GA4's standard reports hold what Puls needs, and anyone who can open them can download them: no key, no access to give, nothing to install. In GA4, under **Reports**, open each of these:

| Report | What Puls takes from it |
|--------|-------------------------|
| Engagement > **Pages and screens**, with **Page path and screen class** as its first column | Pages, and the pageviews of each day |
| Acquisition > **User acquisition** | The visitors of each day |
| Acquisition > **Traffic acquisition** | Channels |
| Acquisition > **Traffic acquisition**, with **Session source** as its first column | Sources |

For each one:

1. **Set the period** from the day GA started counting (an earlier day does no harm) to yesterday, the same on all four. GA goes back to its default period when you open the next report, so check it each time: reports of different periods are refused.
2. **Add Date as secondary dimension:** the **+** by the table's first column, then Date. Puls needs the figures per day.
3. **Download it:** **Share this report** (top right) > **Download file** > **Download CSV**. The file holds every row of the table, not only the page on screen.

Two of them need a pick in the drop-down on the table's first column, and Date added again after it, since GA drops the secondary dimension when the first column changes:

- **Pages and screens** opens on page titles: pick **Page path and screen class**
- **For sources**, open Traffic acquisition again and pick **Session source** (not Session source / medium)

Put the four files in one folder, and send them to the server from your computer. Nothing is left on the server:

```bash
cat ~/Downloads/ga4/*.csv | ssh you@puls.example.com 'cd /path/to/puls && php puls import - --site=example.com --dry-run'
```

`-` reads the files from stdin, in any order. On Laravel Forge the path is the site's `current` folder (`/home/forge/puls.example.com/current`), and in Docker `docker compose exec -T puls php puls import - --site=example.com` takes them the same way. `--dry-run` reads and checks everything and writes nothing:

```text
Read Traffic acquisition (example.com - GA4): 3,841 rows, 2023-04-01 to 2026-11-30.
Read Pages and screens (example.com - GA4): 41,207 rows, 2023-04-01 to 2026-11-30.
Read Traffic acquisition by Session source (example.com - GA4): 9,950 rows, 2023-04-01 to 2026-11-30.
Read User acquisition (example.com - GA4): 3,524 rows, 2023-04-01 to 2026-11-30.
Would import 1,326 days (2023-04-01 to 2026-11-16), 58,236 rows from Google Analytics into example.com. 14 days on or after 2026-11-17, the first day Puls counted example.com, left out.
```

Each line names the GA4 property the report came from, so a file from another site shows before anything is written, and reports from different properties are refused. When it looks right, run the same line without `--dry-run`. Exports in English and Swedish are read.

Without Pages and screens or User acquisition, which hold the totals of each day, the import stops; without one of the Traffic acquisition reports, it goes on and says what the history lacks. A file that is not one of the four, lacks Date, or lists page titles or sources with their medium stops the import with what to do.

How GA4's figures become Puls's:

- **Pageviews per day** are the pages' views summed, and **visitors per day** the users of User acquisition summed: each user there has one first channel, so the sum is the day's users, as GA4 counts them
- **A page's visitors** are its active users, the figure the report shows, a few percent below its total users. A row without a page path, `(other)` where GA4 joined its rarest pages or `(not set)`, counts in the day's pageviews but not among the pages, and the output says how many
- **Channels and sources** come in sessions, which are scaled day by day to the day's visitors, so each keeps its share of the day. GA4's channels become Puls's: Organic Search is Organic search, Organic Social is Social, AI Assistant is AI, Email, Affiliates, SMS, Mobile Push Notifications and Unassigned (tagged links GA4 could not place) are Campaign, Organic Video and Organic Shopping are Referral, and the rest, which GA4 names as paid, Paid. A search engine is named as Puls names it (`google` is Google)

## From Google Analytics 4's Data API

`tools/ga4-export.php` asks GA4's Data API for everything Puls keeps per day, including the hours, campaigns, countries, browsers, devices and languages the report exports lack, and writes it as [Puls's CSV](#from-another-tool). It needs a Google key, which should never lie on the analytics server, so it runs on your own computer, in a clone of this repository, with PHP and its curl and openssl extensions. It is not in the release zip.

1. In [Google Cloud](https://console.cloud.google.com/), in a project of your own, turn on the **Google Analytics Data API**.
2. Under **IAM & Admin > Service accounts**, create an account and add a **JSON key** under Keys. If Google Cloud refuses to create a key, your organisation's policy forbids them (`iam.disableServiceAccountKeyCreation`): a project outside the organisation can have one, or use GA4's report exports above.
3. In GA4, under **Admin > Property access management**, add the account's address as a **Viewer**, with **No cost metrics** and **No revenue metrics** ticked: Puls reads neither.
4. Find the property's number under **Admin > Property details**.

```bash
git clone https://github.com/webready-se/puls.git && cd puls
php tools/ga4-export.php --key=service-account.json --property=123456789 > history.csv
ssh you@puls.example.com 'cd /path/to/puls && php puls import - --site=example.com --source="Google Analytics"' < history.csv
```

`--from` and `--to` (`2024-03-01`) limit the period; by default it takes everything GA4 has, up to yesterday. When Google holds rows back (thresholding) or joins the rarest values into "(other)", it says so.

When the import is done, take away what it needed: the account's access in GA4, the key in Google Cloud (Keys, delete), and `service-account.json` and `history.csv` on your computer, which hold a key and the site's history.

## From another tool

Puls's own CSV has one row per day, kind and key, with the columns `date`, `kind`, `key`, `views` and `visitors`:

```csv
date,kind,key,views,visitors
2024-03-01,day,,412,180
2024-03-01,path,/pricing,96,71
2024-03-01,referrer,Google,0,64
2024-03-01,channel,Organic search,0,64
```

| `kind` | `key` | Puls counts |
|--------|-------|-------------|
| `day` | Empty | `views` and `visitors` of the day: the totals and the chart |
| `path` | The page's path, `/pricing` | `views` and `visitors` |
| `referrer` | The source as the dashboard names it: a host (`news.example`) or a name (`Google`, `Facebook`, `ChatGPT`) | `visitors` |
| `channel` | `Direct`, `Organic search`, `Referral`, `Social`, `AI`, `Campaign` or `Paid` | `visitors`, and `views` for pages per visitor |
| `utm` | A JSON list of source, medium, campaign, term and content, `["newsletter","email","spring",null,null]` | `visitors` |
| `hour` | 0 to 23 | `views` |
| `country` | A two-letter code, `SE` | `visitors` |
| `browser`, `device` | As the dashboard names them, `Chrome`, `Mobile` | `views` |
| `language` | A two-letter code, `sv`, or empty for none | `views` |

```bash
php puls import history.csv --site=example.com --source="Matomo"
```

`--source` names the tool on the chart's note. A path loses its query and its slash at the end, as Puls stores paths, and two rows that then name the same page are summed. A day with other rows but no `day` row is imported, with a note that the totals leave it out. Every row is checked before anything is written, so a mistake on line 4,000 imports nothing and names the line.

## Doing it again, or taking it out

```bash
php puls import:remove example.com    # Takes the imported history and its chart note out. Puls's own visits stay
```

A new import of a site replaces the last one, with the same chart note. `sites:rename` and `sites:remove` take a site's imported history along; `sites:rename --merge` stops when both sites have one, since two histories of the days before a first visit cannot be one, and says which to take out. An import writes only its own rows and its chart note, but `php puls backup` before it costs a minute ([backups](install.md#backups)).

## Things to know

- **The chart can step on the day Puls took over.** A tool that ran only after a visitor accepted cookies counted only those who did, and Puls counts every visitor. That is the two tools, not the traffic.
- **What the other tool counted comes along as it was.** GA4 counts referrer spam (a domain that sends a fake visit to advertise itself) and a developer's own hosts (`site.local:8000`) as sources, and they show among the imported sources. Puls does not filter them.
- **The command needs a shell on the server**, or a Docker container to run it in. There is no upload in the dashboard yet.
