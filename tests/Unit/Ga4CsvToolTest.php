<?php

/**
 * tools/ga4-csv.php: GA4's own report exports (with Date as secondary dimension) as the CSV that
 * php puls import reads. The exports here are made up, in the shape GA4 writes them.
 */

function gaExport(string $dir, string $name, string $title, array $lines): string
{
    $file = "{$dir}/{$name}";
    file_put_contents($file, "\u{FEFF}# ----------------------------------------\r\n# {$title}\r\n# Konto: Example\r\n# Egendom: shop.example\r\n# ----------------------------------------\r\n# \r\n# Alla användare\r\n# Startdatum: 20260301\r\n# Slutdatum: 20260302\r\n" . implode("\r\n", $lines));
    return $file;
}

// The CSV (stdout), or with $notes the progress and warnings (stderr)
function runGaCsv(array $files, bool $notes = true): array
{
    $tool = realpath(__DIR__ . '/../../tools/ga4-csv.php');
    exec('php ' . escapeshellarg($tool) . ' ' . implode(' ', array_map('escapeshellarg', $files)) . ($notes ? ' 2>&1 >/dev/null' : ' 2>/dev/null'), $output, $exit);
    return ['exit' => $exit, 'output' => $output];
}

beforeEach(function () {
    $this->dir = sys_get_temp_dir() . '/puls-ga4csv-' . uniqid();
    mkdir($this->dir);
});

afterEach(function () {
    exec('rm -rf ' . escapeshellarg($this->dir));
});

it('turns the four reports into days, pages, channels and sources, scaling sessions to the day\'s visitors', function () {
    $files = [
        gaExport($this->dir, 'pages.csv', 'Sidor och skärmar: Sidsökväg och skärmklass', [
            'Sidsökväg och skärmklass,Datum,Visningar,Aktiva användare,Visningar per aktiv användare',
            '/,20260301,10,6,1.6', '/about/,20260301,4,3,1.3', '/,20260302,5,4,1.25',
        ]),
        gaExport($this->dir, 'users.csv', 'Användarförvärv', [
            'Primär kanalgrupp för användarens första interaktion (Standardkanalgrupp),Datum,Totalt antal användare,Nya användare',
            'Direct,20260301,5,5', 'Organic Search,20260301,3,3', 'Direct,20260302,4,4',
        ]),
        gaExport($this->dir, 'channels.csv', 'Trafikförvärv', [
            'Primär kanalgrupp för session (Standardkanalgrupp),Datum,Sessioner,Engagerade sessioner',
            'Direct,20260301,6,2', 'Organic Search,20260301,4,2', 'Direct,20260302,4,1',
        ]),
        // An export made in English
        gaExport($this->dir, 'sources.csv', 'Traffic acquisition: Session source', [
            'Session source,Date,Sessions,Engaged sessions',
            '(direct),20260301,6,2', 'google,20260301,3,2', 'm.facebook.com,20260301,1,0', '(direct),20260302,4,1',
        ]),
    ];

    $result = runGaCsv($files, false);
    $csv = $result['output'];
    // 1 March: 8 visitors in 10 sessions, so each session counts 0.8
    expect($result['exit'])->toBe(0)
        ->and($csv)->toBe([
            'date,kind,key,views,visitors',
            '2026-03-01,day,,14,8',
            '2026-03-02,day,,5,4',
            '2026-03-01,path,/,10,6',
            '2026-03-01,path,/about/,4,3',
            '2026-03-02,path,/,5,4',
            '2026-03-01,channel,Direct,0,5',
            '2026-03-01,channel,"Organic search",0,3',
            '2026-03-02,channel,Direct,0,4',
            '2026-03-01,referrer,Google,0,2',
            '2026-03-01,referrer,Facebook,0,1',
        ]);
});

it('says what to do when Date is missing or the report is not one it reads', function () {
    $noDate = gaExport($this->dir, 'no-date.csv', 'Sidor och skärmar', ['Sidsökväg och skärmklass,Visningar,Aktiva användare', '/,10,6']);
    expect(runGaCsv([$noDate])['output'][0])->toContain('has no Date column. In the report, add Date as secondary dimension');

    $other = gaExport($this->dir, 'events.csv', 'Händelser', ['Händelsenamn,Datum,Antal händelser', 'click,20260301,3']);
    $result = runGaCsv([$other]);
    expect($result['exit'])->toBe(1)
        ->and($result['output'][0])->toContain('its first column, "händelsenamn", is not one of the reports this reads');
});

it('notes what is missing when only the pages are given', function () {
    $pages = gaExport($this->dir, 'pages.csv', 'Pages and screens', ['Page path and screen class,Date,Views,Active users', '/,20260301,10,6']);
    expect(implode("\n", runGaCsv([$pages])['output']))->toContain('Note: without User acquisition, the history has no visitors per day');
});
