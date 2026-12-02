#!/usr/bin/env php
<?php
/**
 * A site's history from Google Analytics 4's own report exports, as the CSV that php puls import
 * reads. Needs no Google Cloud project and no add-on: in GA4, open each report below, set the
 * period to all of it, add Date as secondary dimension (the + by the table's first column) and
 * download it (Share this report > Download file > Download CSV).
 *
 *   Engagement > Pages and screens         pages per day, and pageviews per day
 *   Acquisition > User acquisition         visitors per day
 *   Acquisition > Traffic acquisition      channels per day
 *   The same, with Session source as the table's first column     sources per day
 *
 *   php tools/ga4-csv.php pages.csv users.csv channels.csv sources.csv > history.csv
 *   php puls import history.csv --site=example.com --source="Google Analytics"
 *
 * The first two are what the chart needs; the order of the files does not matter. The figures are
 * GA4's own, with two differences from the Data API (tools/ga4-export.php): a page's visitors are
 * its active users, as the report shows them, a few percent below all its users; and channels and
 * sources are counted in sessions, which are scaled day by day to add up to the day's visitors, so
 * each keeps its share. Reads exports made in English or Swedish. Warnings go to stderr.
 */

require __DIR__ . '/ga4-map.php';

// The table's first column says which report a file is, in the languages read here (lower case)
const REPORT_COLUMNS = [
    'path' => ['page path and screen class', 'sidsökväg och skärmklass', 'page path + query string and screen class', 'sidsökväg + frågesträng och skärmklass'],
    // The report adds the channel group's name to its column, as "(Default Channel Group)"
    'visitors' => ['first user primary channel group (default channel group)', 'first user primary channel group', 'first user default channel group', 'primär kanalgrupp för användarens första interaktion (standardkanalgrupp)'],
    'channel' => ['session primary channel group (default channel group)', 'session primary channel group', 'session default channel group', 'primär kanalgrupp för session (standardkanalgrupp)', 'standardkanalgrupp för session'],
    'referrer' => ['session source', 'källa i session'],
];
const DATE_COLUMN = ['date', 'datum'];
const METRIC_COLUMNS = [
    'views' => ['views', 'visningar'],
    'total' => ['total users', 'totalt antal användare'],
    'active' => ['active users', 'aktiva användare'],
    'sessions' => ['sessions', 'sessioner'],
];
// What each report needs, in order of preference
const NEEDS = ['path' => [['views'], ['total', 'active']], 'visitors' => [['total']], 'channel' => [['sessions']], 'referrer' => [['sessions']]];
const NAMES = [
    'path' => 'Pages and screens', 'visitors' => 'User acquisition',
    'channel' => 'Traffic acquisition (channel)', 'referrer' => 'Traffic acquisition (Session source)',
];

$files = array_slice($argv, 1);
if (!$files) fail('Usage: php tools/ga4-csv.php <export.csv>... > history.csv   (GA4 report exports with Date as secondary dimension)');

/**
 * One export: [kind, [[first column, date, metric...]], period]. Stops with a message a person can
 * act on when the file is not a report this reads, or lacks Date
 */
