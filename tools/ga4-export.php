#!/usr/bin/env php
<?php
/**
 * A site's Google Analytics 4 history as the CSV that php puls import reads: per day the figures
 * Puls keeps (views and visitors per day, hour, page, source, campaign, channel, country, browser,
 * device and language), from the GA4 Data API. Not part of Puls itself: it runs once per site,
 * wherever the Google key is, such as a laptop, so the key never has to lie on the analytics server.
 *
 *   php tools/ga4-export.php --key=service-account.json --property=123456789 > history.csv
 *   php puls import history.csv --site=example.com --source="Google Analytics"
 *
 * Options: --from=YYYY-MM-DD (default: as far back as GA4 has data), --to=YYYY-MM-DD (default:
 * yesterday). The key is a Google Cloud service account's JSON key, with the Google Analytics Data
 * API turned on in its project and the account's address added as a Viewer on the GA4 property.
 * Needs PHP with curl and openssl. Progress and warnings go to stderr, the CSV to stdout. Without a
 * Google key, php puls import reads GA4's own report exports instead, with fewer kinds of rows.
 */

const GA_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const GA_DATA_API = 'https://analyticsdata.googleapis.com/v1beta';

// The reports, one per kind of row Puls keeps: dimensions after the date, then the metrics
const REPORTS = [
    'day'      => [[], ['screenPageViews', 'totalUsers']],
    'hour'     => [['hour'], ['screenPageViews']],
    'path'     => [['pagePath'], ['screenPageViews', 'totalUsers']],
    'referrer' => [['sessionSource'], ['totalUsers']],
    'utm'      => [['sessionManualSource', 'sessionManualMedium', 'sessionManualCampaignName', 'sessionManualTerm', 'sessionManualAdContent'], ['totalUsers']],
    'channel'  => [['sessionDefaultChannelGroup'], ['screenPageViews', 'totalUsers']],
    'country'  => [['countryId'], ['totalUsers']],
    'browser'  => [['browser'], ['screenPageViews']],
    'device'   => [['deviceCategory'], ['screenPageViews']],
    'language' => [['languageCode'], ['screenPageViews']],
];

// GA4's default channel groups as Puls's channels. Puls's Social is the big networks, so video and
// shopping are Referral; whatever else GA4 names is paid (Paid Search, Display, Cross-network ...).
// GA4 writes these names in English whatever the language of its interface
const CHANNELS = [
    'Direct' => 'Direct', 'Organic Search' => 'Organic search', 'Referral' => 'Referral', 'Organic Social' => 'Social',
    'AI Assistant' => 'AI', 'Email' => 'Campaign', 'Affiliates' => 'Campaign', 'SMS' => 'Campaign',
    'Mobile Push Notifications' => 'Campaign', 'Unassigned' => 'Campaign', 'Organic Video' => 'Referral', 'Organic Shopping' => 'Referral',
];
// The browsers Puls names (detect_browser): the rest are Other
const BROWSERS = [
    'Chrome' => 'Chrome', 'Samsung Internet' => 'Chrome', 'Android Webview' => 'Chrome', 'Safari' => 'Safari',
    'Safari (in-app)' => 'Safari', 'Edge' => 'Edge', 'Firefox' => 'Firefox', 'Opera' => 'Opera',
];
const DEVICES = ['desktop' => 'Desktop', 'mobile' => 'Mobile', 'tablet' => 'Tablet'];
// GA4 names organic search by the engine, Puls by its name
const ENGINES = ['google' => 'Google', 'bing' => 'Bing', 'duckduckgo' => 'DuckDuckGo', 'yahoo' => 'Yahoo'];
// What GA4 writes where a value is missing, and what its manual campaign fields fall back to
const NONE = ['', '(not set)', '(none)', '(direct)', '(organic)', '(referral)', '(other)'];

function fail(string $message): never
{
    fwrite(STDERR, $message . "\n");
    exit(1);
}

