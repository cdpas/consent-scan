<?php
// consent-scan consent log for PHP hosting (PHP 7.3 or later, no database).
// "consentLog": { "php": true } in consent.config.json adds this file to each build.
// Open it in a browser to see whether it can save. Details: README.md in this folder.

ini_set('display_errors', '0'); // a host that forbids a folder makes PHP print warnings

// Other sites that may send records here, for example ['https://shop.example.com']. The site it is on always may.
const ALLOWED_ORIGINS = [];

// Folder for the records. Empty: "consent-log-<name of the web root>" next to the web root
// or, if the host does not allow that, "consent-log" next to this file.
const LOG_DIR = '';

// Files older than this many months are deleted. 0 keeps everything.
const KEEP_MONTHS = 36;

// Only for a site behind a CDN: the header with the visitor's address, such as 'CF-Connecting-IP' for Cloudflare.
// Without it all visitors of the CDN would share one limit.
const IP_HEADER = '';

const MAX_BODY = 4096;
const MAX_PER_VISITOR = 30;    // records from one address...
const VISITOR_SECONDS = 600;   // ...in this time
const MAX_VISITORS = 5000;     // addresses in this time
const MAX_PER_DAY = 5000000;   // bytes per day (over 10,000 records), so that nobody can fill the disk

// The files are .php files that stop at their first line, so opening one in a browser shows nothing.
const FIRST_LINE = "<?php http_response_code(404); __halt_compiler();\n";

function finish(int $status, string $message = ''): void
{
    http_response_code($status);
    header('Content-Type: text/plain; charset=utf-8');
    header('X-Content-Type-Options: nosniff');
    header('X-Robots-Tag: noindex');
    header('Cache-Control: no-store');
    echo $message;
    exit;
}

function logFolder(): ?string
{
    $root = rtrim($_SERVER['DOCUMENT_ROOT'] ?? '', '/\\');
    $folders = LOG_DIR !== '' ? [LOG_DIR] : [$root === '' ? '' : dirname($root) . '/consent-log-' . basename($root), __DIR__ . '/consent-log'];
    foreach (array_filter($folders) as $folder) {
        if (!is_dir($folder) && @mkdir($folder, 0700, true)) {
            @file_put_contents($folder . '/.htaccess', "Require all denied\n"); // a second lock, for Apache
        }
        if (is_dir($folder) && is_writable($folder)) return $folder;
    }
    return null;
}

