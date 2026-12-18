<?php
// F03-T14: organization_executive_access in all three sinks (schema.sql, upgrade.php, runtime guard), identical DDL,
// and the upgrade step registered after F01's workspace migration with the hierarchy repair.
$root = dirname(__DIR__);
$fail = static function (string $message): void {
    fwrite(STDERR, $message . PHP_EOL);
    exit(1);
};
$schema = file_get_contents($root . '/includes/schema.sql');
$upgrade = file_get_contents($root . '/upgrade.php');
$permissions = file_get_contents($root . '/includes/modules/projects/project-permissions.php');

$ddl = static function (string $source, string $label) use ($fail): string {
    if (!preg_match('/CREATE TABLE IF NOT EXISTS organization_executive_access \((.*?)\) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci/s', $source, $m)) {
        $fail('organization_executive_access DDL missing in ' . $label);
    }
    return preg_replace('/\s+/', ' ', trim($m[1]));
};
$schema_ddl = $ddl($schema, 'schema.sql');
if ($schema_ddl !== $ddl($permissions, 'project-permissions.php')) {
    $fail('schema.sql and ensure_organization_executive_access_table() must create the same table.');
}
foreach (['PRIMARY KEY (organization_id, user_id)', 'INDEX idx_org_executive_user (user_id)',
    'CONSTRAINT fk_org_executive_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE',
    'CONSTRAINT fk_org_executive_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE'] as $part) {
    if (!str_contains($schema_ddl, $part)) $fail('schema.sql DDL lacks: ' . $part);
}
// The table is created after organizations and users in schema.sql.
if (strpos($schema, 'CREATE TABLE IF NOT EXISTS organization_executive_access') < strpos($schema, 'CREATE TABLE IF NOT EXISTS users')) {
    $fail('schema.sql must create organization_executive_access after users.');
}

$migrate = strpos($upgrade, 'project_workspace_migrate(get_db())');
$ensure = strpos($upgrade, 'ensure_organization_executive_access_table();');
$repair = strpos($upgrade, 'project_hierarchy_org_repair();');
if ($migrate === false || $ensure === false || $repair === false || !($migrate < $ensure && $ensure < $repair)) {
    $fail('upgrade.php must ensure the table and run the hierarchy repair after the F01 workspace migration.');
}
if (!str_contains($upgrade, "SHOW TABLES LIKE 'organization_executive_access'") || !str_contains($upgrade, "\$hierarchy_repair['conflicts']")) {
    $fail('upgrade.php must report creation only once and print hierarchy conflicts.');
}

// Readers never create the table (DDL commits open transactions).
$start = strpos($permissions, 'function project_executive_organization_ids(');
$end = strpos($permissions, "\n}\n", $start);
if ($start === false || str_contains(substr($permissions, $start, $end - $start), 'ensure_organization_executive_access_table')) {
    $fail('project_executive_organization_ids() must not create the table.');
}
echo "F03 executive access contract OK\n";
