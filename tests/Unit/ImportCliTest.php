<?php

/**
 * Tests for import and import:remove: a site's history from the tool it used before Puls, as a
 * CSV of the rows the daily summary holds, for the days before the site's first pageview.
 */

require_once __DIR__ . '/../Support/helpers.php';

beforeEach(function () {
    $this->tmpDir = sys_get_temp_dir() . '/puls_import_test_' . uniqid();
    mkdir($this->tmpDir);
    $this->dbPath = $this->tmpDir . '/test.sqlite';
    file_put_contents($this->tmpDir . '/users.json', '{}');
    $db = createCliTestDb($this->dbPath);
    $db->exec('ALTER TABLE pageviews ADD COLUMN referrer TEXT');
    $db->exec('CREATE TABLE annotations (id INTEGER PRIMARY KEY AUTOINCREMENT, site TEXT NOT NULL, date TEXT NOT NULL, end_date TEXT, label TEXT NOT NULL, created_at TEXT NOT NULL)');
    // Puls counted shop.example from 10 March, with a visit from www.partner.example
    $db->prepare('INSERT INTO pageviews (site, path, visitor_hash, referrer, created_at) VALUES (?, ?, ?, ?, ?)')
        ->execute(['shop.example', '/', 'hash-1', 'www.partner.example', '2026-03-10 09:00:00']);
});

afterEach(function () {
    exec('rm -rf ' . escapeshellarg($this->tmpDir));
});

function importCsv(string $tmpDir, string $csv, array $args = ['--site=shop.example', '--source=Google Analytics']): array
{
    file_put_contents($tmpDir . '/history.csv', $csv);
    return runCli($tmpDir, 'import', array_merge([$tmpDir . '/history.csv'], $args));
}

function importedRows(string $dbPath): array
{
    $db = new PDO('sqlite:' . $dbPath);
    return $db->query('SELECT site, date, kind, key, views, visitors FROM imported ORDER BY date, kind, key')->fetchAll(PDO::FETCH_ASSOC);
}

function importNotes(string $dbPath): array
{
    $db = new PDO('sqlite:' . $dbPath);
    return $db->query('SELECT site, date, end_date, label FROM annotations ORDER BY id')->fetchAll(PDO::FETCH_ASSOC);
}

it('imports the days before the first pageview, as Puls stores keys, and marks them with a chart note', function () {
    $result = importCsv($this->tmpDir, implode("\n", [
        "\xEF\xBB\xBFdate,kind,key,views,visitors",
        '2026-03-08,day,,10,6',
        '2026-03-08,path,/about/,4,3',
        '2026-03-08,path,/about?ref=x,1,1',
        '2026-03-08,path,//about,1,1',
        '2026-03-09,day,,5,4',
        '2026-03-09,referrer,partner.example,2,2',
        '2026-03-09,country,se,0,3',
        '2026-03-09,country,,0,1',
        '2026-03-09,hour,07,5,0',
        '2026-03-09,utm,"[""newsletter"",""email"",""spring"","""",null]",0,1',
        '2026-03-10,day,,99,99',
        '',
    ]));

    expect($result['exit'])->toBe(0)
        ->and($result['output'])->toContain('Imported 2 days (2026-03-08 to 2026-03-09), 7 rows from Google Analytics into shop.example. 1 day on or after 2026-03-10, the first day Puls counted shop.example, left out.')
        ->and(importedRows($this->dbPath))->toBe([
            ['site' => 'shop.example', 'date' => '2026-03-08', 'kind' => 'day', 'key' => '', 'views' => 10, 'visitors' => 6],
            ['site' => 'shop.example', 'date' => '2026-03-08', 'kind' => 'path', 'key' => '/about', 'views' => 6, 'visitors' => 5],
            ['site' => 'shop.example', 'date' => '2026-03-09', 'kind' => 'country', 'key' => 'SE', 'views' => 0, 'visitors' => 3],
            ['site' => 'shop.example', 'date' => '2026-03-09', 'kind' => 'day', 'key' => '', 'views' => 5, 'visitors' => 4],
            ['site' => 'shop.example', 'date' => '2026-03-09', 'kind' => 'hour', 'key' => '7', 'views' => 5, 'visitors' => 0],
            ['site' => 'shop.example', 'date' => '2026-03-09', 'kind' => 'referrer', 'key' => 'www.partner.example', 'views' => 2, 'visitors' => 2],
            ['site' => 'shop.example', 'date' => '2026-03-09', 'kind' => 'utm', 'key' => '["newsletter","email","spring",null,null]', 'views' => 0, 'visitors' => 1],
        ])
        ->and(importNotes($this->dbPath))->toBe([['site' => 'shop.example', 'date' => '2026-03-08', 'end_date' => '2026-03-09', 'label' => 'Imported from Google Analytics']])
        // Which kinds it carried, so the dashboard can say which cards count Puls's own days only
        ->and((new PDO('sqlite:' . $this->dbPath))->query('SELECT kinds FROM imports')->fetchColumn())->toBe('country,day,hour,path,referrer,utm');
});

