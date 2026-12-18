<?php
/** Upgrade existing project tables to the same schema the installer creates. Returns upgrade warnings. */
function project_workspace_migrate(PDO $pdo): array
{
    $columns = [
        'project_boards' => [
            'workspace_enabled' => 'TINYINT(1) NOT NULL DEFAULT 0',
            'objective' => 'TEXT NULL',
            'manager_id' => 'INT NULL',
        ],
        'project_board_members' => ['project_role' => "ENUM('viewer','contributor','manager') NULL"],
        'project_lists' => ['is_done' => 'TINYINT(1) NOT NULL DEFAULT 0'],
        'project_cards' => ['front_id' => 'INT NULL', 'delivery_id' => 'INT NULL'],
    ];
    $origin = [
        'project_card_id' => 'INT NULL',
        'project_id' => 'INT NULL',
        'front_id_at_entry' => 'INT NULL',
        'audience' => "ENUM('support','project_internal') NOT NULL DEFAULT 'support'",
    ];
    $columns['tickets'] = $columns['ticket_time_entries'] = $origin;
    $known = $pdo->query("SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('project_boards','project_board_members','project_lists','project_cards','tickets','ticket_time_entries')")
        ->fetchAll(PDO::FETCH_GROUP | PDO::FETCH_COLUMN);
    if (!in_array('parent_board_id', $known['project_boards'] ?? [], true)) {
        try {
            $pdo->exec('ALTER TABLE project_boards ADD COLUMN parent_board_id INT NULL,
                ADD CONSTRAINT fk_project_parent FOREIGN KEY (parent_board_id) REFERENCES project_boards(id) ON DELETE RESTRICT');
        } catch (PDOException $error) {
            if ((int) ($error->errorInfo[1] ?? 0) !== 1060) throw $error;
        }
    }
    foreach ($columns as $table => $fields) {
        foreach ($fields as $field => $definition) {
            if (!in_array($field, $known[$table] ?? [], true)) {
                try {
                    $pdo->exec("ALTER TABLE $table ADD COLUMN $field $definition");
                } catch (PDOException $error) {
                    if ((int) ($error->errorInfo[1] ?? 0) !== 1060) {
                        throw $error;
                    }
                }
            }
        }
    }
    // Use the canonical installer DDL so fresh and upgraded projects share keys and defaults.
    if (!$pdo->query("SHOW INDEX FROM ticket_time_entries WHERE Key_name='idx_time_project_card'")->fetch()) {
        try {
            $pdo->exec('CREATE INDEX idx_time_project_card ON ticket_time_entries(project_card_id)');
        } catch (PDOException $error) {
            if ((int) ($error->errorInfo[1] ?? 0) !== 1061) throw $error;
        }
    }
    $schema = file_get_contents(dirname(__DIR__, 2) . '/schema.sql');
    preg_match_all('/^CREATE TABLE IF NOT EXISTS project_(?:fronts|front_members|deliveries|documents|blockers|card_ticket_links|card_operations|card_history) \(.*?^\) ENGINE=[^;]+;/ms', $schema, $statements);
    if (count($statements[0]) !== 8) {
        throw new RuntimeException('Project workspace schema is incomplete.');
    }
    foreach ($statements[0] as $statement) {
        $pdo->exec($statement);
    }
    $keys = $pdo->query("SELECT CONSTRAINT_NAME FROM information_schema.REFERENTIAL_CONSTRAINTS
        WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='project_cards'")->fetchAll(PDO::FETCH_COLUMN);
    foreach (['front'=>'fronts', 'delivery'=>'deliveries'] as $name => $table) {
        $key = "fk_card_{$name}_scope";
        if (!in_array($key, $keys, true)) {
            try {
                $pdo->exec("ALTER TABLE project_cards ADD CONSTRAINT $key FOREIGN KEY (board_id,{$name}_id) REFERENCES project_$table(board_id,id)");
            } catch (PDOException $error) {
                $existing = $pdo->prepare("SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS
                    WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='project_cards' AND CONSTRAINT_NAME=?");
                $existing->execute([$key]);
                if (!$existing->fetchColumn()) {
                    throw $error;
                }
            }
        }
    }
    return project_time_origin_migrate($pdo);
}

/** SQL for the ledger origin invariant I1 (contract section 1). Aliasless: valid in CHECK and in queries. */
const PROJECT_TIME_ORIGIN_SQL = "(audience='support' AND project_card_id IS NULL AND ticket_id IS NOT NULL)
    OR (audience='project_internal' AND project_card_id IS NOT NULL AND project_id IS NOT NULL)";

/** Engines whose CHECK constraints are enforced: MariaDB >= 10.2.1, MySQL >= 8.0.16. */
function project_time_check_enforced(PDO $pdo): bool
{
    $version = (string) $pdo->query('SELECT VERSION()')->fetchColumn();
    preg_match('/^\d+\.\d+\.\d+/', $version, $number);
    $number = $number[0] ?? '0.0.0';
    return stripos($version, 'mariadb') !== false ? version_compare($number, '10.2.1', '>=') : version_compare($number, '8.0.16', '>=');
}

/**
 * Expand-only, idempotent migration of the time ledger (F01-T03): card-only rows need a nullable ticket_id.
 * Never deletes or rewrites rows. Each step is guarded by information_schema and retried on the next run.
 */
function project_time_origin_migrate(PDO $pdo): array
{
    $scalar = static fn(string $sql) => $pdo->query($sql)->fetchColumn();
    $table = "TABLE_SCHEMA=DATABASE() AND TABLE_NAME='ticket_time_entries'";
    $constraint = "CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='ticket_time_entries' AND CONSTRAINT_NAME=";
    $pending = static function () use ($pdo, $scalar, $table, $constraint): array {
        $changes = $warnings = [];
        if ($scalar("SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE $table AND COLUMN_NAME='ticket_id'") === 'NO') {
            $changes[] = 'MODIFY ticket_id INT NULL';
        }
        if (!$scalar("SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE {$constraint}'chk_tte_origin'")) {
            $invalid = (int) $scalar('SELECT COUNT(*) FROM ticket_time_entries WHERE NOT (' . PROJECT_TIME_ORIGIN_SQL . ')');
            if (!project_time_check_enforced($pdo)) {
                $warnings[] = 'Time origin CHECK is not enforced by this database engine; the application writer and time_entry_origin_violations() guard the origin.';
            } elseif ($invalid > 0) {
                $warnings[] = "Time origin CHECK not added: $invalid time entries have an invalid origin.";
            } else {
                $changes[] = 'ADD CONSTRAINT chk_tte_origin CHECK (' . PROJECT_TIME_ORIGIN_SQL . ')';
            }
        }
        if (!$scalar("SELECT 1 FROM information_schema.STATISTICS WHERE $table AND INDEX_NAME='idx_time_project_started'")) {
            $changes[] = 'ADD INDEX idx_time_project_started (project_id, started_at)';
        }
        return [$changes, $warnings];
    };
    [$changes, $warnings] = $pending();
    if ($changes) {
        try {
            $pdo->exec('ALTER TABLE ticket_time_entries ' . implode(', ', $changes));
        } catch (PDOException $error) {
            if ($pending()[0]) throw $error; // A concurrent run may have converged first.
        }
    }
    $fk = static fn() => $scalar("SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE {$constraint}'fk_tte_project_card'");
    if (!$fk()) {
        $dangling = (int) $scalar('SELECT COUNT(*) FROM ticket_time_entries e LEFT JOIN project_cards c ON c.id=e.project_card_id
            WHERE e.project_card_id IS NOT NULL AND c.id IS NULL');
        if ($dangling > 0) {
            $warnings[] = "Time card foreign key not added: $dangling time entries reference missing project cards.";
        } else {
            try {
                $pdo->exec('ALTER TABLE ticket_time_entries ADD CONSTRAINT fk_tte_project_card
                    FOREIGN KEY (project_card_id) REFERENCES project_cards(id) ON DELETE RESTRICT');
            } catch (PDOException $error) {
                if (!$fk()) throw $error;
            }
        }
    }
    return $warnings;
}
