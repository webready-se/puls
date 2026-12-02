<?php
/**
 * What tools/ga4-export.php (the Data API) and tools/ga4-csv.php (the reports' own CSV exports)
 * share: how Google Analytics 4's values become the ones Puls keeps.
 */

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
