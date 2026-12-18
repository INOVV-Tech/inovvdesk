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
