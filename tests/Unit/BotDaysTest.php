<?php

// runCli() for the CLI test below, so the file runs on its own too
require_once __DIR__ . '/../Support/helpers.php';

function botDaysDb(): PDO
{
    $dir = sys_get_temp_dir() . '/puls-bot-days-' . uniqid();
    register_shutdown_function(fn () => exec('rm -rf ' . escapeshellarg($dir)));
    return get_db($dir . '/puls.sqlite');
}

function addBotVisit(PDO $db, string $site, string $name, string $category, string $at, string $ua = ''): void
{
    $db->prepare('INSERT INTO bot_visits (site, path, bot_name, bot_category, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        ->execute([$site, '/', $name, $category, $ua, $at]);
}

function botDayRows(PDO $db): array
{
    return $db->query('SELECT site, date, name, category, visits FROM bot_days ORDER BY site, date, name')->fetchAll(PDO::FETCH_NUM);
}

test('a bot visit is counted per site, day and bot as it is stored', function () {
    $db = botDaysDb();
    addBotVisit($db, 'a.example', 'Googlebot', 'Search engine', '2026-11-01 10:00:00');
    addBotVisit($db, 'a.example', 'Googlebot', 'Search engine', '2026-11-01 23:59:59');
    addBotVisit($db, 'a.example', 'Googlebot', 'Search engine', '2026-11-02 00:00:00');
    addBotVisit($db, 'a.example', 'Bingbot', 'Search engine', '2026-11-01 11:00:00');
    addBotVisit($db, 'b.example', 'Googlebot', 'Search engine', '2026-11-01 12:00:00');

    expect(botDayRows($db))->toBe([
        ['a.example', '2026-11-01', 'Bingbot', 'Search engine', 1],
        ['a.example', '2026-11-01', 'Googlebot', 'Search engine', 2],
        ['a.example', '2026-11-02', 'Googlebot', 'Search engine', 1],
        ['b.example', '2026-11-01', 'Googlebot', 'Search engine', 1],
    ]);
});

test('migration v30 sums the visits already stored, and the count goes on from there', function () {
    $db = botDaysDb();
    $db->exec('DROP TRIGGER bot_days_count');
    $db->exec('DROP TABLE bot_days');
    $db->exec('PRAGMA user_version = 29');
    addBotVisit($db, 'a.example', 'Googlebot', 'Search engine', '2026-11-01 10:00:00');
    addBotVisit($db, 'a.example', 'Googlebot', 'Search engine', '2026-11-01 11:00:00');

    run_migrations($db);
    expect(botDayRows($db))->toBe([['a.example', '2026-11-01', 'Googlebot', 'Search engine', 2]]);

    addBotVisit($db, 'a.example', 'Googlebot', 'Search engine', '2026-11-01 12:00:00');
    expect(botDayRows($db))->toBe([['a.example', '2026-11-01', 'Googlebot', 'Search engine', 3]]);
});

test('renaming stored unknown visits moves their counts too', function () {
    $db = botDaysDb();
    addBotVisit($db, 'a.example', 'Unknown bot', 'Other', '2026-10-31 10:00:00', 'Something/1.0');
    addBotVisit($db, 'a.example', 'Unknown bot', 'Other', '2026-11-01 10:00:00', 'Mozilla/5.0 (compatible; GPTBot/1.0)');
    addBotVisit($db, 'a.example', 'Unknown bot', 'Other', '2026-11-01 11:00:00', 'Something/1.0');

    rename_unknown_bots($db);

    // The oldest day may be cut off by retention, so its count is left as it is
    expect(botDayRows($db))->toBe([
        ['a.example', '2026-10-31', 'Unknown bot', 'Other', 1],
        ['a.example', '2026-11-01', 'GPTBot', 'AI', 1],
        ['a.example', '2026-11-01', 'Unknown bot', 'Other', 1],
    ]);
});

test('retention removes old visits and keeps their counts', function () {
    $db = botDaysDb();
    $old = date('Y-m-d H:i:s', strtotime('-40 days'));
    $new = date('Y-m-d H:i:s', strtotime('-20 days'));
    addBotVisit($db, 'a.example', 'Googlebot', 'Search engine', $old);
    addBotVisit($db, 'a.example', 'Googlebot', 'Search engine', $old);
    addBotVisit($db, 'a.example', 'Googlebot', 'Search engine', $new);

    cleanup_bot_visits($db, 30);

    expect((int) $db->query('SELECT COUNT(*) FROM bot_visits')->fetchColumn())->toBe(1)
        ->and((int) $db->query('SELECT SUM(visits) FROM bot_days')->fetchColumn())->toBe(3);
});

test('retention takes every old visit, in batches, and stops at the first it keeps', function () {
    $db = botDaysDb();
    $db->beginTransaction();
    $old = date('Y-m-d H:i:s', strtotime('-40 days'));
    for ($i = 0; $i < 12050; $i++) addBotVisit($db, 'a.example', 'Googlebot', 'Search engine', $old);
    addBotVisit($db, 'a.example', 'Googlebot', 'Search engine', date('Y-m-d H:i:s', strtotime('-1 day')));
    $db->commit();

    cleanup_bot_visits($db, 30);

    expect((int) $db->query('SELECT COUNT(*) FROM bot_visits')->fetchColumn())->toBe(1);
});

test('retention finds the first visit to keep in time order, without sorting the visits, once the planner has statistics', function () {
    // With a few sites and the daily statistics (refresh_statistics), SQLite answered this through
    // the (site, created_at) index for every site and sorted every visit by id: 30 s on an install
    // of millions of visits, run by each bot visit after midnight until one finished, while PHP's
    // workers ran out and tracking calls timed out
    $db = botDaysDb();
    $db->beginTransaction();
    for ($i = 0; $i < 20000; $i++) addBotVisit($db, 'site' . ($i % 3) . '.example', 'Googlebot', 'Search engine', date('Y-m-d H:i:s', strtotime('-100 days') + $i * 400));
    $db->commit();
    refresh_statistics($db);

    $plan = $db->prepare('EXPLAIN QUERY PLAN ' . bot_visits_keep_from_sql());
    $plan->execute([date('Y-m-d H:i:s', strtotime('-90 days'))]);
    expect(implode(' / ', array_column($plan->fetchAll(PDO::FETCH_ASSOC), 'detail')))->toBe('SCAN bot_visits');
});

test('retention removes a long backlog about as fast as one delete, since each batch reads only its own visits', function () {
    // Each batch named two upper bounds, and SQLite bounded the search by the first and tested the
    // second on every visit below it, so every batch read the whole backlog: after a lowered
    // BOT_RETENTION_DAYS, 6 to 10 s a batch on a 1 vCPU server with 5 million visits to remove,
    // with tracking waiting for each. Timed against one DELETE of the same visits on a twin
    // database, so the machine's speed cancels out; reading the backlog in every batch grows with
    // its square, and took 3.3 times the single DELETE at this size, against 1.1 for one bound
    $seed = function (): PDO {
        $db = botDaysDb();
        $db->prepare("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 300000)
            INSERT INTO bot_visits (site, path, bot_name, bot_category, user_agent, created_at)
            SELECT 'site' || (i % 5) || '.example', '/', 'Googlebot', 'Search engine', '', ? FROM n")
            ->execute([date('Y-m-d H:i:s', strtotime('-40 days'))]);
        addBotVisit($db, 'site0.example', 'Googlebot', 'Search engine', date('Y-m-d H:i:s', strtotime('-1 day')));
        return $db;
    };

    $twin = $seed();
    $start = microtime(true);
    $twin->exec('DELETE FROM bot_visits WHERE id <= 300000');
    $oneDelete = microtime(true) - $start;

    $db = $seed();
    $start = microtime(true);
    cleanup_bot_visits($db, 30);
    $batches = microtime(true) - $start;

    expect((int) $db->query('SELECT COUNT(*) FROM bot_visits')->fetchColumn())->toBe(1)
        ->and($batches)->toBeLessThan($oneDelete * 2.5);
});

test('retention removes everything when every visit is old', function () {
    $db = botDaysDb();
    addBotVisit($db, 'a.example', 'Googlebot', 'Search engine', date('Y-m-d H:i:s', strtotime('-40 days')));

    cleanup_bot_visits($db, 30);

    expect((int) $db->query('SELECT COUNT(*) FROM bot_visits')->fetchColumn())->toBe(0);
});

test('a retention of 0 keeps every visit', function () {
    $db = botDaysDb();
    addBotVisit($db, 'a.example', 'Googlebot', 'Search engine', date('Y-m-d H:i:s', strtotime('-400 days')));

    cleanup_bot_visits($db, 0);

    expect((int) $db->query('SELECT COUNT(*) FROM bot_visits')->fetchColumn())->toBe(1);
});

test('sites:rename and sites:remove take the counts along', function () {
    $dir = sys_get_temp_dir() . '/puls-bot-days-cli-' . uniqid();
    mkdir($dir);
    register_shutdown_function(fn () => exec('rm -rf ' . escapeshellarg($dir)));
    $db = get_db($dir . '/test.sqlite');
    addBotVisit($db, 'old.example', 'Googlebot', 'Search engine', '2026-11-01 10:00:00');
    addBotVisit($db, 'gone.example', 'Googlebot', 'Search engine', '2026-11-01 10:00:00');
    $db->prepare("INSERT INTO pageviews (site, path, visitor_hash, created_at) VALUES (?, '/', 'v', '2026-11-01 10:00:00')")->execute(['old.example']);
    $db->prepare("INSERT INTO pageviews (site, path, visitor_hash, created_at) VALUES (?, '/', 'v', '2026-11-01 10:00:00')")->execute(['gone.example']);

    runCli($dir, 'sites:rename', ['old.example', 'new.example'], "y");
    runCli($dir, 'sites:remove', ['gone.example'], 'gone.example');

    expect(botDayRows($db))->toBe([['new.example', '2026-11-01', 'Googlebot', 'Search engine', 1]]);
});
