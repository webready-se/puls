<?php

/**
 * Tests for backup: a checked, compressed copy of the database, for a nightly job that can copy
 * the folder off the server.
 */

require_once __DIR__ . '/../Support/helpers.php';

beforeEach(function () {
    $this->tmpDir = sys_get_temp_dir() . '/puls_backup_test_' . uniqid();
    mkdir($this->tmpDir);
    $this->dbPath = $this->tmpDir . '/test.sqlite';
    $this->dir = $this->tmpDir . '/elsewhere';
    file_put_contents($this->tmpDir . '/users.json', '{}');
    $db = createCliTestDb($this->dbPath);
    $db->prepare('INSERT INTO pageviews (site, path, visitor_hash) VALUES (?, ?, ?)')->execute(['shop.example', '/', 'hash-1']);
});

afterEach(function () {
    exec('rm -rf ' . escapeshellarg($this->tmpDir));
});

/**
 * backupDatabase() in a process of its own, with the disk's space made up: each read of the free
 * space takes the next figure in $free, and the last one stays
 */
function backupWithSpace(string $tmpDir, string $dir, array $free, float|false $total): array
{
    $wrapper = $tmpDir . '/space.php';
    file_put_contents($wrapper, "<?php\n"
        . "\$_ENV['DB_PATH'] = " . var_export($tmpDir . '/test.sqlite', true) . ";\n"
        . "\$_ENV['USERS_FILE'] = " . var_export($tmpDir . '/users.json', true) . ";\n"
        . "\$argv = ['puls', 'help'];\n\$argc = 2;\n"
        . "ob_start();\nrequire " . var_export(realpath(__DIR__ . '/../../puls'), true) . ";\nob_end_clean();\n"
        . "\$free = " . var_export($free, true) . ";\n"
        . "\$space = function () use (&\$free) { return [count(\$free) > 1 ? array_shift(\$free) : \$free[0], " . var_export($total, true) . "]; };\n"
        . "\$db = new PDO('sqlite:' . \$_ENV['DB_PATH']);\n"
        . "\$db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);\n"
        . "try { \$path = backupDatabase(\$db, " . var_export($dir, true) . ", 7, null, \$space)['path']; echo 'Backed up to ', \$path; }\n"
        . "catch (RuntimeException \$e) { echo \$e->getMessage(); }\n");
    exec('php ' . escapeshellarg($wrapper) . ' 2>&1', $output);
    return ['output' => implode("\n", $output), 'files' => array_values(array_diff(scandir($dir) ?: [], ['.', '..', '.lock']))];
}

/** A compressed backup unpacked next to it, to open */
function unpackBackup(string $path): PDO
{
    $copy = dirname($path, 2) . '/unpacked.sqlite';
    copy("compress.zlib://$path", $copy);
    return new PDO('sqlite:' . $copy);
}

it('writes a checked, compressed copy of the database that only its owner can read', function () {
    $result = runCli($this->tmpDir, 'backup', [$this->dir]);
    $files = glob("{$this->dir}/puls-*");

    expect($result['exit'])->toBe(0)
        ->and($files)->toHaveCount(1)
        ->and(basename($files[0]))->toMatch('/^puls-\d{4}-\d{2}-\d{2}-\d{6}\.sqlite\.gz$/')
        ->and($result['output'])->toContain('Backed up to ' . $files[0])
        ->and($result['output'])->toMatch('/\(\d+ (bytes|KB) compressed from \d+ KB, checked\)\.$/')
        ->and((int) unpackBackup($files[0])->query('SELECT COUNT(*) FROM pageviews')->fetchColumn())->toBe(1)
        ->and(fileperms($files[0]) & 0777)->toBe(0600)
        ->and(fileperms($this->dir) & 0777)->toBe(0700);
});

it('leaves the day\'s salt out of the copy, so its hashes cannot be computed again from it', function () {
    $db = new PDO('sqlite:' . $this->dbPath);
    $db->exec('CREATE TABLE salts (date TEXT PRIMARY KEY, salt TEXT NOT NULL)');
    $db->prepare('INSERT INTO salts (date, salt) VALUES (?, ?)')->execute([date('Y-m-d'), str_repeat('5a17', 16)]);

    $result = runCli($this->tmpDir, 'backup', [$this->dir]);
    $file = glob("{$this->dir}/puls-*")[0];
    $copy = unpackBackup($file);

    expect($result['exit'])->toBe(0)
        ->and((int) $copy->query('SELECT COUNT(*) FROM salts')->fetchColumn())->toBe(0)
        ->and(file_get_contents(dirname($file, 2) . '/unpacked.sqlite'))->not->toContain(str_repeat('5a17', 16))
        ->and((int) $copy->query('SELECT COUNT(*) FROM pageviews')->fetchColumn())->toBe(1)
        ->and($db->query('SELECT salt FROM salts')->fetchColumn())->toBe(str_repeat('5a17', 16));
});

