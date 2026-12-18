<?php
// R02: static guards for low findings L1 (quick-log rollback), L3 (api_error code 0), L2 (chunked report id list).
$root = dirname(__DIR__);
$ticket = file_get_contents($root . '/includes/api/ticket-handler.php');
$project = file_get_contents($root . '/includes/api/project-handler.php');
$report = file_get_contents($root . '/includes/modules/reports/report-query.php');
$failures = [];

// L1: api_quick_log_time rolls back on any Throwable and only maps DomainException to an API error.
$start = strpos($ticket, 'function api_quick_log_time()');
$body = substr($ticket, $start, strpos($ticket, "\nfunction ", $start + 10) - $start);
if (!preg_match('/catch \(Throwable \$e\) \{\s*if \(\$pdo->inTransaction\(\)\) \$pdo->rollBack\(\);\s*if \(!\$e instanceof DomainException\) throw \$e;/', $body)) {
    $failures[] = 'L1: api_quick_log_time must roll back on any Throwable and rethrow non-domain errors';
}

// L3: a DomainException without an explicit code must not reach http_response_code(0).
if (preg_match('/api_error\(\$\w+->getMessage\(\), \$\w+->getCode\(\)\)/', $project)) {
    $failures[] = 'L3: project-handler.php passes a raw getCode() to api_error';
}

// L2: the ticket id list is chunked, not passed as one unbounded IN list.
if (strpos($report, 'array_chunk(') === false) {
    $failures[] = 'L2: report_query_time_entries must chunk the ticket id list';
}

if ($failures) {
    fwrite(STDERR, implode(PHP_EOL, $failures) . PHP_EOL);
    exit(1);
}
echo "rem-r02 contract ok\n";
