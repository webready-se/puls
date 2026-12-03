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
    'a date that does not exist' => ['2026-02-30,day,,1,1', '2026-02-30 is not a date'],
    'a date written another way' => ['03/10/2026,day,,1,1', 'the date is written as 2024-03-01, not "03/10/2026"'],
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
    expect($dry['output'])->toStartWith("Would import 1 day (2026-03-05 to 2026-03-05), 1 row from Matomo into shop.example.\nIt would replace the Google Analytics history imported ")
        ->and(count(importedRows($this->dbPath)))->toBe(2);

    importCsv($this->tmpDir, "date,kind,key,views,visitors\n2026-03-05,day,,7,7\n", ['--site=shop.example', '--source=Matomo']);
    expect(importedRows($this->dbPath))->toBe([['site' => 'shop.example', 'date' => '2026-03-05', 'kind' => 'day', 'key' => '', 'views' => 7, 'visitors' => 7]])
        ->and(importNotes($this->dbPath))->toBe([['site' => 'shop.example', 'date' => '2026-03-05', 'end_date' => '2026-03-05', 'label' => 'Imported from Matomo']]);
});

it('needs a site, and a source for its own CSV', function () {
    $noSite = importCsv($this->tmpDir, "date,kind,key,views,visitors\n", ['--source=Matomo']);
    expect($noSite['exit'])->toBe(1)
        ->and($noSite['output'])->toContain('Usage: php puls import <file>... --site=<site> [--source=<tool>] [--dry-run]');

    $noSource = importCsv($this->tmpDir, "date,kind,key,views,visitors\n2026-03-01,day,,10,6\n", ['--site=shop.example']);
    expect($noSource['exit'])->toBe(1)
        ->and($noSource['output'])->toStartWith('--source names the tool the history came from');
});

/** One of GA4's report exports, as its CSV download is written: no BOM and no newline at the end */
function gaExport(string $title, array $lines, string $from = '20260301', string $property = 'shop.example - GA4'): string
{
    return "# ----------------------------------------\r\n# {$title}\r\n# Konto: Example\r\n# Egendom: {$property}\r\n# ----------------------------------------\r\n# \r\n# Alla användare\r\n# Startdatum: {$from}\r\n# Slutdatum: 20260302\r\n" . implode("\r\n", $lines);
}

function gaReports(): array
{
    return [
        'pages' => gaExport('Sidor och skärmar: Sidsökväg och skärmklass', [
            'Sidsökväg och skärmklass,Datum,Visningar,Aktiva användare,Visningar per aktiv användare',
            '/,20260301,10,6,1.6', '/about/,20260301,4,3,1.3', '/,20260302,5,4,1.25',
        ]),
        'users' => gaExport('Användarförvärv', [
            'Primär kanalgrupp för användarens första interaktion (Standardkanalgrupp),Datum,Totalt antal användare,Nya användare',
            'Direct,20260301,5,5', 'Organic Search,20260301,3,3', 'Direct,20260302,4,4',
        ]),
        'channels' => gaExport('Trafikförvärv', [
            'Primär kanalgrupp för session (Standardkanalgrupp),Datum,Sessioner,Engagerade sessioner',
            'Direct,20260301,6,2', 'Organic Search,20260301,4,2', 'Direct,20260302,4,1',
        ]),
        // One made in English
        'sources' => gaExport('Traffic acquisition: Session source', [
            'Session source,Date,Sessions,Engaged sessions',
            '(direct),20260301,6,2', 'google,20260301,3,2', 'm.facebook.com,20260301,1,0', '(direct),20260302,4,1',
        ]),
    ];
}