it('never says it backed up when two runs start in the same second and no backup is there', function () {
    $wrapper = $this->tmpDir . '/backup.php';
    file_put_contents($wrapper, "<?php\n"
        . "\$_ENV['DB_PATH'] = " . var_export($this->dbPath, true) . ";\n"
        . "\$_ENV['USERS_FILE'] = " . var_export($this->tmpDir . '/users.json', true) . ";\n"
        . "\$argv = ['puls', 'backup', " . var_export($this->dir, true) . ", '--keep=50'];\n"
        . "\$argc = count(\$argv);\n"
        . "require " . var_export(realpath(__DIR__ . '/../../puls'), true) . ";\n");

    $runs = [];
    for ($round = 0; $round < 4; $round++) {
        usleep((int) ((1 - fmod(microtime(true), 1)) * 1e6) + 10000);
        $procs = [];
        foreach ([0, 1] as $i) {
            $procs[$i] = proc_open(['php', $wrapper], [1 => ['pipe', 'w'], 2 => ['redirect', 1]], $pipes[$i]);
        }
        foreach ($procs as $i => $proc) {
            $output = stream_get_contents($pipes[$i][1]);
            fclose($pipes[$i][1]);
            $runs[] = ['exit' => proc_close($proc), 'output' => trim($output)];
        }
    }

    $backedUp = 0;
    foreach ($runs as $run) {
        if ($run['exit'] !== 0) continue;
        $backedUp++;
        preg_match('/^Backed up to (\S+) /', $run['output'], $m);
        expect($run['output'])->not->toContain('Warning')
            ->and($m)->not->toBeEmpty()
            ->and(file_exists($m[1]) ? filesize($m[1]) : 0)->toBeGreaterThan(0)
            ->and((int) unpackBackup($m[1])->query('SELECT COUNT(*) FROM pageviews')->fetchColumn())->toBe(1);
    }
    expect($backedUp)->toBeGreaterThanOrEqual(4);
});

it('writes to backups next to the database without a folder', function () {
    $result = runCli($this->tmpDir, 'backup');

    expect($result['exit'])->toBe(0)
        ->and(glob("{$this->tmpDir}/backups/puls-*.sqlite.gz"))->toHaveCount(1);
});

it('leaves nothing half written behind for a job that copies the folder', function () {
    runCli($this->tmpDir, 'backup', [$this->dir]);

    // .lock stays, empty, for the next run to take turns on
    expect(array_values(array_diff(scandir($this->dir), ['.', '..', '.lock'])))->toHaveCount(1);
});

it('keeps the newest backups, compressed or not, and leaves other files alone', function () {
    mkdir($this->dir, 0700, true);
    touch("{$this->dir}/puls-2026-10-01-030000.sqlite");
    touch("{$this->dir}/puls-2026-10-02-030000.sqlite");
    touch("{$this->dir}/puls-2026-10-03-030000.sqlite.gz");
    touch("{$this->dir}/notes.txt");

    $result = runCli($this->tmpDir, 'backup', [$this->dir, '--keep=2']);
    $left = array_map('basename', glob("{$this->dir}/*"));

    expect($result['exit'])->toBe(0)
        ->and($result['output'])->toContain('Removed 2 older backups, kept the newest 2.')
        ->and($left)->toContain('puls-2026-10-03-030000.sqlite.gz', 'notes.txt')
        ->and($left)->not->toContain('puls-2026-10-01-030000.sqlite', 'puls-2026-10-02-030000.sqlite')
        ->and(glob("{$this->dir}/puls-*"))->toHaveCount(2);
});

it('removes what a backup that was stopped left behind, once it is a day old', function () {
    mkdir($this->dir, 0700, true);
    touch("{$this->dir}/.puls-2026-10-01-030000.sqlite", time() - 90000);
    touch("{$this->dir}/.puls-2026-10-01-030000.sqlite.gz", time() - 90000);
    touch("{$this->dir}/.puls-2026-10-02-030000.sqlite");

    runCli($this->tmpDir, 'backup', [$this->dir]);

    expect(file_exists("{$this->dir}/.puls-2026-10-01-030000.sqlite"))->toBeFalse()
        ->and(file_exists("{$this->dir}/.puls-2026-10-01-030000.sqlite.gz"))->toBeFalse()
        ->and(file_exists("{$this->dir}/.puls-2026-10-02-030000.sqlite"))->toBeTrue();
});

