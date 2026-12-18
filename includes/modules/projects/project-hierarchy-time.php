<?php
/**
 * Hierarchical hours (F03): team, project (root + teams) and company totals over the canonical
 * time reader (contract v1). This file never reads ticket_time_entries directly: the reader
 * authorizes every row, counts it once and includes card-only (unticketed) work.
 */
require_once dirname(__DIR__, 2) . '/time-ledger-functions.php';

/**
 * $period accepts only from/to (inclusive dates), started_from/started_before, user_ids and audience.
 * Returns minutes, billable_minutes and entries for the whole level, plus the reader's rows for $group_by
 * (one row when $group_by is empty). Company totals need the overview right (admin or authorized executive);
 * support rows there stay within the reader's ticket_scope and the company (contract 4.2, PA-F03-7).
 */
function project_hierarchy_time_totals(array $user, string $level, int $id, array $period, array $group_by = []): array
{
    if ($unknown = array_diff(array_keys($period), ['from', 'to', 'started_from', 'started_before', 'user_ids', 'audience'])) {
        throw new InvalidArgumentException('Unknown hierarchy period key: ' . implode(', ', $unknown));
    }
    if ($level === 'organization') {
        if (!project_can_view_organization_overview($id, $user)) {
            throw new DomainException(t('Access denied.'), 403);
        }
        $filter = ['organization_ids' => [$id]];
    } else {
        $filter = ['project_ids' => project_hierarchy_board_ids($user, $level, $id)];
    }
    $rows = time_ledger_totals($user, $filter + $period + ['include_unticketed' => true], $group_by);
    $total = ['minutes' => 0, 'billable_minutes' => 0, 'entries' => 0];
    foreach ($rows as $row) {
        foreach ($total as $key => $value) {
            $total[$key] = $value + $row[$key];
        }
    }
    return $total + ['rows' => $rows];
}

/** Inclusive period from period_start/period_end (Y-m-d); the current month by default. Null when invalid. */
function project_hierarchy_period(array $query): ?array
{
    $start = $query['period_start'] ?? date('Y-m-01');
    $end = $query['period_end'] ?? date('Y-m-t');
    foreach ([$start, $end] as $value) {
        $date = is_string($value) ? DateTimeImmutable::createFromFormat('!Y-m-d', $value) : false;
        if (!$date || $date->format('Y-m-d') !== $value) {
            return null;
        }
    }
    return $start <= $end ? ['from' => $start, 'to' => $end] : null;
}

/** Reader filter for an inclusive datetime window ('Y-m-d H:i:s' bounds, end second included). No bounds = all time. */
function time_window_filter(?string $start, ?string $end): array
{
    $filter = $start !== null && $start !== '' ? ['started_from' => $start] : [];
    if ($end !== null && $end !== '') {
        $filter['started_before'] = date('Y-m-d H:i:s', strtotime($end) + 1);
    }
    return $filter;
}

/**
 * Minutes per named window ([start, end] pairs) through the reader, card-only work included.
 * With $by_user each window maps user_id => minutes.
 */
function time_window_minutes(?array $reader, array $filter, array $windows, bool $by_user = false): array
{
    $result = [];
    foreach ($windows as $name => [$start, $end]) {
        $rows = time_ledger_totals($reader, $filter + time_window_filter($start, $end) + ['include_unticketed' => true], $by_user ? ['user'] : []);
        $result[$name] = $by_user ? array_map('intval', array_column($rows, 'minutes', 'user_id')) : (int) ($rows[0]['minutes'] ?? 0);
    }
    return $result;
}

/** Today, this week and this month as inclusive datetime windows. */
function time_calendar_windows(): array
{
    return [
        'today' => [date('Y-m-d 00:00:00'), date('Y-m-d 23:59:59')],
        'week' => [date('Y-m-d 00:00:00', strtotime('monday this week')), date('Y-m-d 23:59:59', strtotime('sunday this week'))],
        'month' => [date('Y-m-01 00:00:00'), date('Y-m-t 23:59:59')],
    ];
}

/**
 * Newest reader rows with the display fields the activity lists use: ticket title, hash, status and company,
 * or the card title for card-only work (no ticket yet). actual_minutes is the canonical duration.
 */
function time_entries_display(?array $reader, array $filter, ?int $limit): array
{
    $rows = time_ledger_query($reader, $filter + ['order' => 'desc', 'include_unticketed' => true] + ($limit !== null ? ['limit' => $limit] : []));
    $lookup = static function (string $sql, array $ids): array {
        $ids = array_values(array_unique(array_filter($ids)));
        return $ids ? array_column(db_fetch_all(sprintf($sql, implode(',', array_fill(0, count($ids), '?'))), $ids), null, 'id') : [];
    };
    $tickets = $lookup('SELECT t.id, t.title, t.hash, s.name AS status_name FROM tickets t LEFT JOIN statuses s ON s.id=t.status_id WHERE t.id IN (%s)',
        array_column($rows, 'ticket_id'));
    $cards = $lookup('SELECT id, title FROM project_cards WHERE id IN (%s)', array_column($rows, 'project_card_id'));
    $organizations = $lookup('SELECT id, name FROM organizations WHERE id IN (%s)', array_column($rows, 'organization_id'));
    $sources = time_entries_source_by_id(array_column($rows, 'id'));
    return array_map(static function (array $row) use ($tickets, $cards, $organizations, $sources): array {
        $ticket = $tickets[$row['ticket_id']] ?? null;
        return $row + [
            'actual_minutes' => $row['duration_minutes'],
            'ticket_title' => $ticket['title'] ?? ($cards[$row['project_card_id']]['title'] ?? ''),
            'ticket_hash' => $ticket['hash'] ?? null,
            'status_name' => $ticket['status_name'] ?? null,
            'organization_name' => $organizations[$row['organization_id']]['name'] ?? null,
            'source' => $sources[$row['id']] ?? 'manual',
        ];
    }, $rows);
}

/** Id enrichment allowed by contract v1 (R5): the reader does not return the entry source. */
function time_entries_source_by_id(array $ids): array
{
    $ids = array_values(array_unique(array_map('intval', $ids)));
    if (!$ids || !function_exists('time_entry_source_column_exists') || !time_entry_source_column_exists()) {
        return [];
    }
    return array_column(db_fetch_all('SELECT id, source FROM ticket_time_entries WHERE id IN ('
        . implode(',', array_fill(0, count($ids), '?')) . ')', $ids), 'source', 'id');
}

/** Minutes per organization (effective organization of each entry) for an inclusive datetime window; admin page. */
function organization_time_totals(?string $start, ?string $end): array
{
    $totals = [];
    foreach (time_ledger_totals(current_user(), time_window_filter($start, $end) + ['include_unticketed' => true], ['organization']) as $row) {
        if ($row['organization_id'] !== null) {
            $totals[$row['organization_id']] = $row['minutes'];
        }
    }
    return $totals;
}