it('reads GA4\'s report exports piped in one stream, in any order, scaling sessions to the day\'s visitors', function () {
    $r = gaReports();
    // cat joins each file's last row to the next one's first line, since GA4's files end without a newline
    $result = runCli($this->tmpDir, 'import', ['-', '--site=shop.example'], $r['sources'] . $r['pages'] . $r['channels'] . $r['users']);

    expect($result['exit'])->toBe(0)
        ->and($result['output'])->toContain('Read Pages and screens (shop.example - GA4): 3 rows, 2026-03-01 to 2026-03-02.')
        ->and($result['output'])->toContain('Imported 2 days (2026-03-01 to 2026-03-02), 10 rows from Google Analytics into shop.example.')
        ->and(importedRows($this->dbPath))->toBe([
            // 1 March: 8 visitors in 10 sessions, so each session counts 0.8
            ['site' => 'shop.example', 'date' => '2026-03-01', 'kind' => 'channel', 'key' => 'Direct', 'views' => 0, 'visitors' => 5],
            ['site' => 'shop.example', 'date' => '2026-03-01', 'kind' => 'channel', 'key' => 'Organic search', 'views' => 0, 'visitors' => 3],
            ['site' => 'shop.example', 'date' => '2026-03-01', 'kind' => 'day', 'key' => '', 'views' => 14, 'visitors' => 8],
            ['site' => 'shop.example', 'date' => '2026-03-01', 'kind' => 'path', 'key' => '/', 'views' => 10, 'visitors' => 6],
            ['site' => 'shop.example', 'date' => '2026-03-01', 'kind' => 'path', 'key' => '/about', 'views' => 4, 'visitors' => 3],
            ['site' => 'shop.example', 'date' => '2026-03-01', 'kind' => 'referrer', 'key' => 'Facebook', 'views' => 0, 'visitors' => 1],
            ['site' => 'shop.example', 'date' => '2026-03-01', 'kind' => 'referrer', 'key' => 'Google', 'views' => 0, 'visitors' => 2],
            ['site' => 'shop.example', 'date' => '2026-03-02', 'kind' => 'channel', 'key' => 'Direct', 'views' => 0, 'visitors' => 4],
            ['site' => 'shop.example', 'date' => '2026-03-02', 'kind' => 'day', 'key' => '', 'views' => 5, 'visitors' => 4],
            ['site' => 'shop.example', 'date' => '2026-03-02', 'kind' => 'path', 'key' => '/', 'views' => 5, 'visitors' => 4],
        ]);
});

it('reads GA4\'s exports as files too, and says what a missing sources or channels report leaves out', function () {
    $r = gaReports();
    file_put_contents($this->tmpDir . '/pages.csv', $r['pages']);
    file_put_contents($this->tmpDir . '/users.csv', $r['users']);
    $result = runCli($this->tmpDir, 'import', [$this->tmpDir . '/pages.csv', $this->tmpDir . '/users.csv', '--site=shop.example']);
    expect($result['exit'])->toBe(0)
        ->and($result['output'])->toContain('Read Pages and screens (shop.example - GA4): 3 rows, 2026-03-01 to 2026-03-02.')
        ->and($result['output'])->toContain('Note: Without Traffic acquisition, the history has no channels.')
        ->and($result['output'])->toContain('Note: Without Traffic acquisition with Session source as its first column, the history has no sources.');
});

it('stops without Pages and screens or User acquisition, which hold the days\' totals', function () {
    $r = gaReports();
    $noUsers = runCli($this->tmpDir, 'import', ['-', '--site=shop.example'], $r['pages'] . $r['channels']);
    expect($noUsers['exit'])->toBe(1)
        ->and($noUsers['output'])->toEndWith('User acquisition is missing, which holds the visitors of each day: download it too (Acquisition > User acquisition, with Date as secondary dimension). Nothing was imported.');
    $noPages = runCli($this->tmpDir, 'import', ['-', '--site=shop.example'], $r['users']);
    expect($noPages['exit'])->toBe(1)
        ->and($noPages['output'])->toEndWith('Pages and screens is missing, which holds the pageviews of each day: download it too (Engagement > Pages and screens, with Date as secondary dimension). Nothing was imported.');
});

it('stops when the reports cover different periods, as when GA4 went back to its default between them', function () {
    $r = gaReports();
    $short = gaExport('Användarförvärv', ['Primär kanalgrupp för användarens första interaktion (Standardkanalgrupp),Datum,Totalt antal användare', 'Direct,20260302,4'], '20260302');
    $result = runCli($this->tmpDir, 'import', ['-', '--site=shop.example'], $r['pages'] . $short);
    expect($result['exit'])->toBe(1)
        ->and($result['output'])->toEndWith('The reports cover different periods: Pages and screens 2026-03-01 to 2026-03-02, User acquisition 2026-03-02 to 2026-03-02. GA4 goes back to its default period when the next report is opened: set the same period on each and download them again. Nothing was imported.');
});