it('stops before a copy that would leave less than 1 GB free, and keeps the older backups', function () {
    mkdir($this->dir, 0700, true);
    touch("{$this->dir}/puls-2026-10-01-030000.sqlite.gz");

    // 900 MB free on a 100 GB disk: the copy fits, but would take the disk under 1 GB free
    $result = backupWithSpace($this->tmpDir, $this->dir, [900 * 1048576], 100e9);

    expect($result['output'])->toStartWith('Not enough disk space to back up: the copy needs about ')
        ->and($result['output'])->toContain('and 900 MB is free, but a backup leaves 1 GB free for everything else on the disk.')
        ->and($result['output'])->toContain('Nothing was written and older backups were kept.')
        // 1 GB to keep, less the 900 MB free, plus the copy of a few KB
        ->and($result['output'])->toMatch('/Free at least 124(\.\d)? MB, or back up to a folder on another disk with php puls backup <dir> and point any job that copies backups off the server at that folder\.$/')
        ->and($result['files'])->toBe(['puls-2026-10-01-030000.sqlite.gz']);
});

it('leaves a twentieth of a disk smaller than 20 GB free', function () {
    // 600 MB free on a 10 GB disk: a twentieth is 500 MB, so the copy fits
    $fits = backupWithSpace($this->tmpDir, $this->dir, [600 * 1048576], 10 * 1073741824);
    // 400 MB free on the same disk does not (another folder, since both run in the same second)
    $short = backupWithSpace($this->tmpDir, $this->tmpDir . '/other', [400 * 1048576], 10 * 1073741824);

    expect($fits['output'])->toStartWith('Backed up to ')
        ->and($fits['files'])->toHaveCount(1)
        ->and($short['output'])->toContain('but a backup leaves 512 MB free for everything else on the disk.')
        ->and($short['files'])->toBe([]);
});

it('stops compressing when the disk would fill, and removes the copy', function () {
    mkdir($this->dir, 0700, true);
    touch("{$this->dir}/puls-2026-10-01-030000.sqlite.gz");

    // Room for the copy, and then something else on the disk takes the space
    $result = backupWithSpace($this->tmpDir, $this->dir, [50e9, 700 * 1048576], 100e9);

    expect($result['output'])->toStartWith('Not enough disk space to compress the backup: it stopped with 700 MB free, as a backup leaves 1 GB for everything else on the disk, '
            . 'and the compressed file can grow to ')
        ->and($result['output'])->toMatch('/grow to (\d+) KB, the size of the copy\. The copy was removed and older backups were kept\. Free up to \1 KB more, or back up to a folder on another disk /')
        ->and($result['files'])->toBe(['puls-2026-10-01-030000.sqlite.gz']);
});

it('stops compressing a megabyte before the reserve, so the disk never goes under it', function () {
    // 1 GB and half a megabyte free on a 100 GB disk: the next megabyte could take it under 1 GB
    $result = backupWithSpace($this->tmpDir, $this->dir, [50e9, 1073741824 + 524288], 100e9);

    expect($result['output'])->toStartWith('Not enough disk space to compress the backup: it stopped with 1 GB free,');
});

it('writes sizes the way people read them, in the next unit once one rounds up to it', function () {
    $wrapper = $this->tmpDir . '/sizes.php';
    file_put_contents($wrapper, "<?php\n\$argv = ['puls', 'help'];\n\$argc = 2;\nob_start();\nrequire " . var_export(realpath(__DIR__ . '/../../puls'), true) . ";\nob_end_clean();\n"
        . "echo implode(' | ', array_map('bytesText', [512, 1048575, 5 * 1048576, 1073741823, 2576980378]));\n");
    exec('php ' . escapeshellarg($wrapper) . ' 2>&1', $output);

    expect(implode("\n", $output))->toBe('512 bytes | 1 MB | 5 MB | 1 GB | 2.4 GB');
});

it('backs up where the disk does not say how much space it has', function () {
    $result = backupWithSpace($this->tmpDir, $this->dir, [false], false);

    expect($result['output'])->toStartWith('Backed up to ')
        ->and($result['files'])->toHaveCount(1);
});

it('says so when it cannot write the backup', function () {
    touch($this->dir);

    $result = runCli($this->tmpDir, 'backup', [$this->dir]);

    expect($result['exit'])->toBe(1)
        ->and($result['output'])->toBe("Cannot write backups to {$this->dir}.");
});

it('says so when there is no database yet, and writes nothing', function () {
    unlink($this->dbPath);

    $result = runCli($this->tmpDir, 'backup', [$this->dir]);

    expect($result['exit'])->toBe(1)
        ->and($result['output'])->toBe('No database found. Start tracking to create it.')
        ->and(file_exists($this->dir))->toBeFalse()
        ->and(file_exists($this->dbPath))->toBeFalse();
});
