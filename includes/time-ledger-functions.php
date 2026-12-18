<?php
/**
 * Canonical time ledger (wave 01, F01). See planning CANONICAL_TIME_CONTRACT v1 and docs/PROJECTS_MODULE.md.
 * One ticket_time_entries row is one interval of work, counted once; its id never changes.
 */

/**
 * Integrity probe for health checks and tests. Every V* count must be 0.
 * V1 support shape, V3 project shape (I1); V2 dangling card (I2); V4/V5 ticket and card agree (I3).
 * legacy_d2 counts pre-F01 support rows recorded on internal tickets: valid support rows, reported only.
 */
function time_entry_origin_violations(): array
{
    $count = static fn(string $where, string $join = '') => (int) (db_fetch_one(
        "SELECT COUNT(*) AS total FROM ticket_time_entries e $join WHERE $where")['total'] ?? 0);
    return [
        'V1' => $count("e.audience='support' AND (e.project_card_id IS NOT NULL OR e.ticket_id IS NULL)"),
        'V2' => $count('e.project_card_id IS NOT NULL AND c.id IS NULL', 'LEFT JOIN project_cards c ON c.id=e.project_card_id'),
        'V3' => $count("e.audience='project_internal' AND (e.project_card_id IS NULL OR e.project_id IS NULL OR NOT (c.board_id <=> e.project_id))",
            'LEFT JOIN project_cards c ON c.id=e.project_card_id'),
        'V4' => $count("e.audience='project_internal' AND t.audience='project_internal' AND NOT (t.project_card_id <=> e.project_card_id)",
            'JOIN tickets t ON t.id=e.ticket_id'),
        'V5' => $count("e.audience='project_internal' AND t.audience='support' AND NOT EXISTS
            (SELECT 1 FROM project_card_ticket_links l WHERE l.card_id=e.project_card_id AND l.ticket_id=e.ticket_id)",
            'JOIN tickets t ON t.id=e.ticket_id'),
        'legacy_d2' => $count("e.audience='support' AND t.audience='project_internal'", 'JOIN tickets t ON t.id=e.ticket_id'),
    ];
}

/** No derivable or valid origin for the requested time entry (HTTP 409). */
final class TimeOriginRequired extends DomainException {}

/** Default billable rate: the ticket rate chain, or for card-only rows the board company's chain. */
function time_entry_billable_rate(?int $ticket_id, ?int $project_id, int $user_id): float
{
    if ($ticket_id) {
        return get_ticket_effective_billable_rate($ticket_id, $user_id);
    }
    $board = $project_id ? db_fetch_one('SELECT organization_id FROM project_boards WHERE id=?', [$project_id]) : null;
    return get_ticket_effective_billable_rate(['id' => 0, 'organization_id' => (int) ($board['organization_id'] ?? 0)], $user_id);
}

/**
 * The single INSERT path into ticket_time_entries (contract v1 section 5).
 * $origin: null derives it from the ticket; ['audience'=>'support']; or ['audience'=>'project_internal','project_card_id'=>id].
 * Card origin takes board S then card X locks inside the caller's transaction, or its own.
 */