it('stops when the reports come from different GA4 properties', function () {
    $r = gaReports();
    $other = gaExport('Användarförvärv', ['Primär kanalgrupp för användarens första interaktion (Standardkanalgrupp),Datum,Totalt antal användare', 'Direct,20260301,5'], '20260301', 'blog.example - GA4');
    $result = runCli($this->tmpDir, 'import', ['-', '--site=shop.example'], $r['pages'] . $other);
    expect($result['exit'])->toBe(1)
        ->and($result['output'])->toEndWith('The reports come from different GA4 properties: Pages and screens from shop.example - GA4, User acquisition from blog.example - GA4. Nothing was imported.');
});

it('counts a page row without a path, (other) or (not set), in the day\'s pageviews but not among the pages', function () {
    $r = gaReports();
    $pages = gaExport('Sidor och skärmar: Sidsökväg och skärmklass', [
        'Sidsökväg och skärmklass,Datum,Visningar,Aktiva användare',
        '/,20260301,10,6', '(other),20260301,3,2', '(not set),20260302,1,1', '/,20260302,5,4',
    ]);
    $result = runCli($this->tmpDir, 'import', ['-', '--site=shop.example'], $pages . $r['users']);
    $rows = importedRows($this->dbPath);
    expect($result['exit'])->toBe(0)
        ->and($result['output'])->toContain('Note: 2 rows of Pages and screens have no page path ((other), (not set)): their views count in the days\' pageviews, not among the pages.')
        ->and(array_values(array_filter($rows, fn ($r) => $r['kind'] === 'day'))[0]['views'])->toBe(13)
        ->and(array_column(array_filter($rows, fn ($r) => $r['kind'] === 'path'), 'key'))->toBe(['/', '/']);
});

it('says what to do when a GA4 export lacks Date, is not a report Puls reads, or comes twice', function () {
    $noDate = gaExport('Sidor och skärmar', ['Sidsökväg och skärmklass,Visningar,Aktiva användare', '/,10,6']);
    expect(runCli($this->tmpDir, 'import', ['-', '--site=shop.example'], $noDate)['output'])
        ->toBe("stdin has no Date column. In the report, add Date as secondary dimension (the + by the table's first column) and download it again. Nothing was imported.");

    $events = gaExport('Händelser', ['Händelsenamn,Datum,Antal händelser', 'click,20260301,3']);
    expect(runCli($this->tmpDir, 'import', ['-', '--site=shop.example'], $events)['output'])
        ->toContain('its first column, "händelsenamn", is not one of the reports Puls reads');

    $pages = gaReports()['pages'];
    expect(runCli($this->tmpDir, 'import', ['-', '--site=shop.example'], $pages . $pages)['output'])
        ->toEndWith('Pages and screens came twice: give each report once. Nothing was imported.')
        // Stopped before the database was opened
        ->and((new PDO('sqlite:' . $this->dbPath))->query("SELECT COUNT(*) FROM sqlite_master WHERE name = 'imported'")->fetchColumn())->toBe(0);
});

it('says how to get the page paths when Pages and screens lists titles, and which row of which report it cannot read', function () {
    $titles = gaExport('Sidor och skärmar: Sidrubrik och skärmklass', ['Sidrubrik och skärmklass,Datum,Visningar,Aktiva användare', 'Home,20260301,10,6']);
    expect(runCli($this->tmpDir, 'import', ['-', '--site=shop.example'], $titles)['output'])
        ->toBe('stdin lists pages by their title. In Pages and screens, pick Page path and screen class in the drop-down on the table\'s first column, and download it again. Nothing was imported.');

    $medium = gaExport('Traffic acquisition: Session source / medium', ['Session source / medium,Date,Sessions', 'google / organic,20260301,3']);
    expect(runCli($this->tmpDir, 'import', ['-', '--site=shop.example'], $medium)['output'])
        ->toBe('stdin lists sources with their medium. In Traffic acquisition, pick Session source (not Session source / medium) in the drop-down on the table\'s first column, and download it again. Nothing was imported.');

    // A stray text after the last export joins its table: the row is shown, and the report named
    $r = gaReports();
    $stray = runCli($this->tmpDir, 'import', ['-', '--site=shop.example'], $r['pages'] . $r['users'] . "\r\nsome notes/of mine");
    expect($stray['output'])->toEndWith('stdin (Användarförvärv), line 14: the date is not written as 20240301, in "some notes/of mine". Nothing was imported.');
});