/** Stops other websites. A program can claim any origin: the limits below are for those. */
function allowedOrigin(): bool
{
    // Pages with a "no-referrer" policy send "Origin: null", so ask the browser's own label first.
    if (($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'same-origin') return true;
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    if (in_array($origin, ALLOWED_ORIGINS, true)) return true;
    $host = $_SERVER['HTTP_HOST'] ?? '';
    // Old browsers that send neither: the address of the page.
    if ($origin === '' && !isset($_SERVER['HTTP_SEC_FETCH_SITE'])) {
        $page = parse_url($_SERVER['HTTP_REFERER'] ?? '') ?: [];
        $origin = ($page['scheme'] ?? '') . '://' . ($page['host'] ?? '') . (isset($page['port']) ? ':' . $page['port'] : '');
    }
    return $host !== '' && ($origin === "https://$host" || $origin === "http://$host");
}

function visitorAddress(): string
{
    $address = $_SERVER['REMOTE_ADDR'] ?? '';
    if (IP_HEADER !== '') {
        $address = $_SERVER['HTTP_' . strtoupper(str_replace('-', '_', IP_HEADER))] ?? $address;
    } elseif ($address === ($_SERVER['SERVER_ADDR'] ?? '') || !filter_var($address, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
        // A proxy on the host itself. It adds the address it saw at the end; anything before that can be made up.
        $hops = explode(',', $_SERVER['HTTP_X_FORWARDED_FOR'] ?? '');
        $address = trim(end($hops)) ?: $address;
    }
    $bytes = @inet_pton($address);
    if ($bytes === false) return 'unknown';
    return strlen($bytes) === 16 ? substr($bytes, 0, 8) : $bytes; // one IPv6 connection has all addresses of its first half
}

/** The record with only the fields and forms that the banner sends, or null. */
function cleanRecord($record): ?array
{
    if (!is_array($record)) return null;
    $date = '/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/D';
    $forms = [
        'consentId' => '/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/D',
        'action' => '/^(first|change|renewed|signal)$/D',
        'acceptType' => '/^(all|necessary|custom)$/D',
        'accepted' => null,
        'rejected' => null,
        'consentTimestamp' => $date,
        'lastConsentTimestamp' => $date,
        'revision' => '/^\d{1,15}$/D',
        'bannerVersion' => '/^[0-9a-f]{12}$/D',
        'language' => '/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/D',
        'page' => '~^https?://[^\s\x00-\x1f<>"?#{}`\\\\]{1,1000}$~D',
    ];
    $clean = [];
    foreach ($forms as $field => $form) {
        $value = $record[$field] ?? null;
        if ($form === null) {
            if (!is_array($value) || count($value) > 10) return null;
            foreach ($value as $name) if (!is_string($name) || !preg_match('/^[a-z][a-z0-9-]{0,39}$/D', $name)) return null;
            $value = array_values($value);
        } elseif (!(is_string($value) || is_int($value)) || !preg_match($form, (string) $value)) {
            return null;
        }
        $clean[$field] = $value;
    }
    return $clean;
}

/** Counts this record. False when its address or the whole site has sent too many. */
function withinLimits(array &$limits, string $visitor, int $size): bool
{
    $now = time();
    $whole = is_string($limits['key'] ?? null) && is_int($limits['bytes'] ?? null) && is_array($limits['visitors'] ?? null);
    if (!$whole || ($limits['day'] ?? '') !== gmdate('Y-m-d')) {
        // A new day, or a damaged file. The key changes every day, so the marks below cannot follow anyone.
        $limits = ['day' => gmdate('Y-m-d'), 'key' => bin2hex(random_bytes(32)), 'bytes' => 0, 'visitors' => []];
    }
    $limits['visitors'] = array_filter($limits['visitors'], function ($v) use ($now) { return is_array($v) && count($v) === 2 && $v[0] > $now - VISITOR_SECONDS; });
    $mark = substr(hash_hmac('sha256', $visitor, $limits['key']), 0, 32);
    [$since, $count] = $limits['visitors'][$mark] ?? [$now, 0];
    if ($count >= MAX_PER_VISITOR) return false;
    if ($count === 0 && count($limits['visitors']) >= MAX_VISITORS) return false;
    if ($limits['bytes'] + $size > MAX_PER_DAY) return false;
    $limits['visitors'][$mark] = [$since, $count + 1];
    $limits['bytes'] += $size;
    return true;
}

function deleteOldFiles(string $folder): void
{
    if (KEEP_MONTHS < 1) return;
    $oldest = gmdate('Y-m', gmmktime(0, 0, 0, (int) gmdate('n') - KEEP_MONTHS, 1));
    foreach (glob($folder . '/consent-????-??.php') ?: [] as $file) {
        if (substr(basename($file), 8, 7) < $oldest) @unlink($file);
    }
}

umask(0077); // the files are for this account only

$method = $_SERVER['REQUEST_METHOD'] ?? '';
if ($method === 'GET') {
    logFolder() === null
        ? finish(500, 'The consent log cannot save: PHP may not write here. Set LOG_DIR to a folder it can write to.')
        : finish(200, 'The consent log is ready.');
}
if ($method !== 'POST') finish(405);
if (!allowedOrigin()) finish(403);

$body = (string) file_get_contents('php://input', false, null, 0, MAX_BODY + 1);
if (strlen($body) > MAX_BODY) finish(413);
$record = cleanRecord(json_decode($body, true, 4));
if ($record === null) finish(400);
$line = json_encode($record + ['receivedAt' => gmdate('Y-m-d\TH:i:s\Z')], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . "\n";

// One request at a time from here: the lock on the limits also protects the records.
$folder = logFolder();
$state = $folder === null ? false : @fopen($folder . '/limits.php', 'c+b');
if ($state === false || !flock($state, LOCK_EX)) {
    error_log('consent-log.php: cannot write to its folder');
    finish(500);
}
$limits = json_decode((string) substr((string) stream_get_contents($state), strlen(FIRST_LINE)), true);
if (!is_array($limits)) $limits = [];
if (!withinLimits($limits, visitorAddress(), strlen($line))) finish(429);
rewind($state);
ftruncate($state, 0);
$text = FIRST_LINE . json_encode($limits);
if (@fwrite($state, $text) !== strlen($text) || !fflush($state)) { // no record without its limit
    error_log('consent-log.php: cannot write limits.php');
    finish(500);
}

$file = $folder . '/consent-' . gmdate('Y-m') . '.php';
if (!is_file($file)) {
    // Complete first, then in place: a full disk must not leave a file without its protecting first line.
    $draft = $folder . '/new.php';
    if (@file_put_contents($draft, FIRST_LINE) !== strlen(FIRST_LINE) || !@rename($draft, $file)) {
        error_log('consent-log.php: cannot start the file of this month');
        finish(500);
    }
    deleteOldFiles($folder);
}
$size = filesize($file);
$saved = @file_put_contents($file, $line, FILE_APPEND) === strlen($line);
if (!$saved && ($half = @fopen($file, 'r+b'))) ftruncate($half, $size); // a full disk: no half records
if (!$saved) error_log('consent-log.php: cannot write the record');
finish($saved ? 204 : 500);
