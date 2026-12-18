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
