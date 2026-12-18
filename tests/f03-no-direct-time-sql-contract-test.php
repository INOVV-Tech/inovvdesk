<?php
// F03-T10: F03 aggregators read time only through the canonical reader (time_ledger_query/time_ledger_totals).
// Files migrated by later F03 tasks are added to $clean as they move off direct ticket_time_entries SQL.
$root = dirname(__DIR__);
$clean = [
    'includes/modules/projects/project-hierarchy-time.php',
    'includes/modules/projects/project-permissions.php',
    'includes/modules/projects/project-workspace.php',
    'includes/modules/projects/project-boards.php',
    'includes/components/project-period.php',
    'includes/dashboard-functions.php',
    'includes/modules/team/team-users.php',
    'pages/admin/organizations.php',
    'includes/modules/app/dashboard-compat.php',
    'includes/modules/work/time-activity-summary.php',
    'includes/modules/reports/report-query.php',
];
// Allowlist (F03 plan section 7 "Unchanged" and contract R5): id enrichment of the entry source, and the
// customer (client reader) work-page reads, which only ever see support rows of their visible tickets.
$allowed = [
    'includes/modules/projects/project-hierarchy-time.php' => ['time_entries_source_by_id'],
    // M2 guards: authorization-independent existence checks (not aggregation) that must see every entry of the hierarchy.
    'includes/modules/projects/project-workspace.php' => ['project_hierarchy_has_time', 'project_hierarchy_org_repair'],
    'includes/modules/work/time-activity-summary.php' => ['time_activity_visible_ticket_totals', 'time_activity_visible_ticket_entries'],
    'includes/modules/reports/report-query.php' => ['report_query_entry_rows'],
];
$strip_functions = static function (string $source, array $names): string {
    foreach ($names as $name) {
        $start = strpos($source, 'function ' . $name . '(');
        if ($start === false) {
            fwrite(STDERR, 'Allowlisted function missing: ' . $name . PHP_EOL);
            exit(1);
        }
        $end = strpos($source, "\n}\n", $start);
        $source = substr($source, 0, $start) . substr($source, $end + 3);
    }
    return $source;
};
foreach ($clean as $file) {
    $source = file_get_contents($root . '/' . $file);
    if ($source === false) {
        fwrite(STDERR, 'Missing file: ' . $file . PHP_EOL);
        exit(1);
    }
    $source = $strip_functions($source, $allowed[$file] ?? []);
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
// PA-F03-1: the report no longer carries its own copy of the ticket_scope rule.
if (str_contains(file_get_contents($root . '/includes/modules/reports/report-query.php'), 'ticket_scope')) {
    fwrite(STDERR, 'report-query.php must take ticket_scope from the reader.' . PHP_EOL);
    exit(1);
}
echo "F03 no direct time SQL contract OK\n";
