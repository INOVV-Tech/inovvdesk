<?php
/** Reading historical work never depends on the pilot switch or the card's current front. */
function project_origin_reader(): ?array
{
    return function_exists('current_user') ? current_user() : null;
}

/** Cache only confirmed columns. A metadata error must never relax a reader's scope. */
function project_origin_schema_available(string $table): bool
{
    static $available = [];
    if (!isset($available[$table]) && function_exists('get_db')) {
        $statement = get_db()->prepare("SELECT 1 FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME='audience'");
        $statement->execute([$table]);
        if ($statement->fetchColumn()) {
            $available[$table] = true;
        }
    }
    return isset($available[$table]);
}

/** Table and alias are supplied by the calling query, never by the request. Null is a public reader. */
function project_origin_scope_sql(string $table, string $alias, ?array $reader): string
{
    if (!project_origin_schema_available($table)) {
        return '1=1'; // Legacy schema has no project-origin rows.
    }
    $support = "$alias.audience='support'";
    if (!in_array($reader['role'] ?? '', ['admin', 'agent'], true)) {
        return $support;
    }
    $board = project_board_scope_sql('origin_board', $reader);
    $front = project_front_scope_sql('origin_board.id', "$alias.front_id_at_entry", $reader);
    return "($support OR ($alias.audience='project_internal' AND EXISTS
        (SELECT 1 FROM project_boards origin_board WHERE origin_board.id=$alias.project_id AND $board AND $front)))";
}

function project_time_scope_sql(string $entry, string $ticket, ?array $reader): string
{
    return project_origin_scope_sql('tickets', $ticket, $reader) . ' AND '
        . project_origin_scope_sql('ticket_time_entries', $entry, $reader);
}
