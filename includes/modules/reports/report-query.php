<?php
require_once __DIR__ . '/../projects/project-origin.php';
/**
 * Report query read model.
 */

function report_query_empty_result(): array
{
    return [
        'entries' => [],
        'totals' => report_totals_empty(),
        'by_org' => [],
        'by_agent' => [],
        'by_ticket' => [],
        'by_week' => [],
        'by_source' => [],
    ];
}

function report_query_tenant_ticket_filter(array &$params): string
{
    if (function_exists('tenant_sql_filter')) {
        return tenant_sql_filter('tickets', 't', $params);
    }

    if (function_exists('column_exists') && column_exists('tickets', 'tenant_id') && function_exists('current_tenant_id')) {
        $params[] = current_tenant_id();
        return ' AND t.tenant_id = ?';
    }

    return '';
}

function report_query_time_entries(array $filter_state, array $current_user, bool $tags_supported, int $rounding, array $ai_user_ids = [], int $ticket_chunk = 5000): array
{
    if (!function_exists('ticket_time_table_exists') || !ticket_time_table_exists()) {
        return report_query_empty_result();
    }

    $tab = (string) ($filter_state['tab'] ?? 'summary');
    if (in_array($tab, ['shared', 'rates'], true)) {
        return report_query_empty_result();
    }

    // Canonical reader (contract v1): it authorizes rows (board, front and ticket scope rules) and includes card-only work.
    $filter = ['order' => 'desc', 'limit' => 10000, 'include_unticketed' => true];
    if (!empty($filter_state['range_start']) && !empty($filter_state['range_end'])) {
        $filter += time_window_filter($filter_state['range_start'], $filter_state['range_end']);
    }
    $selected_orgs = array_values(array_unique(array_filter(array_map('intval', (array) ($filter_state['selected_orgs'] ?? [])),
        static fn (int $id): bool => $id >= 0)));
    if ($selected_orgs) {
        $filter['organization_ids'] = $selected_orgs; // 0 = no organization
    }
    $agent_ids = array_values(array_filter(array_map('intval', (array) ($filter_state['selected_agents'] ?? [])), static fn (int $id): bool => $id > 0));
    if ($agent_ids) {
        $filter['user_ids'] = $agent_ids;
    }
    $project_id = (int) ($filter_state['selected_project'] ?? 0);
    if ($project_id > 0) {
        $board = project_board_get($project_id);
        $filter['project_ids'] = $board ? project_hierarchy_board_ids($current_user, empty($board['parent_board_id']) ? 'project' : 'team', $project_id) : [];
    }
    // Ticket filters (tenant, tags) narrow to matching tickets, as the former JOIN did.
    $ticket_params = [];
    $ticket_where = report_query_tenant_ticket_filter($ticket_params);
    $selected_tags = (array) ($filter_state['selected_tags'] ?? []);
    if ($tags_supported && !empty($selected_tags)) {
        $tag_conditions = [];
        foreach ($selected_tags as $tag) {
            $tag_conditions[] = "FIND_IN_SET(?, REPLACE(IFNULL(t.tags, ''), ', ', ',')) > 0";
            $ticket_params[] = $tag;
        }
        $ticket_where .= ' AND (' . implode(' OR ', $tag_conditions) . ')';
    }
    // A ticket filter excludes card-only rows on purpose (no ticket, so no tenant or tags to match). The id list is queried
    // in chunks so it never nears the 65535 placeholder limit; chunk results are re-merged in the reader's order and cap.
    if ($ticket_where === '') {
        $ledger = time_ledger_query($current_user, $filter);
    } else {
        $ledger = [];
        $matching = array_map('intval', array_column(db_fetch_all("SELECT t.id FROM tickets t WHERE 1=1$ticket_where", $ticket_params), 'id'));
        foreach ($matching ? array_chunk($matching, max(1, $ticket_chunk)) : [] as $ids) {
            $ledger = array_merge($ledger, time_ledger_query($current_user, ['ticket_ids' => $ids] + $filter));
        }
        usort($ledger, static fn(array $a, array $b): int => [$b['started_at'], $b['id']] <=> [$a['started_at'], $a['id']]);
        $ledger = array_slice($ledger, 0, $filter['limit']);
    }
    $rows = report_query_entry_rows($ledger, $tags_supported);

    $entries = [];
    foreach ($rows as $row) {
        $entries[] = report_entry_enrich($row, $rounding);
    }

    return report_group_enriched_entries($entries, $ai_user_ids);
}

/**
 * Display and rate columns for reader rows, fetched by id (contract v1 R5 enrichment; the reader already
 * authorized each id). The company is the entry's effective company; card-only rows carry their card title.
 */
function report_query_entry_rows(array $ledger, bool $tags_supported): array
{
    if (!$ledger) {
        return [];
    }
    $ids = array_column($ledger, 'id');
    $ticket_tags_select = $tags_supported ? ', t.tags as ticket_tags' : ', NULL as ticket_tags';
    $ticket_custom_rate_select = (function_exists('column_exists') && column_exists('tickets', 'custom_billable_rate'))
        ? 't.custom_billable_rate as ticket_custom_billable_rate,'
        : 'NULL as ticket_custom_billable_rate,';
    $user_billable_rate_select = (function_exists('column_exists') && column_exists('users', 'billable_rate'))
        ? 'u.billable_rate as user_billable_rate,'
        : 'NULL as user_billable_rate,';
    $columns = array_column(db_fetch_all("SELECT tte.*,
                   t.title as ticket_title,
                   {$ticket_custom_rate_select}
                   t.status_id as ticket_status_id,
                   s.is_closed as ticket_is_closed,
                   s.name as ticket_status_name,
                   c.title as card_title,
                   u.first_name,
                   u.last_name,
                   {$user_billable_rate_select}
                   u.cost_rate as user_cost_rate
                   {$ticket_tags_select}
            FROM ticket_time_entries tte
            LEFT JOIN tickets t ON tte.ticket_id = t.id
            LEFT JOIN statuses s ON t.status_id = s.id
            LEFT JOIN project_cards c ON c.id = tte.project_card_id
            LEFT JOIN users u ON tte.user_id = u.id
            WHERE tte.id IN (" . implode(',', array_fill(0, count($ids), '?')) . ')', $ids), null, 'id');
    $organization_ids = array_values(array_unique(array_filter(array_column($ledger, 'organization_id'))));
    $organizations = $organization_ids ? array_column(db_fetch_all('SELECT id, name, billable_rate FROM organizations WHERE id IN ('
        . implode(',', array_fill(0, count($organization_ids), '?')) . ')', $organization_ids), null, 'id') : [];
    $rows = [];
    foreach ($ledger as $entry) {
        $row = $columns[$entry['id']] ?? null;
        if ($row === null) {
            continue;
        }
        $organization = $organizations[$entry['organization_id']] ?? null;
        $row['organization_id'] = $entry['organization_id'];
        $row['organization_name'] = $organization['name'] ?? null;
        $row['org_billable_rate'] = $organization['billable_rate'] ?? null;
        if ($row['ticket_id'] === null) {
            $row['ticket_title'] = t('Unticketed project work');
        }
        $rows[] = $row;
    }
    return $rows;
}