function time_entry_write(array $actor, ?int $ticket_id, int $user_id, array $data, ?array $origin = null): int
{
    $unknown = array_diff(array_keys($data), ['started_at', 'ended_at', 'duration_minutes', 'summary', 'is_billable',
        'billable_rate', 'cost_rate', 'source', 'comment_id']);
    if ($unknown) {
        throw new InvalidArgumentException('Unknown time entry field: ' . implode(', ', $unknown));
    }
    $minutes = $data['duration_minutes'] ?? 0;
    $source = $data['source'] ?? 'manual';
    if (!is_string($data['started_at'] ?? null) || $data['started_at'] === '' || !is_numeric($minutes) || (int) $minutes < 0
        || !in_array($source, ['timer', 'manual', 'ai'], true)) {
        throw new InvalidArgumentException('Invalid time entry.');
    }
    $card_origin = $origin !== null && ($origin['audience'] ?? null) === 'project_internal';
    if ($origin !== null && $origin !== ['audience' => 'support'] && !($card_origin && count($origin) === 2
        && is_int($origin['project_card_id'] ?? null) && $origin['project_card_id'] > 0)) {
        throw new InvalidArgumentException('Invalid time entry origin.');
    }
    if ($ticket_id === null && ($origin === null || ($card_origin && ($data['ended_at'] ?? null) === null))) {
        throw new InvalidArgumentException('Time without a ticket must be a closed interval on a card.');
    }
    $pdo = get_db();
    $own = !$pdo->inTransaction();
    if ($own) $pdo->beginTransaction();
    try {
        $ticket = $ticket_id === null ? null : db_fetch_one('SELECT * FROM tickets WHERE id=?', [$ticket_id]);
        if ($ticket_id !== null && !$ticket) {
            throw new DomainException(t('Ticket not found.'), 404);
        }
        $internal = $ticket && ($ticket['audience'] ?? 'support') === 'project_internal';
        $required = static fn() => new TimeOriginRequired(t('Choose the task this time belongs to.'), 409);
        $card_id = $card_origin ? $origin['project_card_id'] : ($internal ? (int) $ticket['project_card_id'] : 0);
        if ($origin !== null && !$card_origin && (!$ticket || $internal)) throw $required();
        if ($origin === null && $internal && $card_id < 1) throw $required();
        $row = ['ticket_id' => $ticket_id, 'user_id' => $user_id, 'started_at' => $data['started_at'],
            'ended_at' => $data['ended_at'] ?? null, 'duration_minutes' => (int) $minutes, 'summary' => $data['summary'] ?? null,
            'is_billable' => array_key_exists('is_billable', $data) ? (int) (bool) $data['is_billable'] : 1,
            'is_manual' => $source === 'timer' ? 0 : 1, 'created_at' => date('Y-m-d H:i:s')];
        if (array_key_exists('comment_id', $data)) $row['comment_id'] = $data['comment_id'];
        if (array_key_exists('source', $data) && time_entry_source_column_exists()) $row['source'] = $source;
        if ($card_id) {
            $parent = db_fetch_one('SELECT board_id FROM project_cards WHERE id=?', [$card_id]);
            $board = $parent ? db_fetch_one('SELECT * FROM project_boards WHERE id=? LOCK IN SHARE MODE', [$parent['board_id']]) : null;
            $card = $board ? db_fetch_one('SELECT * FROM project_cards WHERE id=? AND board_id=? FOR UPDATE', [$card_id, $board['id']]) : null;
            if (!$card) {
                if (!$card_origin) throw $required();
                throw new DomainException(t('Card not found.'), 404);
            }
            if ($card_origin && $ticket && ($internal ? (int) $ticket['project_card_id'] !== $card_id
                : !db_fetch_one('SELECT 1 FROM project_card_ticket_links WHERE card_id=? AND ticket_id=?', [$card_id, $ticket_id]))) {
                throw $required();
            }
            if (!$card_origin && (int) $ticket['project_id'] !== (int) $board['id']) throw $required();
            $front = $card_origin ? $card['front_id'] : $ticket['front_id_at_entry'];
            $front = $front === null ? null : (int) $front;
            if (!project_can_read_front($board, (int) $front, $actor)) {
                throw new DomainException(t('Card not found.'), 404);
            }
            if (!$board['workspace_enabled'] || $board['is_archived'] || $card['is_archived'] || !can_view_time($actor)
                || !in_array(project_workspace_role($board, $actor), ['manager', 'contributor'], true)) {
                throw new DomainException(t('Access denied.'), 403);
            }
            $row += ['audience' => 'project_internal', 'project_card_id' => $card_id, 'project_id' => (int) $board['id'],
                'front_id_at_entry' => $front];
        } elseif (project_origin_schema_available('ticket_time_entries')) {
            $row['audience'] = 'support';
        }
        $rate = $data['billable_rate'] ?? null;
        $row['billable_rate'] = $rate !== null && $rate !== ''
            ? max(0, (float) $rate) : time_entry_billable_rate($ticket_id, $row['project_id'] ?? null, $user_id);
        $cost = (float) ($data['cost_rate'] ?? 0);
        if ($cost <= 0) {
            try {
                $cost = (float) (db_fetch_one('SELECT cost_rate FROM users WHERE id=?', [$user_id])['cost_rate'] ?? 0);
            } catch (PDOException $e) {
                $cost = 0.0; // Older installations without users.cost_rate keep the column default.
            }
        }
        if ($cost > 0) $row['cost_rate'] = $cost;
        $id = (int) db_insert('ticket_time_entries', $row);
        if ($id < 1) {
            throw new RuntimeException('Time entry insert failed.');
        }
        if ($own) $pdo->commit();
        return $id;
    } catch (Throwable $error) {
        if ($own && $pdo->inTransaction()) $pdo->rollBack();
        throw $error;
    }
}

