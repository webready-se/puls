<?php

/**
 * Imported history (php puls import) in the dashboard's figures: it adds to views, visitors and
 * the lists, never to what only Puls measures (bounce rate, engaged time, entries and exits).
 */

function importedTestDb(): PDO
{
    $dir = sys_get_temp_dir() . '/puls-imported-' . uniqid();
    register_shutdown_function(fn () => exec('rm -rf ' . escapeshellarg($dir)));
    return get_db($dir . '/puls.sqlite');
}

function importRow(PDO $db, string $site, string $date, string $kind, string $key, int $views, int $visitors): void
{
    $db->prepare('INSERT INTO imported (site, date, kind, key, views, visitors) VALUES (?, ?, ?, ?, ?, ?)')->execute([$site, $date, $kind, $key, $views, $visitors]);
}

function importedFigures(PDO $db, string $since, string $end, string $prevSince): ?array
{
    return summary_figures($db, ['s'], $since, $end, $prevSince, ['pages' => 10, 'referrers' => 10, 'utm' => 10]);
}

test('imported days add to views, visitors, the chart and the lists, and bounce rate counts Puls\'s own visitors only', function () {
    $db = importedTestDb();
    // Puls from 10 March: a visitor who bounced and one with two pages
    $db->prepare('INSERT INTO pageviews (site, path, visitor_hash, referrer, created_at) VALUES (?, ?, ?, ?, ?)')->execute(['s', '/', 'a', 'Google', '2026-03-10 09:00:00']);
    $db->prepare('INSERT INTO pageviews (site, path, visitor_hash, referrer, created_at) VALUES (?, ?, ?, ?, ?)')->execute(['s', '/', 'b', null, '2026-03-10 10:00:00']);
    $db->prepare('INSERT INTO pageviews (site, path, visitor_hash, referrer, created_at) VALUES (?, ?, ?, ?, ?)')->execute(['s', '/about', 'b', null, '2026-03-10 10:01:00']);
    // Imported before it
    importRow($db, 's', '2026-03-08', 'day', '', 40, 30);
    importRow($db, 's', '2026-03-08', 'path', '/about', 25, 20);
    importRow($db, 's', '2026-03-08', 'referrer', 'Google', 0, 12);
    importRow($db, 's', '2026-03-08', 'hour', '9', 40, 0);
    importRow($db, 's', '2026-03-09', 'day', '', 10, 8);

    $f = importedFigures($db, '2026-03-08', '2026-03-11', '2026-03-05');
    expect($f['totals'])->toBe(['views' => 53, 'visitors' => 40])
        ->and($f['byDay'])->toBe([
            ['date' => '2026-03-08', 'views' => 40, 'visitors' => 30],
            ['date' => '2026-03-09', 'views' => 10, 'visitors' => 8],
            ['date' => '2026-03-10', 'views' => 3, 'visitors' => 2],
        ])
        ->and($f['pages'][0])->toBe(['path' => '/about', 'views' => 26, 'visitors' => 21])
        ->and($f['referrers'][0])->toBe(['source' => 'Google', 'visitors' => 13])
        ->and($f['peakHour'])->toBe(['hour' => 9, 'views' => 41])
        // One of Puls's two visitors bounced; the 38 imported ones are not counted either way
        ->and($f['bounceRate'])->toBe(50.0)
        ->and($f['previousBounceRate'])->toBeNull();
});

test('a channel\'s pages per visitor counts only the visitors that came with views', function () {
    $db = importedTestDb();
    $db->prepare('INSERT INTO pageviews (site, path, visitor_hash, referrer, created_at) VALUES (?, ?, ?, ?, ?)')->execute(['s', '/', 'a', null, '2026-03-10 09:00:00']);
    $db->prepare('INSERT INTO pageviews (site, path, visitor_hash, referrer, created_at) VALUES (?, ?, ?, ?, ?)')->execute(['s', '/b', 'a', null, '2026-03-10 09:01:00']);
    // An export of channels without their views, as GA4's Traffic acquisition gives them
    importRow($db, 's', '2026-03-08', 'channel', 'Direct', 0, 30);
    importRow($db, 's', '2026-03-08', 'channel', 'Organic search', 0, 12);

    $channels = array_column(importedFigures($db, '2026-03-08', '2026-03-11', '2026-03-05')['channels'], null, 'channel');
    expect($channels['Direct'])->toBe(['channel' => 'Direct', 'visitors' => 31, 'views' => 2, 'pages_per_visitor' => 2.0])
        ->and($channels['Organic search']['pages_per_visitor'])->toBeNull();
});

test('a period of imported days alone has no bounce rate or engaged time', function () {
    $db = importedTestDb();
    $db->prepare('INSERT INTO pageviews (site, path, visitor_hash, created_at) VALUES (?, ?, ?, ?)')->execute(['s', '/', 'a', '2026-03-10 09:00:00']);
    importRow($db, 's', '2026-03-08', 'day', '', 40, 30);

    $f = importedFigures($db, '2026-03-08', '2026-03-09', '2026-03-07');
    expect($f['totals'])->toBe(['views' => 40, 'visitors' => 30])
        ->and($f['bounceRate'])->toBeNull()
        ->and($f['medianEngaged'])->toBeNull();
});

test('imported_span says which days of a period are imported, and from what', function () {
    $db = importedTestDb();
    $db->prepare('INSERT INTO imports (site, source, first_day, last_day, kinds, imported_at) VALUES (?, ?, ?, ?, ?, ?)')->execute(['s', 'Google Analytics', '2025-01-01', '2026-03-09', 'day,path,referrer', '2026-03-12 10:00:00']);
    $db->prepare('INSERT INTO imports (site, source, first_day, last_day, kinds, imported_at) VALUES (?, ?, ?, ?, ?, ?)')->execute(['t', 'Matomo', '2024-06-01', '2025-12-31', 'day,path', '2026-03-12 10:00:00']);

    expect(imported_span($db, ['s'], '2026-03-01', '2026-03-31'))->toBe(['sources' => ['Google Analytics'], 'from' => '2026-03-01', 'to' => '2026-03-09', 'kinds' => ['day', 'path', 'referrer']])
        ->and(imported_span($db, ['s'], '2026-03-10', '2026-03-31'))->toBeNull()
        ->and(imported_span($db, null, '2024-01-01', '2025-01-01'))->toBe(['sources' => ['Matomo'], 'from' => '2024-06-01', 'to' => '2024-12-31', 'kinds' => ['day', 'path']])
        // Both in the period: only the kinds both carried, since a card counts imported days only then
        ->and(imported_span($db, null, '2025-06-01', '2025-07-01'))->toBe(['sources' => ['Google Analytics', 'Matomo'], 'from' => '2025-06-01', 'to' => '2025-06-30', 'kinds' => ['day', 'path']])
        ->and(imported_span($db, [], '2024-01-01', '2026-01-01'))->toBeNull();
});

test('the site overview counts imported days', function () {
    $db = importedTestDb();
    importRow($db, 's', '2026-03-08', 'day', '', 40, 30);
    importRow($db, 's', '2026-03-01', 'day', '', 7, 5);
    expect(summary_sites($db, ['s'], '2026-03-05', '2026-03-11', '2026-02-27', '2026-03-10'))->toBe(['s' => ['views' => 40, 'visitors' => 30, 'prev' => 7]]);
});