// Puls's own names for sources (Facebook for m.facebook.com, ChatGPT for chatgpt.com), read from
// public/index.php so the two never drift apart. That file routes when included, so the function
// alone is taken out of Puls's own source and defined here
$pulsSource = file_get_contents(__DIR__ . '/../public/index.php');
if (!preg_match('/^function normalize_referrer\(.*?^}\n/ms', $pulsSource, $fn)) fail('normalize_referrer() not found in public/index.php.');
eval($fn[0]);
unset($pulsSource, $fn);

/** A source as Puls names it, or null for none: the engine's name for organic search, else the site's */
function ga_source(string $value): ?string
{
    return in_array($value, NONE, true) ? null : (ENGINES[strtolower($value)] ?? normalize_referrer($value));
}

/** 20240301 as 2024-03-01 */
function ga_date(string $value): string
{
    return substr($value, 0, 4) . '-' . substr($value, 4, 2) . '-' . substr($value, 6, 2);
}

$options = [];
foreach (array_slice($argv, 1) as $arg) {
    if (!preg_match('/^--(key|property|from|to)=(.+)$/', $arg, $m)) fail("Unknown argument {$arg}. Usage: php tools/ga4-export.php --key=service-account.json --property=123456789 [--from=YYYY-MM-DD] [--to=YYYY-MM-DD] > history.csv");
    $options[$m[1]] = $m[2];
}
if (empty($options['key']) || empty($options['property'])) fail('Usage: php tools/ga4-export.php --key=service-account.json --property=123456789 [--from=YYYY-MM-DD] [--to=YYYY-MM-DD] > history.csv');
$property = preg_replace('#^properties/#', '', $options['property']);
if (!ctype_digit($property)) fail("--property is the GA4 property's number (Admin > Property details), not {$options['property']}.");
foreach (['from', 'to'] as $o) {
    if (isset($options[$o]) && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $options[$o])) fail("--{$o} is a date as 2024-03-01.");
}
if (!function_exists('curl_init') || !function_exists('openssl_sign')) fail('This needs PHP with the curl and openssl extensions.');

function base64url(string $data): string
{
    return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
}

function http_post(string $url, array $headers, string $body): array
{
    $ch = curl_init($url);
    curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $body, CURLOPT_HTTPHEADER => $headers, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 120, CURLOPT_USERAGENT => 'puls-ga4-export']);
    $response = curl_exec($ch);
    if ($response === false) fail('Could not reach ' . parse_url($url, PHP_URL_HOST) . ': ' . curl_error($ch));
    return [(int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE), json_decode((string) $response, true)];
}

/** An access token from the service account key (RFC 7523, Google's server-to-server OAuth) */
function access_token(string $keyFile): string
{
    if (!is_readable($keyFile)) fail("Cannot read {$keyFile}: give the path to the JSON key you downloaded.");
    $key = json_decode((string) file_get_contents($keyFile), true);
    if (($key['type'] ?? null) !== 'service_account' || empty($key['private_key']) || empty($key['client_email'])) {
        fail("{$keyFile} is not a service account key. In Google Cloud, open IAM > Service accounts, pick the account and add a JSON key under Keys.");
    }
    $now = time();
    $input = base64url(json_encode(['alg' => 'RS256', 'typ' => 'JWT'])) . '.' . base64url(json_encode([
        'iss' => $key['client_email'], 'scope' => GA_SCOPE, 'aud' => $key['token_uri'] ?? 'https://oauth2.googleapis.com/token', 'iat' => $now, 'exp' => $now + 3600,
    ], JSON_UNESCAPED_SLASHES));
    $privateKey = openssl_pkey_get_private($key['private_key']);
    if (!$privateKey || !openssl_sign($input, $signature, $privateKey, OPENSSL_ALGO_SHA256)) fail('The key could not sign a token: its private_key is not a valid RSA key.');
    [$status, $data] = http_post($key['token_uri'] ?? 'https://oauth2.googleapis.com/token', ['Content-Type: application/x-www-form-urlencoded'], http_build_query([
        'grant_type' => 'urn:ietf:params:oauth:grant-type:jwt-bearer', 'assertion' => $input . '.' . base64url($signature),
    ]));
    if ($status !== 200 || empty($data['access_token'])) fail("Google refused the key (HTTP {$status}): " . ($data['error_description'] ?? $data['error'] ?? 'no reason given'));
    fwrite(STDERR, "Signed in as {$key['client_email']}.\n");
    return $data['access_token'];
}