it('says when what came is not a GA4 export, rather than asking for a source', function () {
    expect(runCli($this->tmpDir, 'import', ['-', '--site=shop.example'], "just some text\nand more\n")['output'])
        ->toBe('stdin is not one of GA4\'s report exports, which start with "# ---". For Puls\'s own CSV, add --source=<tool>, as --source=Matomo. Nothing was imported.')
        ->and(runCli($this->tmpDir, 'import', ['-', '--site=shop.example'], '')['output'])
        ->toBe('Nothing came on stdin. Nothing was imported.');
});

it('says when the columns are separated by semicolons', function () {
    $result = importCsv($this->tmpDir, "date;kind;key;views;visitors\n2026-03-01;day;;10;6\n");
    expect($result['output'])->toBe('The columns are separated by semicolons, as a spreadsheet saves them in some languages: separate them with commas. Nothing was imported.');
});

it('refuses a site Puls has not seen, which is most often a misspelt one, unless --new', function () {
    $typo = importCsv($this->tmpDir, "date,kind,key,views,visitors\n2026-03-01,day,,10,6\n", ['--site=shop.exmaple', '--source=Matomo']);
    expect($typo['exit'])->toBe(1)
        ->and($typo['output'])->toBe("No visits yet from shop.exmaple. Did you mean shop.example?\n  Check the name: `php puls sites:list` shows the sites Puls has seen.\n  Or add --new to import its history before its first visit.")
        ->and(importedRows($this->dbPath))->toBe([]);

    $new = importCsv($this->tmpDir, "date,kind,key,views,visitors\n2026-03-01,day,,10,6\n", ['--site=new.example', '--source=Matomo', '--new']);
    expect($new['exit'])->toBe(0)
        ->and(array_column(importedRows($this->dbPath), 'site'))->toBe(['new.example']);
});

it('says when an import replaces the last', function () {
    importCsv($this->tmpDir, "date,kind,key,views,visitors\n2026-03-01,day,,10,6\n");
    $again = importCsv($this->tmpDir, "date,kind,key,views,visitors\n2026-03-01,day,,10,6\n");
    expect($again['output'])->toMatch('/^Replaced the Google Analytics history imported \d{4}-\d{2}-\d{2} \(2026-03-01 to 2026-03-01\)\.$/m');
});

it('refuses to merge two sites that both have imported history, before changing anything', function () {
    importCsv($this->tmpDir, "date,kind,key,views,visitors\n2026-03-01,day,,10,6\n");
    $db = new PDO('sqlite:' . $this->dbPath);
    $db->prepare('INSERT INTO pageviews (site, path, visitor_hash, created_at) VALUES (?, ?, ?, ?)')->execute(['store.example', '/', 'hash-2', '2026-03-10 10:00:00']);
    importCsv($this->tmpDir, "date,kind,key,views,visitors\n2026-03-01,day,,7,5\n", ['--site=store.example', '--source=Matomo']);

    $result = runCli($this->tmpDir, 'sites:rename', ['shop.example', 'store.example', '--merge']);
    expect($result['exit'])->toBe(1)
        ->and($result['output'])->toBe("Both shop.example and store.example have imported history. Take one out first: php puls import:remove <site>.")
        ->and($db->query("SELECT COUNT(*) FROM pageviews WHERE site = 'shop.example'")->fetchColumn())->toBe(1);
});

it('names sources and GA4\'s channels as Puls and the Data API tool do', function () {
    $pairs = function (string $file, string $function) {
        preg_match('/function ' . $function . '\(.*?\$map = \[(.*?)\];/s', file_get_contents(__DIR__ . '/../../' . $file), $m);
        preg_match_all("/'([^']+)'\\s*=>\\s*'([^']+)'/", $m[1], $p, PREG_SET_ORDER);
        return array_column($p, 2, 1);
    };
    $constant = function (string $file, string $name) {
        preg_match('/const ' . $name . ' = \[(.*?)\];/s', file_get_contents(__DIR__ . '/../../' . $file), $m);
        preg_match_all("/'([^']+)'\\s*=>\\s*'([^']+)'/", $m[1], $p, PREG_SET_ORDER);
        return array_column($p, 2, 1);
    };
    expect($pairs('puls', 'importSourceName'))->toBe($pairs('public/index.php', 'normalize_referrer'))->not->toBeEmpty()
        ->and($constant('puls', 'GA_CHANNELS'))->toBe($constant('tools/ga4-export.php', 'CHANNELS'))->not->toBeEmpty()
        ->and($constant('puls', 'GA_ENGINES'))->toBe($constant('tools/ga4-export.php', 'ENGINES'));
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
