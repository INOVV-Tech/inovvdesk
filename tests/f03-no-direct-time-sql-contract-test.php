<?php
// F03-T10: F03 aggregators read time only through the canonical reader (time_ledger_query/time_ledger_totals).
// Files migrated by later F03 tasks are added to $clean as they move off direct ticket_time_entries SQL.
$root = dirname(__DIR__);
$clean = [
    'includes/modules/projects/project-hierarchy-time.php',
    'includes/modules/projects/project-permissions.php',
    'includes/modules/projects/project-workspace.php',
    'includes/modules/projects/project-boards.php',
];
foreach ($clean as $file) {
    $source = file_get_contents($root . '/' . $file);
    if ($source === false) {
        fwrite(STDERR, 'Missing file: ' . $file . PHP_EOL);
        exit(1);
    }
    // Comments may name the table; code may not.
    $code = '';
    foreach (token_get_all($source) as $token) {
        if (!is_array($token) || !in_array($token[0], [T_COMMENT, T_DOC_COMMENT], true)) {
            $code .= is_array($token) ? $token[1] : $token;
        }
    }
    if (stripos($code, 'ticket_time_entries') !== false) {
        fwrite(STDERR, 'Direct ticket_time_entries SQL in ' . $file . PHP_EOL);
        exit(1);
    }
}
$service = file_get_contents($root . '/includes/modules/projects/project-hierarchy-time.php');
if (!str_contains($service, 'time_ledger_totals(')) {
    fwrite(STDERR, 'The hierarchy service must use time_ledger_totals.' . PHP_EOL);
    exit(1);
}
echo "F03 no direct time SQL contract OK\n";
