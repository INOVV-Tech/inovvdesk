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

/**
 * Card-only entries have no ticket (LEFT JOIN). Project rows are scoped by their own board and front only (contract I5,
 * UC-8): completion moves rows of every front to one ticket, so the ticket's front must neither widen nor narrow them.
 */
function project_time_scope_sql(string $entry, string $ticket, ?array $reader): string
{
    $project_row = project_origin_schema_available('ticket_time_entries') ? "$entry.audience='project_internal' OR " : '';
    return "($ticket.id IS NULL OR $project_row" . project_origin_scope_sql('tickets', $ticket, $reader) . ') AND '
        . project_origin_scope_sql('ticket_time_entries', $entry, $reader);
}

/**
 * The single support-scope predicate for time readers (contract v1 4.2; semantics of the staff report's
 * permissions ticket_scope rule). Admins and non-staff readers get no extra predicate: non-staff readers are
 * limited to support rows and to caller-attested ticket or company ids by the reader itself.
 */
function project_time_ticket_scope_sql(string $entry, string $ticket, ?array $reader, array &$params): string
{
    if (($reader['role'] ?? '') !== 'agent') {
        return '1=1';
    }
    $user_id = (int) ($reader['id'] ?? 0);
    $permissions = function_exists('get_user_permissions') ? (get_user_permissions($user_id) ?? []) : [];
    $scope = (string) ($permissions['ticket_scope'] ?? 'own');
    if ($scope === 'all') {
        return '1=1';
    }
    $open = "$ticket.id IS NULL OR " . (project_origin_schema_available('tickets') ? "$ticket.audience='project_internal' OR $entry.audience='project_internal' OR " : '');
    $organizations = $scope === 'organization' && function_exists('get_user_organization_ids')
        ? array_map('intval', get_user_organization_ids($user_id)) : [];
    if ($organizations) {
        array_push($params, ...$organizations);
        return "($open$ticket.organization_id IN (" . implode(',', array_fill(0, count($organizations), '?')) . '))';
    }
    $params[] = $user_id;
    return "($open$entry.user_id = ?)";
}