/** Builds the authorized FROM/WHERE of the canonical reader. Unknown or malformed filters throw. */
function time_ledger_where(?array $reader, array $filter, array $query_keys): array
{
    $keys = ['project_ids', 'card_ids', 'ticket_ids', 'organization_ids', 'user_ids', 'audience', 'from', 'to',
        'started_from', 'started_before', 'include_unticketed', ...$query_keys];
    if ($unknown = array_diff(array_keys($filter), $keys)) {
        throw new InvalidArgumentException('Unknown time ledger filter: ' . implode(', ', $unknown));
    }
    $staff = in_array($reader['role'] ?? '', ['admin', 'agent'], true);
    if (!$staff) {
        if (!array_filter([$filter['ticket_ids'] ?? [], $filter['organization_ids'] ?? []])) {
            throw new InvalidArgumentException('A client time reader needs ticket_ids or organization_ids.');
        }
        $filter['audience'] = 'support';
    }
    $params = [];
    $organization = 'CASE WHEN e.project_id IS NOT NULL THEN b.organization_id ELSE t.organization_id END';
    $where = [project_time_scope_sql('e', 't', $reader), project_time_ticket_scope_sql('e', 't', $reader, $params)];
    $columns = ['project_ids' => 'e.project_id', 'card_ids' => 'e.project_card_id', 'ticket_ids' => 'e.ticket_id',
        'organization_ids' => $organization, 'user_ids' => 'e.user_id'];
    foreach ($columns as $key => $column) {
        if (!array_key_exists($key, $filter)) continue;
        $ids = $filter[$key];
        if (!is_array($ids)) throw new InvalidArgumentException("$key must be a list of ids.");
        $ids = array_map(static function ($id) use ($key): int {
            $value = is_int($id) || (is_string($id) && ctype_digit($id)) ? (int) $id : -1;
            if ($value < 0 || ($value === 0 && $key !== 'organization_ids')) throw new InvalidArgumentException("Invalid id in $key.");
            return $value;
        }, array_values($ids));
        if (!$ids) {
            $where[] = '1=0'; // An empty list never widens to "all".
            continue;
        }
        $positive = array_values(array_filter($ids));
        $parts = $positive ? ["$column IN (" . implode(',', array_fill(0, count($positive), '?')) . ')'] : [];
        array_push($params, ...$positive);
        if (count($positive) < count($ids)) $parts[] = "$column IS NULL";
        $where[] = '(' . implode(' OR ', $parts) . ')';
    }
    $audience = $filter['audience'] ?? null;
    if ($audience !== null) {
        if (!in_array($audience, ['support', 'project_internal'], true)) throw new InvalidArgumentException('Invalid audience.');
        $where[] = 'e.audience = ?';
        $params[] = $audience;
    }
    $moment = static function (string $key, string $format) use ($filter): ?string {
        if (!array_key_exists($key, $filter)) return null;
        $value = $filter[$key];
        $parsed = is_string($value) ? DateTimeImmutable::createFromFormat('!' . $format, $value) : false;
        if (!$parsed || $parsed->format($format) !== $value) throw new InvalidArgumentException("Invalid $key.");
        return $value;
    };
    $from = $moment('from', 'Y-m-d');
    $to = $moment('to', 'Y-m-d');
    $started_from = $moment('started_from', 'Y-m-d H:i:s');
    $started_before = $moment('started_before', 'Y-m-d H:i:s');
    if (($from !== null || $to !== null) && ($started_from !== null || $started_before !== null)) {
        throw new InvalidArgumentException('Use from/to or started_from/started_before, not both.');
    }
    if ($from !== null && $to !== null && $from > $to) throw new InvalidArgumentException('from is after to.');
    // Worked date is started_at as stored (naive application time): inclusive days, half-open datetimes.
    foreach ([[$from, 'e.started_at >= ?', ' 00:00:00'], [$started_from, 'e.started_at >= ?', ''],
        [$started_before, 'e.started_at < ?', '']] as [$value, $sql, $suffix]) {
        if ($value !== null) {
            $where[] = $sql;
            $params[] = $value . $suffix;
        }
    }
    if ($to !== null) {
        $where[] = 'e.started_at < DATE_ADD(?, INTERVAL 1 DAY)';
        $params[] = $to;
    }
    $unticketed = $filter['include_unticketed'] ?? true;
    if (!is_bool($unticketed)) throw new InvalidArgumentException('include_unticketed must be a boolean.');
    if (!$unticketed) $where[] = 'e.ticket_id IS NOT NULL';
    $sql = 'FROM ticket_time_entries e LEFT JOIN tickets t ON t.id=e.ticket_id LEFT JOIN project_boards b ON b.id=e.project_id
        WHERE ' . implode(' AND ', $where);
    return [$sql, $params, $organization];
}

