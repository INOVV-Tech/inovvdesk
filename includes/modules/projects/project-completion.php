<?php
final class ProjectCompletionRequired extends DomainException {}

/** Movement shares the board and card locks used by ticket and time confirmations. */
function project_movement_input(array $input): array
{
    $positive_id = static function ($value): int {
        $id = (is_int($value) || is_string($value)) ? filter_var($value, FILTER_VALIDATE_INT) : false;
        if (!$id || $id < 1) throw new DomainException(t('Invalid move'), 400);
        return $id;
    };
    $card = $positive_id($input['card_id'] ?? null);
    $destination = $positive_id($input['to_list_id'] ?? null);
    $order = $input['order'] ?? [];
    $reason = $input['justification'] ?? '';
    if (!is_string($reason) || preg_match('/^.{0,500}$/usD', $reason) !== 1 || !is_array($order) || !array_is_list($order)) {
        throw new DomainException(t('Invalid move'), 400);
    }
    $order = array_map($positive_id, $order);
    if (count($order) !== count(array_unique($order))) {
        throw new DomainException(t('Invalid move'), 400);
    }
    return ['card_id'=>$card, 'to_list_id'=>$destination, 'order'=>$order, 'justification'=>preg_replace('/^\s+|\s+$/u','',$reason)];
}

function project_movement_locks(int $card_id, bool $exclusive_board): array
{
    // Discover the immutable parent outside the write transaction, then re-read both under locks.
    $parent = db_fetch_one('SELECT board_id FROM project_cards WHERE id=?', [$card_id]);
    get_db()->beginTransaction();
    $lock = $exclusive_board ? 'FOR UPDATE' : 'LOCK IN SHARE MODE';
    $board = $parent ? db_fetch_one("SELECT * FROM project_boards WHERE id=? $lock", [$parent['board_id']]) : null;
    $card = $board ? db_fetch_one('SELECT * FROM project_cards WHERE id=? AND board_id=? FOR UPDATE', [$card_id,$board['id']]) : null;
    return [$board,$card];
}