$token = access_token($options['key']);
$from = $options['from'] ?? '2015-08-14'; // the earliest day the Data API takes
$to = $options['to'] ?? 'yesterday';
$out = fopen('php://stdout', 'w');
fputcsv($out, ['date', 'kind', 'key', 'views', 'visitors'], ',', '"', '');

foreach (REPORTS as $kind => [$dimensions, $metrics]) {
    $rows = 0;
    $offset = 0;
    do {
        [$status, $data] = http_post(GA_DATA_API . "/properties/{$property}:runReport", ["Authorization: Bearer {$token}", 'Content-Type: application/json'], json_encode([
            'dateRanges' => [['startDate' => $from, 'endDate' => $to]],
            'dimensions' => array_map(fn ($n) => ['name' => $n], array_merge(['date'], $dimensions)),
            'metrics' => array_map(fn ($n) => ['name' => $n], $metrics),
            'limit' => 100000,
            'offset' => $offset,
        ]));
        if ($status !== 200) {
            $message = $data['error']['message'] ?? "HTTP {$status}";
            if ($status === 403 && str_contains($message, 'permission')) $message .= ' Add the service account\'s address as a Viewer on the property: GA4 Admin > Property access management.';
            fail("Google Analytics answered: {$message}");
        }
        if ($offset === 0 && !empty($data['metadata']['dataLossFromOtherRow'])) fwrite(STDERR, "Note: Google joined the rarest {$kind} values into (other), which is left out.\n");
        if ($offset === 0 && !empty($data['metadata']['subjectToThresholding'])) fwrite(STDERR, "Note: Google withheld some {$kind} rows for privacy (thresholding).\n");
        foreach ($data['rows'] ?? [] as $r) {
            $d = array_column($r['dimensionValues'], 'value');
            $m = array_map('intval', array_column($r['metricValues'], 'value'));
            $date = ga_date($d[0]);
            $views = in_array('screenPageViews', $metrics, true) ? $m[0] : 0;
            $visitors = in_array('totalUsers', $metrics, true) ? $m[count($m) - 1] : 0;
            $key = match ($kind) {
                'day' => '',
                'hour' => (string) (int) $d[1],
                'path' => $d[1],
                'referrer' => ga_source($d[1]),
                // GA4 fills the manual campaign fields from the referrer when there was no campaign
                // (google / organic / (organic)), so a row is a campaign only with a medium or a
                // campaign name of its own
                'utm' => (in_array($d[1], NONE, true) || (in_array($d[2], ['organic', 'referral', '(none)', '(not set)'], true) && in_array($d[3], NONE, true)))
                    ? null : json_encode(array_map(fn ($v) => in_array($v, NONE, true) ? null : $v, array_slice($d, 1, 5)), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                'channel' => CHANNELS[$d[1]] ?? 'Paid',
                'country' => preg_match('/^[A-Z]{2}$/', $d[1]) ? $d[1] : null,
                'browser' => BROWSERS[$d[1]] ?? 'Other',
                'device' => DEVICES[$d[1]] ?? 'Unknown',
                'language' => preg_match('/^([a-z]{2})\b/i', $d[1], $lang) ? strtolower($lang[1]) : '',
            };
            if ($key === null) continue;
            fputcsv($out, [$date, $kind, $key, $views, $visitors], ',', '"', '');
            $rows++;
        }
        $offset += 100000;
    } while ($offset < ($data['rowCount'] ?? 0));
    fwrite(STDERR, sprintf("%-9s %s rows\n", $kind, number_format($rows)));
}