/** Canonical time rows the reader may see (contract v1 4.3). $reader null = public/client reader. */
function time_ledger_query(?array $reader, array $filter): array
{
    [$from, $params, $organization] = time_ledger_where($reader, $filter, ['order', 'limit', 'offset', 'with_rates']);
    $order = $filter['order'] ?? 'asc';
    $rates = $filter['with_rates'] ?? false;
    if (!in_array($order, ['asc', 'desc'], true) || !is_bool($rates)) throw new InvalidArgumentException('Invalid order or with_rates.');
    $page = '';
    if (array_key_exists('limit', $filter) || array_key_exists('offset', $filter)) {
        $limit = $filter['limit'] ?? 10000;
        $offset = $filter['offset'] ?? 0;
        if (!is_int($limit) || $limit < 1 || $limit > 10000 || !is_int($offset) || $offset < 0) {
            throw new InvalidArgumentException('limit must be 1..10000 and offset at least 0.');
        }
        $page = " LIMIT $limit OFFSET $offset";
    }
    $duration = sql_timer_duration_minutes('e.');
    $rows = db_fetch_all("SELECT e.id, e.ticket_id, e.project_card_id, e.project_id, e.front_id_at_entry, e.audience,
        $organization AS organization_id, e.user_id, e.started_at, e.ended_at, DATE(e.started_at) AS worked_date,
        $duration AS duration_minutes, e.is_billable, e.is_manual, e.summary" . ($rates ? ', e.billable_rate, e.cost_rate' : '')
        . " $from ORDER BY e.started_at $order, e.id $order$page", $params);
    $int = static fn($value) => $value === null ? null : (int) $value;
    return array_map(static function (array $row) use ($int, $rates): array {
        foreach (['ticket_id', 'project_card_id', 'project_id', 'front_id_at_entry', 'organization_id'] as $key) $row[$key] = $int($row[$key]);
        foreach (['id', 'user_id', 'duration_minutes', 'is_billable', 'is_manual'] as $key) $row[$key] = (int) $row[$key];
        if ($rates) {
            $row['billable_rate'] = (float) $row['billable_rate'];
            $row['cost_rate'] = (float) $row['cost_rate'];
        }
        return $row;
    }, $rows);
}

/** Canonical totals (contract v1 4.4): Σ minutes over any grouping equals the ungrouped minutes. */
function time_ledger_totals(?array $reader, array $filter, array $group_by): array
{
    $groups = ['organization' => 'organization_id', 'project' => 'project_id', 'card' => 'project_card_id',
        'ticket' => 'ticket_id', 'user' => 'user_id', 'day' => 'worked_date', 'front' => 'front_id_at_entry'];
    if (!array_is_list($group_by) || count($group_by) !== count(array_unique($group_by, SORT_REGULAR))
        || array_diff($group_by, array_keys($groups))) {
        throw new InvalidArgumentException('Invalid time ledger grouping.');
    }
    [$from, $params, $organization] = time_ledger_where($reader, $filter, []);
    $expressions = ['organization_id' => $organization, 'project_id' => 'e.project_id', 'project_card_id' => 'e.project_card_id',
        'ticket_id' => 'e.ticket_id', 'user_id' => 'e.user_id', 'worked_date' => 'DATE(e.started_at)', 'front_id_at_entry' => 'e.front_id_at_entry'];
    $names = array_map(static fn($key) => $groups[$key], $group_by);
    $select = array_map(static fn($name) => $expressions[$name] . " AS $name", $names);
    $duration = sql_timer_duration_minutes('e.');
    $grouping = $names ? ' GROUP BY ' . implode(',', $names) . ' ORDER BY ' . implode(',', $names) : '';
    $rows = db_fetch_all('SELECT ' . implode(', ', [...$select, "COALESCE(SUM($duration),0) AS minutes",
        "COALESCE(SUM(CASE WHEN e.is_billable=1 THEN $duration ELSE 0 END),0) AS billable_minutes", 'COUNT(*) AS entries'])
        . " $from$grouping", $params);
    return array_map(static function (array $row) use ($names): array {
        foreach ($names as $name) {
            if ($name !== 'worked_date' && $row[$name] !== null) $row[$name] = (int) $row[$name];
        }
        foreach (['minutes', 'billable_minutes', 'entries'] as $key) $row[$key] = (int) $row[$key];
        return $row;
    }, $rows);
}
