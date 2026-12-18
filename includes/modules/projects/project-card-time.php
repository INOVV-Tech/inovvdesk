<?php
/** Ticket selection and personal time entries share the locked project card and commit. */
function project_card_time_entries(int $card_id, array $reader): array
{
    $scope = project_time_scope_sql('e', 't', $reader);
    return db_fetch_all("SELECT e.id, DATE(e.started_at) AS worked_date, e.duration_minutes, e.user_id, e.front_id_at_entry,
        CONCAT_WS(' ',u.first_name,u.last_name) AS author FROM ticket_time_entries e
        LEFT JOIN tickets t ON t.id=e.ticket_id JOIN users u ON u.id=e.user_id
        WHERE e.project_card_id=? AND e.audience='project_internal' AND $scope
        ORDER BY e.started_at DESC,e.id DESC", [$card_id]);
}

function project_card_time_model(array $card, array $board, array $reader): ?array
{
    $entries = project_card_time_entries((int) $card['id'], $reader);
    if (!$board['workspace_enabled'] && !$entries) {
        return null;
    }
    $link = db_fetch_one('SELECT t.* FROM tickets t JOIN project_card_ticket_links l ON l.ticket_id=t.id
        WHERE l.card_id=? AND l.ended_at IS NULL', [$card['id']]);
    $visible_link = $link && can_see_ticket($link, $reader)
        && ($link['audience'] !== 'project_internal' || (int)$link['front_id_at_entry'] === (int)$card['front_id']);
    $org = $board['organization_id'] ? db_fetch_one('SELECT name FROM organizations WHERE id=?', [$board['organization_id']]) : null;
    return [
        'entries' => $entries,
        'total_minutes' => array_sum(array_column($entries, 'duration_minutes')),
        'ticket_id' => $visible_link ? (int)$link['id'] : null,
        'company' => $org['name'] ?? t('Without a company'),
        'description' => html_entity_decode(strip_tags((string)$card['description']), ENT_QUOTES | ENT_HTML5, 'UTF-8'),
        'can_write' => !empty($board['workspace_enabled']) && empty($board['is_archived']) && empty($card['is_archived'])
            && can_view_time($reader) && in_array(project_workspace_role($board, $reader), ['manager','contributor'], true),
    ];
}

function project_card_work_input(string $action, array $input): array
{
    // Time attaches to the usable linked ticket or stays on the card; tickets are created only by completion.
    $mode = $input['ticket_mode'] ?? ($action === 'time' ? 'current' : '');
    if ($mode !== ($action === 'time' ? 'current' : 'existing')) {
        throw new DomainException(t('Tickets are created when the task is completed.'), 400);
    }
    $raw_id = $input['ticket_id'] ?? null;
    $ticket_id = $mode === 'existing' && (is_int($raw_id) || is_string($raw_id)) ? filter_var($raw_id, FILTER_VALIDATE_INT) : null;
    if ($mode === 'existing' && (!$ticket_id || $ticket_id < 1)) {
        throw new DomainException(t('Choose a ticket.'), 400);
    }
    $description = $input['description'] ?? '';
    if (!is_string($description) || strlen($description) > 65535) {
        throw new DomainException(t('Invalid description.'), 400);
    }
    $work = ['card_id'=>(int)$input['card_id'], 'action'=>$action, 'ticket_mode'=>$mode,
        'ticket_id'=>$ticket_id, 'description'=>$description];
    if ($action === 'time') {
        $raw = $input['minutes'] ?? null;
        $minutes = is_int($raw) || is_string($raw) ? filter_var($raw, FILTER_VALIDATE_INT) : false;
        if (!$minutes || $minutes < 1 || $minutes > 2147483647) {
            throw new DomainException(t('Minutes must be a positive integer.'), 400);
        }
        $date = $input['worked_date'] ?? '';
        $start = is_string($date) && preg_match('/^\d{4}-\d{2}-\d{2}$/D', $date)
            ? DateTimeImmutable::createFromFormat('!Y-m-d', $date) : false;
        if (!$start || $start->format('Y-m-d') !== $date || $date < '1000-01-01'
            || $start->modify("+$minutes minutes")->format('Y') > 9999) {
            throw new DomainException(t('Invalid work date.'), 400);
        }
        $work += ['minutes'=>$minutes,'worked_date'=>$date];
    }
    return $work;
}

/** The active link when time may attach to it now: not archived, same company (support) or same front (internal). */
function project_card_attach_ticket(array $card, array $board, array $actor): ?array
{
    $ticket = db_fetch_one('SELECT t.* FROM project_card_ticket_links l JOIN tickets t ON t.id=l.ticket_id
        WHERE l.card_id=? AND l.ended_at IS NULL', [$card['id']]);
    $usable = $ticket && !$ticket['is_archived'] && can_edit_ticket($ticket, $actor) && ($ticket['audience'] === 'project_internal'
        ? (int)$ticket['front_id_at_entry'] === (int)$card['front_id']
        : !empty($board['organization_id']) && (int)$ticket['organization_id'] === (int)$board['organization_id']);
    return $usable ? $ticket : null;
}

/** Links an existing support ticket of the board's company; the previous active link ends. */
function project_card_link_ticket(array $card, array $board, array $actor, int $ticket_id): int
{
    // The parent card serializes link changes. A gap lock here would also block first links on unrelated cards.
    $link = db_fetch_one('SELECT id,ticket_id FROM project_card_ticket_links WHERE card_id=? AND ended_at IS NULL', [$card['id']]);
    $ticket = db_fetch_one('SELECT * FROM tickets WHERE id=? FOR UPDATE', [$ticket_id]);
    if (!$ticket || $ticket['audience'] !== 'support' || !can_see_ticket($ticket, $actor)) {
        throw new DomainException(t('Ticket unavailable for time tracking.'), 403);
    }
    project_card_require_support_ticket($ticket, $board, $actor, 400);
    if ((int)($link['ticket_id'] ?? 0) !== $ticket_id) {
        if ($link) {
            db_query('UPDATE project_card_ticket_links SET ended_at=NOW() WHERE id=?', [$link['id']]);
        }
        db_insert('project_card_ticket_links', ['card_id'=>$card['id'],'ticket_id'=>$ticket_id]);
    }
    return $ticket_id;
}

function project_card_require_support_ticket(array $ticket, array $board, array $actor, int $integrity_code): void
{
    // Linking refuses archived tickets; completion reuses them (UC-5).
    if (($ticket['is_archived'] && $integrity_code === 400) || empty($board['organization_id'])
        || (int)$ticket['organization_id'] !== (int)$board['organization_id']) {
        throw new DomainException(t('Ticket unavailable for time tracking.'), $integrity_code);
    }
    if (!can_edit_ticket($ticket, $actor)) {
        throw new DomainException(t('Ticket unavailable for time tracking.'), 403);
    }
}

/** Completion always ends with exactly one ticket: the active link of any kind, else a new internal ticket. */
function project_card_completion_ticket(array $card, array $board, array $actor): int
{
    $link = db_fetch_one('SELECT ticket_id FROM project_card_ticket_links WHERE card_id=? AND ended_at IS NULL', [$card['id']]);
    if ($link) {
        $ticket = db_fetch_one('SELECT * FROM tickets WHERE id=? FOR UPDATE', [$link['ticket_id']]);
        if ($ticket['audience'] === 'support') {
            project_card_require_support_ticket($ticket, $board, $actor, 409); // Status stays untouched (D07).
        }
        return (int)$ticket['id'];
    }
    $origin = ['audience'=>'project_internal','project_card_id'=>(int)$card['id'],'project_id'=>(int)$board['id'],
        'front_id_at_entry'=>$card['front_id'] === null ? null : (int)$card['front_id']];
    $text = html_entity_decode(strip_tags((string)$card['description']), ENT_QUOTES | ENT_HTML5, 'UTF-8');
    $id = create_ticket(['title'=>$card['title'], 'description'=>htmlspecialchars($text, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8'),
        'organization_id'=>$board['organization_id'], 'user_id'=>$actor['id'], 'assignee_id'=>$actor['id']], $origin);
    if (!$id) {
        throw new RuntimeException('Internal ticket insert failed.');
    }
    db_insert('project_card_ticket_links', ['card_id'=>$card['id'],'ticket_id'=>$id]);
    return (int)$id;
}

/** Every card-only row of the card, on any front, moves to the ticket in place: same id and values (UC-4). */
function project_card_associate_entries(int $card_id, int $ticket_id): void
{
    db_query('UPDATE ticket_time_entries SET ticket_id=? WHERE project_card_id=? AND ticket_id IS NULL', [$ticket_id, $card_id]);
}

function project_card_confirm_work(string $action, array $input, array $actor, ?array $move = null): array
{
    $key = $input['operation_id'] ?? null;
    $raw_id = $input['card_id'] ?? null;
    $card_id = is_int($raw_id) || is_string($raw_id) ? filter_var($raw_id, FILTER_VALIDATE_INT) : false;
    if (!is_string($key) || trim($key) === '' || strlen($key) > 128 || !$card_id || $card_id < 1) {
        throw new DomainException(t('Invalid confirmation.'), 400);
    }
    // Older installations can lazily migrate financial columns. DDL implicitly commits in MariaDB.
    ensure_project_workspace_schema();
    if ($action === 'time') {
        ensure_ticket_custom_billable_rate_column();
        ensure_user_billable_rate_column();
        ensure_agent_client_billable_rates_table();
    }
    $pdo = get_db();
    try {
        [$board,$card] = project_movement_locks($card_id, $move !== null);
        if (!$card || !project_can_read_front($board, (int)$card['front_id'], $actor)) {
            throw new DomainException(t('Card not found.'), 404);
        }
        if (!$board['workspace_enabled'] || $board['is_archived'] || $card['is_archived'] || !can_view_time($actor)
            || !in_array(project_workspace_role($board, $actor), ['manager','contributor'], true)) {
            throw new DomainException(t('Access denied.'), 403);
        }
        $work = project_card_work_input($action, $input);
        if ($move !== null) $work['move'] = $move;
        $hash = hash('sha256', json_encode($work, JSON_THROW_ON_ERROR));
        $identity = [(int)$actor['id'], $key];
        db_query('INSERT INTO project_card_operations(actor_id,operation_id,content_hash) VALUES (?,?,?)
            ON DUPLICATE KEY UPDATE actor_id=VALUES(actor_id)', [...$identity, $hash]);
        $record = db_fetch_one('SELECT content_hash,result_json FROM project_card_operations
            WHERE actor_id=? AND operation_id=? FOR UPDATE', $identity);
        if ($record['content_hash'] !== $hash) {
            throw new DomainException(t('This confirmation was already used for different work.'), 409);
        }
        if ($record['result_json'] !== null) {
            $saved = json_decode($record['result_json'], true, 512, JSON_THROW_ON_ERROR);
            $previous = $saved['result']['ticket_id'] === null ? null : db_fetch_one('SELECT * FROM tickets WHERE id=?', [$saved['result']['ticket_id']]);
            if ($saved['result']['ticket_id'] !== null && (!$previous || !can_see_ticket($previous, $actor))) {
                throw new DomainException(t('Access denied.'), 403);
            }
            // A replay can include a total from several historical workstreams.
            foreach ($saved['fronts'] as $front) {
                if (!project_can_read_front($board, $front, $actor)) {
                    throw new DomainException(t('Access denied.'), 403);
                }
            }
            $pdo->commit();
            return $saved['result'];
        }
        if ($action === 'ticket') {
            $id = project_card_link_ticket($card, $board, $actor, $work['ticket_id']);
        } else {
            $id = project_card_attach_ticket($card, $board, $actor)['id'] ?? null;
            $id = $id === null ? null : (int)$id;
        }
        $result = ['ticket_id'=>$id];
        $fronts = [$card['front_id'] === null ? null : (int)$card['front_id']];
        if ($action === 'time') {
            $start = new DateTimeImmutable($work['worked_date'].' 00:00:00');
            $end = $start->modify('+'.$work['minutes'].' minutes');
            $entry_id = time_entry_write($actor, $id, (int)$actor['id'], ['started_at'=>$start->format('Y-m-d H:i:s'),
                'ended_at'=>$end->format('Y-m-d H:i:s'), 'duration_minutes'=>$work['minutes'], 'source'=>'manual'],
                ['audience'=>'project_internal','project_card_id'=>$card_id]);
            $entries = project_card_time_entries($card_id, $actor);
            $result += ['entry_id'=>(int)$entry_id,'total_minutes'=>array_sum(array_column($entries, 'duration_minutes'))];
            $fronts = array_values(array_unique(array_column($entries, 'front_id_at_entry')));
        }
        if ($move !== null) {
            $result['ticket_id'] = project_apply_movement($board, $card, $actor, $move, true);
            $result['list_id'] = $move['to_list_id'];
        }
        $saved = ['fronts'=>$fronts,'result'=>$result];
        db_query('UPDATE project_card_operations SET result_json=? WHERE actor_id=? AND operation_id=?',
            [json_encode($saved, JSON_THROW_ON_ERROR), ...$identity]);
        $pdo->commit();
        return $result;
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $error;
    }
}