function read_export(string $file): array
{
    $fh = @fopen($file, 'r');
    if (!$fh) fail("Cannot read {$file}.");
    $period = [];
    $header = null;
    $rows = [];
    while (($line = fgets($fh)) !== false) {
        $line = rtrim(preg_replace('/^\xEF\xBB\xBF/', '', $line), "\r\n");
        if (str_starts_with($line, '#')) {
            // # Start date: 20230601 / # Startdatum: 20230601
            if (preg_match('/:\s*(\d{8})\s*$/', $line, $m)) $period[] = ga_date($m[1]);
            if ($header) break;
            continue;
        }
        if ($line === '') {
            if ($header) break;
            continue;
        }
        $cells = str_getcsv($line, ',', '"', '');
        if (!$header) {
            $header = array_map(fn ($c) => mb_strtolower(trim($c)), $cells);
            continue;
        }
        $rows[] = $cells;
    }
    fclose($fh);
    if (!$header) fail("{$file} has no table. Is it a CSV downloaded from a GA4 report (Share this report > Download file > Download CSV)?");

    $dateAt = array_values(array_intersect(array_keys($header), array_keys(array_filter($header, fn ($c) => in_array($c, DATE_COLUMN, true)))))[0] ?? null;
    if ($dateAt === null) fail("{$file} has no Date column. In the report, add Date as secondary dimension (the + by the table's first column) and download it again.");
    $firstAt = $dateAt === 0 ? 1 : 0;
    $kind = null;
    foreach (REPORT_COLUMNS as $k => $names) {
        if (in_array($header[$firstAt], $names, true)) $kind = $k;
    }
    if (!$kind) fail("{$file}: its first column, \"{$header[$firstAt]}\", is not one of the reports this reads (" . implode(', ', NAMES) . "). Exports in English or Swedish are read.");

    // The metric columns the report needs, the first of each list that the export has
    $at = [];
    foreach (NEEDS[$kind] as $options) {
        $found = null;
        foreach ($options as $metric) {
            foreach ($header as $i => $column) {
                if ($found === null && in_array($column, METRIC_COLUMNS[$metric], true)) $found = $i;
            }
        }
        if ($found === null) fail("{$file}: the column " . METRIC_COLUMNS[$options[0]][0] . ' is missing from the ' . NAMES[$kind] . ' report.');
        $at[] = $found;
    }

    $out = [];
    foreach ($rows as $n => $cells) {
        $date = trim($cells[$dateAt] ?? '');
        if (!preg_match('/^\d{8}$/', $date)) fail("{$file}, row " . ($n + 1) . ": the date is not written as 20240301.");
        $out[] = array_merge([$cells[$firstAt] ?? '', ga_date($date)], array_map(fn ($i) => (int) round((float) ($cells[$i] ?? 0)), $at));
    }
    return [$kind, $out, $period];
}

$reports = [];
foreach ($files as $file) {
    [$kind, $rows, $period] = read_export($file);
    if (isset($reports[$kind])) fail("Two {$file}s of the same report (" . NAMES[$kind] . '): give each report once.');
    $reports[$kind] = $rows;
    fwrite(STDERR, sprintf("%-38s %s rows%s\n", NAMES[$kind], number_format(count($rows)), $period ? ', ' . implode(' to ', $period) : ''));
}

// Per day: pageviews from the pages, visitors from user acquisition (each user has one first channel,
// so their sum is the day's visitors)
$views = $visitors = [];
foreach ($reports['path'] ?? [] as [, $date, $v]) $views[$date] = ($views[$date] ?? 0) + $v;
foreach ($reports['visitors'] ?? [] as [, $date, $v]) $visitors[$date] = ($visitors[$date] ?? 0) + $v;
if (!isset($reports['path'])) fwrite(STDERR, "Note: without Pages and screens, the history has no pageviews and no pages.\n");
if (!isset($reports['visitors'])) fwrite(STDERR, "Note: without User acquisition, the history has no visitors per day, so its unique visitors show as 0.\n");

$out = fopen('php://stdout', 'w');
fputcsv($out, ['date', 'kind', 'key', 'views', 'visitors'], ',', '"', '');
$dates = array_keys($views + $visitors);
sort($dates);
foreach ($dates as $date) fputcsv($out, [$date, 'day', '', $views[$date] ?? 0, $visitors[$date] ?? 0], ',', '"', '');
foreach ($reports['path'] ?? [] as [$path, $date, $v, $users]) fputcsv($out, [$date, 'path', $path, $v, $users], ',', '"', '');

// Channels and sources come in sessions: scaled per day to that day's visitors, when known
foreach (['channel' => fn ($v) => CHANNELS[$v] ?? 'Paid', 'referrer' => 'ga_source'] as $kind => $name) {
    if (!isset($reports[$kind])) continue;
    $sessions = [];
    foreach ($reports[$kind] as [, $date, $s]) $sessions[$date] = ($sessions[$date] ?? 0) + $s;
    $sums = [];
    foreach ($reports[$kind] as [$value, $date, $s]) {
        $key = $name($value);
        if ($key === null || !$s) continue;
        $scaled = isset($visitors[$date]) && $sessions[$date] ? $s * $visitors[$date] / $sessions[$date] : $s;
        $sums["{$date}\t{$key}"] = ($sums["{$date}\t{$key}"] ?? 0) + $scaled;
    }
    foreach ($sums as $k => $v) {
        [$date, $key] = explode("\t", $k, 2);
        if (round($v) > 0) fputcsv($out, [$date, $kind, $key, 0, (int) round($v)], ',', '"', '');
    }
    if (!isset($reports['visitors'])) fwrite(STDERR, 'Note: ' . NAMES[$kind] . " is in sessions, since User acquisition is missing to scale them to visitors.\n");
}