it('stops at the first line it cannot take, with its number, and writes nothing', function (string $line, string $message) {
    $result = importCsv($this->tmpDir, "date,kind,key,views,visitors\n2026-03-08,day,,10,6\n{$line}\n");
    expect($result['exit'])->toBe(1)
        ->and($result['output'])->toBe("Line 3: {$message}. Nothing was imported.")
        ->and(importedRows($this->dbPath))->toBe([]);
})->with([
    'a kind Puls does not import' => ['2026-03-08,bounce,,1,1', 'kind "bounce" is not one Puls imports (day, hour, path, referrer, utm, channel, country, browser, device, language)'],
    'a date that does not exist' => ['2026-02-30,day,,1,1', 'the date is written as 2024-03-01, not "2026-02-30"'],
    'a count that is not a whole number' => ['2026-03-08,path,/,1.5,1', 'views is a whole number, not "1.5"'],
    'a channel Puls does not have' => ['2026-03-08,channel,Organic Search,1,1', 'channel "Organic Search" is not one Puls has (Direct, Organic search, Referral, Social, AI, Campaign, Paid)'],
    'a path without its slash' => ['2026-03-08,path,about,1,1', 'a path starts with /, not "about"'],
]);

it('needs the columns named on the first line', function () {
    $result = importCsv($this->tmpDir, "date,kind,key,views\n2026-03-08,day,,10\n");
    expect($result['exit'])->toBe(1)
        ->and($result['output'])->toBe('The first line names the columns, and visitors is missing. Nothing was imported.');
});

it('replaces the last import of the site, keeping its one note, and writes nothing on a dry run', function () {
    importCsv($this->tmpDir, "date,kind,key,views,visitors\n2026-03-01,day,,10,6\n2026-03-02,day,,5,4\n");
    $dry = importCsv($this->tmpDir, "date,kind,key,views,visitors\n2026-03-05,day,,7,7\n", ['--site=shop.example', '--source=Matomo', '--dry-run']);
    expect($dry['output'])->toBe('Would import 1 day (2026-03-05 to 2026-03-05), 1 row from Matomo into shop.example.')
        ->and(count(importedRows($this->dbPath)))->toBe(2);

    importCsv($this->tmpDir, "date,kind,key,views,visitors\n2026-03-05,day,,7,7\n", ['--site=shop.example', '--source=Matomo']);
    expect(importedRows($this->dbPath))->toBe([['site' => 'shop.example', 'date' => '2026-03-05', 'kind' => 'day', 'key' => '', 'views' => 7, 'visitors' => 7]])
        ->and(importNotes($this->dbPath))->toBe([['site' => 'shop.example', 'date' => '2026-03-05', 'end_date' => '2026-03-05', 'label' => 'Imported from Matomo']]);
});

it('needs a site and a source', function () {
    $result = importCsv($this->tmpDir, "date,kind,key,views,visitors\n", ['--site=shop.example']);
    expect($result['exit'])->toBe(1)
        ->and($result['output'])->toContain('Usage: php puls import <file.csv> --site=<site> --source=<tool> [--dry-run]');
});

it('says when a day has rows but no day row, since the totals then leave it out', function () {
    $result = importCsv($this->tmpDir, "date,kind,key,views,visitors\n2026-03-01,day,,10,6\n2026-03-02,path,/,5,4\n");
    expect($result['output'])->toContain('Note: 1 day has rows but no day row, so the totals leave out its views and visitors.');
});

it('takes the history out again with import:remove, and the note with it, while Puls\'s own visits stay', function () {
    importCsv($this->tmpDir, "date,kind,key,views,visitors\n2026-03-01,day,,10,6\n");
    $result = runCli($this->tmpDir, 'import:remove', ['shop.example', '--yes']);
    $db = new PDO('sqlite:' . $this->dbPath);
    expect($result['exit'])->toBe(0)
        ->and($result['output'])->toBe('Removed the imported Google Analytics history of shop.example (2026-03-01 to 2026-03-01): 1 row.')
        ->and(importedRows($this->dbPath))->toBe([])
        ->and($db->query('SELECT COUNT(*) FROM imports')->fetchColumn())->toBe(0)
        ->and(importNotes($this->dbPath))->toBe([])
        ->and($db->query('SELECT COUNT(*) FROM pageviews')->fetchColumn())->toBe(1);
});

it('moves the imported history with sites:rename and deletes it with sites:remove', function () {
    importCsv($this->tmpDir, "date,kind,key,views,visitors\n2026-03-01,day,,10,6\n");
    runCli($this->tmpDir, 'sites:rename', ['shop.example', 'store.example']);
    $db = new PDO('sqlite:' . $this->dbPath);
    expect(array_column(importedRows($this->dbPath), 'site'))->toBe(['store.example'])
        ->and($db->query('SELECT site FROM imports')->fetchAll(PDO::FETCH_COLUMN))->toBe(['store.example']);

    runCli($this->tmpDir, 'sites:remove', ['store.example', '--yes']);
    expect(importedRows($this->dbPath))->toBe([])
        ->and($db->query('SELECT COUNT(*) FROM imports')->fetchColumn())->toBe(0);
});