/** Returns the completion ticket when the card enters the final column, else null. */
function project_apply_movement(array $board, array $card, array $actor, array $move, bool $with_time = false): ?int
{
    if ($move['order'] && !in_array((int)$card['id'], $move['order'], true)) {
        throw new DomainException(t('Invalid move'),400);
    }
    $dest = project_list_get($move['to_list_id']);
    if (!$dest || (int)$dest['board_id'] !== (int)$board['id']) throw new DomainException(t('Invalid move'), 400);
    foreach ($move['order'] as $id) {
        if ($id === (int)$card['id']) continue;
        $other = project_card_get($id);
        if (!project_can_read_card($other,$actor)) throw new DomainException(t('Card not found.'),404);
        if ((int)$other['board_id'] !== (int)$board['id'] || (int)$other['list_id'] !== $move['to_list_id']) {
            throw new DomainException(t('Invalid move'),400);
        }
    }
    $source = project_list_get((int)$card['list_id']);
    $entering = !empty($board['workspace_enabled']) && !empty($dest['is_done']) && empty($source['is_done']);
    $leaving = !empty($board['workspace_enabled']) && empty($dest['is_done']) && !empty($source['is_done']);
    if ($with_time && !$entering) throw new DomainException(t('The task is no longer awaiting completion.'),409);
    if ($entering || $leaving) {
        $reason = $entering ? $move['justification'] : '';
        if ($entering && $reason === '' && !db_fetch_one("SELECT 1 FROM ticket_time_entries
            WHERE project_card_id=? AND audience='project_internal' AND duration_minutes>0 LIMIT 1", [$card['id']])) {
            throw new ProjectCompletionRequired(t('Log time or enter a reason to complete this task.'),409);
        }
        $ticket_id = $entering ? project_card_completion_ticket($card, $board, $actor) : null;
        if ($ticket_id !== null) project_card_associate_entries((int)$card['id'], $ticket_id);
        db_insert('project_card_history', ['card_id'=>$card['id'],'actor_id'=>$actor['id'],'front_id_at_entry'=>$card['front_id'],
            'kind'=>$entering ? 'completed' : 'reopened', 'reason'=>$reason === '' ? null : $reason, 'ticket_id'=>$ticket_id]);
    }
    if (!project_card_move($card['id'], $dest['id'], $move['order'])) throw new DomainException(t('Invalid move'),400);
    return $ticket_id ?? null;
}

function project_confirm_movement(array $input, array $actor): array
{
    $move = project_movement_input($input);
    if (isset($input['time'])) {
        if (!is_array($input['time']) || $move['justification'] !== '') throw new DomainException(t('Invalid move'),400);
        return project_card_confirm_work('time', ['card_id'=>$move['card_id']] + $input['time'], $actor, $move);
    }
    ensure_project_workspace_schema();
    $pdo = get_db();
    try {
        [$board,$card] = project_movement_locks($move['card_id'], true);
        if (!$card || !project_can_read_front($board,(int)$card['front_id'],$actor)) throw new DomainException(t('Card not found.'),404);
        if ($board['is_archived'] || $card['is_archived'] || !in_array(project_workspace_role($board,$actor),['contributor','manager'],true)) {
            throw new DomainException(t('Access denied.'),403);
        }
        $ticket_id = project_apply_movement($board,$card,$actor,$move);
        $pdo->commit();
        return ['list_id'=>$move['to_list_id']] + ($ticket_id === null ? [] : ['ticket_id'=>$ticket_id]);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}

function project_can_correct_time(array $entry, array $board, ?array $actor): bool
{
    return $actor && can_view_time($actor) && ($actor['role'] === 'admin' || (int)$actor['id'] === (int)$entry['user_id'])
        && project_can_read_front($board,(int)$entry['front_id_at_entry'],$actor)
        && ($entry['ticket_id'] === null || can_see_ticket(get_ticket($entry['ticket_id']),$actor));
}

function project_card_history(int $card_id, array $actor): array
{
    $scope = project_front_scope_sql('c.board_id','h.front_id_at_entry',$actor);
    return db_fetch_all("SELECT h.*,CONCAT_WS(' ',u.first_name,u.last_name) AS author
        FROM project_card_history h JOIN project_cards c ON c.id=h.card_id LEFT JOIN users u ON u.id=h.actor_id
        WHERE h.card_id=? AND $scope ORDER BY h.created_at,h.id",[$card_id]);
}

function project_period_hours(int $board_id, array $reader, string $start, string $end): array
{
    $rows = time_ledger_totals($reader, ['project_ids'=>[$board_id],'audience'=>'project_internal','from'=>$start,'to'=>$end], ['front']);
    $names = array_column(db_fetch_all('SELECT id,name FROM project_fronts WHERE board_id=?', [$board_id]), 'name', 'id');
    $hours = array_map(static fn($row) => ['front_id_at_entry'=>$row['front_id_at_entry'],
        'name'=>$names[$row['front_id_at_entry']] ?? null, 'minutes'=>$row['minutes']], $rows);
    usort($hours, static fn($a, $b) => [$a['name'] !== null, $a['name'], $a['front_id_at_entry']]
        <=> [$b['name'] !== null, $b['name'], $b['front_id_at_entry']]);
    return $hours;
}

/** Serialize parent deletion with time confirmations, card moves, and historical corrections. */
function project_delete_object(string $kind, int $id): bool
{
    ensure_project_workspace_schema();
    $table = ['card'=>'project_cards','list'=>'project_lists','board'=>'project_boards'][$kind];
    $board_id = $kind === 'board' ? $id : (int)(db_fetch_one("SELECT board_id FROM $table WHERE id=?",[$id])['board_id'] ?? 0);
    $pdo = get_db();
    $pdo->beginTransaction();
    try {
        $board = db_fetch_one('SELECT id FROM project_boards WHERE id=? FOR UPDATE',[$board_id]);
        $column = ['card'=>'id','list'=>'list_id','board'=>'board_id'][$kind];
        if ($board && project_origin_schema_available('ticket_time_entries') && db_fetch_one("SELECT 1 FROM project_cards c WHERE c.$column=?
            AND (EXISTS (SELECT 1 FROM ticket_time_entries e WHERE e.project_card_id=c.id)
            OR EXISTS (SELECT 1 FROM tickets t JOIN ticket_time_entries e ON e.ticket_id=t.id WHERE t.project_card_id=c.id)
            OR EXISTS (SELECT 1 FROM project_card_history h WHERE h.card_id=c.id AND h.kind='time_deleted')) LIMIT 1",[$id])) {
            throw new DomainException(t('Recorded work protects this history.'),409);
        }
        if ($kind === 'board' && db_fetch_one('SELECT id FROM project_boards WHERE parent_board_id=? LIMIT 1', [$id])) {
            throw new DomainException(t('Remove teams before deleting this project.'), 409);
        }
        if ($kind === 'board') db_delete('project_cards','board_id=?',[$id]);
        $deleted = $board && db_delete($table,'id=?',[$id]);
        $pdo->commit();
        return $deleted;
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}
