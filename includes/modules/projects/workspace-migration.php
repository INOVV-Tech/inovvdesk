<?php
/** Upgrade existing project tables to the same schema the installer creates. */
function project_workspace_migrate(PDO $pdo): void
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
}
