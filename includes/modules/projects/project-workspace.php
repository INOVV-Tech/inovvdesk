<?php
/** Board roles apply to enabled projects. Front privacy follows the data even when the pilot is paused. */
function project_workspace_role(array $board, ?array $user = null): ?string
{
    $user = $user ?? current_user();
    $source = project_board_access_source($board, $user);
    if ($source === null) {
        return null;
    }
    if ($source === 'admin') {
        return 'manager';
    }
    if (empty($board['workspace_enabled'])) {
        return in_array($source, ['member', 'company'], true) ? 'manager' : 'viewer';
    }
    $member = db_fetch_one('SELECT project_role FROM project_board_members WHERE board_id=? AND user_id=?', [$board['id'], $user['id']]);
    return $member['project_role'] ?? 'viewer';
}

function project_board_scope_sql(string $board, array $user): string
{
    if (!project_is_staff_user($user)) {
        return '0=1';
    }
    if ($user['role'] === 'admin') {
        return '1=1';
    }
    $id = (int) $user['id'];
    $scope = "EXISTS (SELECT 1 FROM project_board_members bm WHERE bm.board_id=$board.id AND bm.user_id=$id)";
    $children_supported = project_parent_column_exists();
    if ($children_supported) {
        $scope .= " OR EXISTS (SELECT 1 FROM project_board_members root_member
            WHERE root_member.board_id=$board.parent_board_id AND root_member.user_id=$id AND root_member.project_role='manager')";
    }
    if (can_view_all_company_projects($user) && project_board_organization_column_exists()) {
        $organizations = array_map('intval', get_user_organization_ids($id));
        if ($organizations) {
            $root = $children_supported ? "$board.parent_board_id IS NULL AND " : '';
            $scope .= " OR ($root$board.organization_id IN (" . implode(',', array_map('intval', $organizations)) . '))';
        }
    }
    $executive = project_executive_organization_ids($user);
    if ($executive && project_board_organization_column_exists()) {
        $scope .= " OR $board.organization_id IN (" . implode(',', array_map('intval', $executive)) . ')';
    }
    return '(' . $scope . ')';
}

/** Caller also checks board visibility. Column expressions are internal query aliases. */
function project_front_scope_sql(string $board, string $front, array $user): string
{
    if (!project_is_staff_user($user)) {
        return '0=1';
    }
    if ($user['role'] === 'admin' || !column_exists('project_cards', 'front_id')) {
        return '1=1';
    }
    $id = (int) $user['id'];
    return "($front IS NULL OR EXISTS (SELECT 1 FROM project_fronts pf WHERE pf.id=$front AND pf.board_id=$board
        AND (pf.visibility='shared' OR EXISTS (SELECT 1 FROM project_front_members fm WHERE fm.front_id=pf.id AND fm.user_id=$id)
        OR EXISTS (SELECT 1 FROM project_board_members pm WHERE pm.board_id=pf.board_id AND pm.user_id=$id AND pm.project_role='manager'))))";
}

function project_can_read_front(array $board, ?int $front_id, ?array $user = null): bool
{
    $user = $user ?? current_user();
    if (!project_can_view_board($board, $user)) {
        return false;
    }
    if (!$front_id) {
        return true;
    }
    $scope = project_front_scope_sql('f.board_id', 'f.id', $user);
    return (bool) db_fetch_one("SELECT 1 FROM project_fronts f WHERE f.board_id=? AND f.id=? AND $scope", [$board['id'], $front_id]);
}

function project_can_read_card(?array $card, ?array $user = null): bool
{
    if (!$card) {
        return false;
    }
    $board = project_board_get($card['board_id']);
    return $board && project_can_read_front($board, (int) ($card['front_id'] ?? 0), $user);
}

function project_workspace_fronts(int $board_id, array $user): array
{
    $scope = project_front_scope_sql('f.board_id', 'f.id', $user);
    return db_fetch_all("SELECT f.* FROM project_fronts f WHERE f.board_id=? AND $scope ORDER BY f.name,f.id", [$board_id]);
}

function project_workspace_documents(int $board_id, array $user, ?int $front_id = null): array
{
    $scope = project_front_scope_sql('d.board_id', 'd.front_id', $user);
    return db_fetch_all("SELECT d.*,f.name AS front_name FROM project_documents d LEFT JOIN project_fronts f ON f.id=d.front_id
        WHERE d.board_id=? AND d.front_id <=> ? AND $scope ORDER BY d.title,d.id", [$board_id, $front_id]);
}

function project_workspace_deliveries(int $board_id): array
{
    return db_fetch_all("SELECT d.*, CONCAT_WS(' ',u.first_name,u.last_name) AS owner_name FROM project_deliveries d
        JOIN users u ON u.id=d.owner_id WHERE d.board_id=? ORDER BY d.due_date,d.id", [$board_id]);
}

function project_workspace_blockers(int $board_id, array $user): array
{
    $scope = project_front_scope_sql('c.board_id', 'c.front_id', $user);
    return db_fetch_all("SELECT k.*,c.title,c.delivery_id FROM project_blockers k JOIN project_cards c ON c.id=k.card_id
        WHERE c.board_id=? AND k.resolved_at IS NULL AND $scope ORDER BY k.started_at,k.id", [$board_id]);
}

/** Callers supply only boards visible to the reader with the workspace enabled. */
function project_workspace_next_deliveries(array $board_ids, array $user): array
{
    if (!$board_ids) {
        return [];
    }
    $places = implode(',', array_fill(0, count($board_ids), '?'));
    $deliveries = db_fetch_all("SELECT d.*, CONCAT_WS(' ',u.first_name,u.last_name) AS owner_name
        FROM project_deliveries d JOIN users u ON u.id=d.owner_id
        WHERE d.board_id IN ($places) AND d.id=(SELECT first_open.id FROM project_deliveries first_open
            WHERE first_open.board_id=d.board_id AND first_open.status='open'
            ORDER BY first_open.due_date,first_open.id LIMIT 1)", $board_ids);
    if (!$deliveries) {
        return [];
    }
    $next = array_column($deliveries, null, 'board_id');
    $places = implode(',', array_fill(0, count($deliveries), '?'));
    $scope = project_front_scope_sql('c.board_id', 'c.front_id', $user);
    $blockers = db_fetch_all("SELECT k.*,c.board_id,c.title FROM project_blockers k
        JOIN project_cards c ON c.id=k.card_id WHERE c.delivery_id IN ($places)
        AND k.resolved_at IS NULL AND $scope ORDER BY k.started_at,k.id", array_column($deliveries, 'id'));
    foreach ($blockers as $blocker) {
        $next[$blocker['board_id']]['blockers'][] = $blocker;
    }
    return $next;
}

function project_workspace_card_blockers(int $card_id): array
{
    return db_fetch_all("SELECT k.reason,k.next_actor,k.started_at,k.resolved_at,
        CONCAT_WS(' ',resolver.first_name,resolver.last_name) AS resolved_by_name
        FROM project_blockers k LEFT JOIN users resolver ON resolver.id=k.resolved_by
        WHERE k.card_id=? ORDER BY k.started_at DESC,k.id DESC", [$card_id]);
}

/**
 * Members, open/done cards, overdue open deliveries and active blockers per
 * board, in one query. Cards and blockers follow the reader's front scope;
 * callers supply only boards the reader can view.
 */
function project_board_stats(array $board_ids, array $user): array
{
    $board_ids = array_values(array_filter(array_map('intval', $board_ids)));
    if (!$board_ids) {
        return [];
    }
    $fronts = project_front_scope_sql('c.board_id', 'c.front_id', $user);
    $archived = project_card_archived_column_exists() ? ' AND c.is_archived=0' : '';
    $cards = "SELECT COUNT(*) FROM project_cards c JOIN project_lists l ON l.id=c.list_id WHERE c.board_id=b.id$archived AND $fronts AND l.is_done=";
    $rows = db_fetch_all("SELECT b.id, (SELECT COUNT(*) FROM project_board_members m WHERE m.board_id=b.id) AS members,
        ($cards 0) AS open_cards, ($cards 1) AS done_cards,
        (SELECT COUNT(*) FROM project_deliveries d WHERE d.board_id=b.id AND d.status='open' AND d.due_date<CURDATE()) AS overdue,
        (SELECT COUNT(*) FROM project_blockers k JOIN project_cards c ON c.id=k.card_id
         WHERE c.board_id=b.id AND k.resolved_at IS NULL AND $fronts) AS blockers
        FROM project_boards b WHERE b.id IN (" . implode(',', $board_ids) . ')');
    return array_column(array_map(static fn($row) => array_map('intval', $row), $rows), null, 'id');
}

function project_workspace_children(int $board_id, array $user): array
{
    $scope = project_board_scope_sql('b', $user);
    $children = db_fetch_all("SELECT b.id, b.name, CONCAT_WS(' ',u.first_name,u.last_name) AS lead_name
        FROM project_boards b LEFT JOIN users u ON u.id=b.manager_id
        WHERE b.parent_board_id=? AND b.is_archived=0 AND $scope ORDER BY b.name,b.id", [$board_id]);
    $stats = project_board_stats(array_column($children, 'id'), $user);
    foreach ($children as &$child) {
        $child += $stats[(int) $child['id']] ?? [];
    }
    return $children;
}

/** True when the root or any team has project time (card-only or ticketed, archived cards included). */
function project_hierarchy_has_time(int $root_id): bool
{
    if (!column_exists('ticket_time_entries', 'project_id')) {
        return false;
    }
    $boards = '(SELECT id FROM project_boards WHERE id=? OR parent_board_id=?)';
    return (bool) db_fetch_one("SELECT 1 FROM ticket_time_entries WHERE project_id IN $boards
        OR project_card_id IN (SELECT id FROM project_cards WHERE board_id IN $boards) LIMIT 1", [$root_id, $root_id, $root_id, $root_id]);
}

/**
 * I-ORG: a team always has its root's company. A root receives a company once
 * (NULL->X) and its teams follow in the caller's transaction; any other change
 * is a 409. A root with recorded time is never assigned: past hours would silently change company (M2). The caller holds the board lock.
 */
function project_hierarchy_set_org(array $locked, ?int $organization_id): void
{
    $organization_id = $organization_id ?: null;
    if (!empty($locked['parent_board_id'])) {
        $root = db_fetch_one('SELECT organization_id FROM project_boards WHERE id=?', [$locked['parent_board_id']]);
        if ((int) ($root['organization_id'] ?? 0) !== (int) $organization_id) {
            throw new DomainException(t('Project access changed.'), 409);
        }
        // A legacy team without company keeps it while it has recorded time (M2, R03-1).
        if (empty($locked['organization_id']) && $organization_id !== null && project_hierarchy_has_time((int) $locked['id'])) {
            throw new DomainException(t('Organization cannot be assigned: this project already has recorded time. An attribution policy is required first.'), 409);
        }
        return;
    }
    if (!empty($locked['organization_id'])) {
        if ((int) $locked['organization_id'] !== (int) $organization_id) {
            throw new DomainException(t('Project access changed.'), 409);
        }
        return;
    }
    if ($organization_id === null) {
        return;
    }
    // Teams are locked too, so a concurrent time write on a team (board S lock) cannot slip past the check below (R03-6).
    db_fetch_all('SELECT id FROM project_boards WHERE parent_board_id=? FOR UPDATE', [$locked['id']]);
    if (project_hierarchy_has_time((int) $locked['id'])) {
        throw new DomainException(t('Organization cannot be assigned: this project already has recorded time. An attribution policy is required first.'), 409);
    }
    // Legacy teams with another company need a human decision (see project_hierarchy_org_repair()).
    if (db_fetch_one('SELECT 1 FROM project_boards WHERE parent_board_id=? AND organization_id IS NOT NULL AND organization_id<>? LIMIT 1',
            [$locked['id'], $organization_id])) {
        throw new DomainException(t('Project access changed.'), 409);
    }
    db_query('UPDATE project_boards SET organization_id=? WHERE parent_board_id=? AND organization_id IS NULL', [$organization_id, $locked['id']]);
}

/** Fills teams without company from their root; reports the remaining divergent teams without changing them. Idempotent. */
function project_hierarchy_org_repair(): array
{
    if (!project_parent_column_exists() || !project_board_organization_column_exists()) {
        return ['fixed' => 0, 'conflicts' => []];
    }
    // A team with recorded time keeps its NULL company and is reported as a conflict (M2).
    $no_time = column_exists('ticket_time_entries', 'project_id') ? ' AND NOT EXISTS (SELECT 1 FROM ticket_time_entries e WHERE e.project_id=c.id)' : '';
    $fixed = db_query('UPDATE project_boards c JOIN project_boards r ON r.id=c.parent_board_id
        SET c.organization_id=r.organization_id WHERE c.organization_id IS NULL AND r.organization_id IS NOT NULL' . $no_time)->rowCount();
    $conflicts = db_fetch_all('SELECT c.id FROM project_boards c JOIN project_boards r ON r.id=c.parent_board_id
        WHERE NOT (c.organization_id <=> r.organization_id) ORDER BY c.id');
    return ['fixed' => (int) $fixed, 'conflicts' => array_map('intval', array_column($conflicts, 'id'))];
}

function project_board_root_id(array $board): int
{
    return (int) ($board['parent_board_id'] ?? 0) ?: (int) ($board['id'] ?? 0);
}

/** Root first, then its teams by name. Pure read; callers authorize. */
function project_board_tree(int $root_id): array
{
    return db_fetch_all('SELECT * FROM project_boards WHERE id=? OR parent_board_id=? ORDER BY parent_board_id IS NOT NULL, name, id',
        [$root_id, $root_id]);
}

/**
 * Board ids of a team, a project (root + teams) or a company, narrowed to the
 * boards the user can view. Expansion never grants access.
 */
function project_hierarchy_board_ids(array $user, string $level, int $id, bool $include_archived = true): array
{
    if ($level === 'team') {
        $where = 'b.id=?';
    } elseif ($level === 'project') {
        $board = project_board_get($id);
        $id = $board ? project_board_root_id($board) : 0;
        $where = '(b.id=? OR b.parent_board_id=?)';
    } elseif ($level === 'organization') {
        $where = 'b.organization_id=?';
    } else {
        throw new InvalidArgumentException('Unknown hierarchy level.');
    }
    $params = array_fill(0, substr_count($where, '?'), $id);
    $archived = $include_archived ? '' : ' AND b.is_archived=0';
    return array_map('intval', array_column(db_fetch_all("SELECT b.id FROM project_boards b WHERE $where$archived AND "
        . project_board_scope_sql('b', $user) . ' ORDER BY b.parent_board_id IS NOT NULL, b.name, b.id', $params), 'id'));
}

function project_workspace_people(): array
{
    return db_fetch_all("SELECT id, CONCAT_WS(' ',first_name,last_name) AS name FROM users
        WHERE is_active=1 AND role IN ('agent','admin') ORDER BY first_name,last_name,id");
}

function project_workspace_staff(int $user_id): array
{
    $user = get_user($user_id);
    if (!$user || empty($user['is_active']) || !project_is_staff_user($user)) {
        throw new InvalidArgumentException(t('Select a person.'));
    }
    return $user;
}

function project_workspace_set_role(int $board_id, int $user_id, string $role): void
{
    project_workspace_staff($user_id);
    if (!in_array($role, ['viewer','contributor','manager'], true)) {
        throw new InvalidArgumentException(t('Invalid project role.'));
    }
    db_query('INSERT INTO project_board_members (board_id,user_id,project_role) VALUES (?,?,?)
        ON DUPLICATE KEY UPDATE project_role=VALUES(project_role)', [$board_id, $user_id, $role]);
}

function project_workspace_set_final(int $board_id, int $list_id): void
{
    if (!project_list_belongs_to_board($list_id, $board_id)) {
        throw new InvalidArgumentException(t('Select the final column for this project.'));
    }
    // The caller holds the board lock. On an enabled board only card movement changes completion.
    $board = db_fetch_one('SELECT workspace_enabled FROM project_boards WHERE id=?', [$board_id]);
    if (!empty($board['workspace_enabled'])) {
        if (db_fetch_one('SELECT 1 FROM project_lists WHERE id=? AND is_done=1', [$list_id])) {
            return;
        }
        if (db_fetch_one('SELECT 1 FROM project_cards c JOIN project_lists l ON l.id=c.list_id
            WHERE c.board_id=? AND (l.id=? OR l.is_done=1) LIMIT 1', [$board_id, $list_id])) {
            throw new DomainException(t('Move the tasks out of both columns first.'), 409);
        }
    }
    db_query('UPDATE project_lists SET is_done=(id=?) WHERE board_id=?', [$list_id, $board_id]);
    if (!empty($board['workspace_enabled'])) {
        return;
    }
    // Activation: record what the final column now means for each card, once (idempotent across pause/activate).
    $actor = current_user();
    $cards = db_fetch_all("SELECT c.id, c.list_id, c.front_id, (SELECT h.kind FROM project_card_history h
        WHERE h.card_id=c.id AND h.kind IN ('completed','reopened') ORDER BY h.id DESC LIMIT 1) AS last_kind
        FROM project_cards c WHERE c.board_id=? FOR UPDATE", [$board_id]);
    foreach ($cards as $card) {
        $done = (int) $card['list_id'] === $list_id;
        if ($done === ($card['last_kind'] === 'completed') || (!$done && $card['last_kind'] === null)) {
            continue;
        }
        db_insert('project_card_history', ['card_id' => $card['id'], 'actor_id' => $actor['id'], 'front_id_at_entry' => $card['front_id'],
            'kind' => $done ? 'completed' : 'reopened', 'reason' => $done ? t('Task completed when the project workspace was activated.') : null]);
    }
}

function project_workspace_text(array $input, string $field): string
{
    $value = trim((string) ($input[$field] ?? ''));
    if ($value === '') {
        throw new InvalidArgumentException(t('Complete the required fields.'));
    }
    return $value;
}

/** The caller holds the root board lock and owns the transaction. */
function project_workspace_create_child(array $root, array $actor, array $input): void
{
    if (!empty($root['parent_board_id']) || !empty($root['is_archived'])) {
        throw new DomainException(t('Only an active root project can have teams.'), 409);
    }
    $lead = project_workspace_staff((int) ($input['manager_id'] ?? 0));
    $members = $input['member_ids'] ?? [];
    if (!is_array($members)) throw new InvalidArgumentException(t('Select a person.'));
    $child = (int) db_insert('project_boards', [
        'parent_board_id' => $root['id'],
        'organization_id' => $root['organization_id'],
        'name' => project_board_validate_name($input['name'] ?? ''),
        'workspace_enabled' => 1,
        'manager_id' => $lead['id'],
        'color' => $root['color'],
        'created_by' => $actor['id'],
    ]);
    foreach ($members as $member) {
        project_workspace_set_role($child, (int) $member, 'contributor');
    }
    project_workspace_set_role($child, (int) $lead['id'], 'manager');
    foreach (project_board_template_lists('development') as $position => $name) {
        db_insert('project_lists', ['board_id' => $child, 'name' => t($name),
            'sort_order' => $position, 'is_done' => (int) ($name === 'Done')]);
    }
}

/** All related changes commit together, including activation and reassignment of the lead. */
function project_workspace_save(array $board, array $user, array $input, array $files): void
{
    $id = (int) $board['id'];
    $action = $input['project_action'] ?? '';
    $role = project_workspace_role($board, $user);
    $card_action = in_array($action, ['card-scope','block','resolve'], true);
    if ($action === 'activate' || $action === 'pause') {
        if ($user['role'] !== 'admin') {
            throw new DomainException(t('Access denied.'), 403);
        }
    } elseif (empty($board['workspace_enabled']) || !$role || ($card_action ? $role === 'viewer' : $role !== 'manager')) {
        throw new DomainException(t('Access denied.'), 403);
    }
    $pdo = get_db();
    $uploaded = null;
    $pdo->beginTransaction();
    try {
        $locked = db_fetch_one('SELECT * FROM project_boards WHERE id=? FOR UPDATE', [$id]);
        if (!$locked || $locked['workspace_enabled'] !== $board['workspace_enabled']
            || project_workspace_role($locked, $user) !== $role) {
            throw new DomainException(t('Project access changed.'), 409);
        }
        $front = (int) ($input['front_id'] ?? 0) ?: null;
        if ($front && !db_fetch_one('SELECT 1 FROM project_fronts WHERE id=? AND board_id=?', [$front, $id])) {
            throw new InvalidArgumentException(t('The workstream belongs to another project.'));
        }
        if ($front && !project_can_read_front($board, $front, $user)) {
            throw new DomainException(t('Workstream unavailable.'), 404);
        }
        if ($card_action) {
            $card = db_fetch_one('SELECT * FROM project_cards WHERE id=? AND board_id=? FOR UPDATE', [(int) ($input['card_id'] ?? 0), $id]);
            if (!project_can_read_card($card ?: null, $user)) {
                throw new DomainException(t('Card unavailable.'), 404);
            }
        }
        switch ($action) {
            case 'subproject':
                project_workspace_create_child($locked, $user, $input);
                break;
            case 'activate':
                if (!array_key_exists('organization_id', $input) || ($input['members_reviewed'] ?? '') !== '1') {
                    throw new InvalidArgumentException(t('Review the company, members and roles.'));
                }
                $organization = (int) $input['organization_id'];
                if ((string) $organization !== (string) $input['organization_id'] || $organization < 0
                    || ($organization && !db_fetch_one('SELECT 1 FROM organizations WHERE id=? AND is_active=1', [$organization]))) {
                    throw new InvalidArgumentException(t('Invalid company.'));
                }
                project_hierarchy_set_org($locked, $organization);
                project_workspace_set_final($id, (int) ($input['final_list_id'] ?? 0));
                foreach ($input['roles'] ?? [] as $member => $local_role) {
                    if ($local_role !== '') {
                        project_workspace_set_role($id, (int) $member, $local_role);
                    }
                }
                $manager = (int) ($input['manager_id'] ?? 0);
                project_workspace_set_role($id, $manager, 'manager');
                db_update('project_boards', ['organization_id'=>$organization ?: null, 'manager_id'=>$manager,'workspace_enabled'=>1], 'id=?', [$id]);
                break;
            case 'pause':
                if (!empty($locked['parent_board_id']) || db_fetch_one('SELECT id FROM project_boards WHERE parent_board_id=? LIMIT 1', [$id])) {
                    throw new DomainException(t('Projects in a hierarchy must keep the workspace enabled.'), 409);
                }
                db_update('project_boards', ['workspace_enabled'=>0], 'id=?', [$id]);
                break;
            case 'settings':
                $values = ['objective'=>trim((string) ($input['objective'] ?? ''))];
                if (isset($input['organization_id'])) {
                    $company = filter_var($input['organization_id'], FILTER_VALIDATE_INT);
                    if ($company === false || $company < 0 || ($company && !db_fetch_one('SELECT id FROM organizations WHERE id=? AND is_active=1',[$company]))) {
                        throw new InvalidArgumentException(t('Invalid company.'));
                    }
                    if ($locked['organization_id'] && $company !== (int)$locked['organization_id']) {
                        throw new DomainException(t('Project access changed.'),409);
                    }
                    if (!can_user_use_organization($company, $user)) throw new DomainException(t('Access denied.'),403);
                    project_hierarchy_set_org($locked, $company);
                    $values['organization_id'] = $company ?: null;
                }
                if (isset($input['manager_id'])) {
                    $values['manager_id'] = (int) $input['manager_id'];
                    project_workspace_set_role($id, $values['manager_id'], 'manager');
                }
                db_update('project_boards', $values, 'id=?', [$id]);
                break;
            case 'role':
                $target = (int) ($input['user_id'] ?? 0);
                if ($target === (int) $board['manager_id'] && ($input['role'] ?? '') !== 'manager') {
                    throw new InvalidArgumentException(t('Change the project lead first.'));
                }
                project_workspace_set_role($id, $target, (string) ($input['role'] ?? ''));
                break;
            case 'final-list':
                project_workspace_set_final($id, (int) ($input['final_list_id'] ?? 0));
                break;
            case 'front':
                $visibility = $input['visibility'] ?? '';
                if (!in_array($visibility, ['shared','restricted'], true)) {
                    throw new InvalidArgumentException(t('Select a visibility setting.'));
                }
                db_insert('project_fronts', ['board_id'=>$id,'name'=>project_workspace_text($input,'name'),'visibility'=>$visibility]);
                break;
            case 'front-member':
                $target = project_workspace_staff((int) ($input['user_id'] ?? 0));
                if (!$front || !project_can_view_board($board, $target)) {
                    throw new InvalidArgumentException(t('Select a workstream and a project member.'));
                }
                if (($input['grant'] ?? '') === '1') {
                    db_query('INSERT IGNORE INTO project_front_members (front_id,user_id) VALUES (?,?)', [$front,$target['id']]);
                } else {
                    db_delete('project_front_members','front_id=? AND user_id=?',[$front,$target['id']]);
                }
                break;
            case 'delivery':
                $owner = project_workspace_staff((int) ($input['owner_id'] ?? 0));
                $date = project_workspace_text($input,'due_date');
                $parsed = DateTimeImmutable::createFromFormat('!Y-m-d', $date);
                if (!$parsed || $parsed->format('Y-m-d') !== $date || !project_can_view_board($board, $owner)) {
                    throw new InvalidArgumentException(t('Select a valid due date and owner.'));
                }
                db_insert('project_deliveries', ['board_id'=>$id,'name'=>project_workspace_text($input,'name'),'due_date'=>$date,'owner_id'=>$owner['id']]);
                break;
            case 'delivery-status':
                if (!in_array($input['status'] ?? '', ['open','delivered'], true)) {
                    throw new InvalidArgumentException(t('Invalid delivery status.'));
                }
                db_update('project_deliveries',['status'=>$input['status']],'id=? AND board_id=?',[(int) ($input['delivery_id'] ?? 0),$id]);
                break;
            case 'document':
                $title = project_workspace_text($input,'title');
                $url = trim((string) ($input['url'] ?? ''));
                $has_file = isset($files['file']) && $files['file']['error'] !== UPLOAD_ERR_NO_FILE;
                if (($url !== '') === $has_file || ($url !== '' && (!filter_var($url,FILTER_VALIDATE_URL)
                    || !in_array(strtolower(parse_url($url, PHP_URL_SCHEME)), ['https','http'], true)))) {
                    throw new InvalidArgumentException(t('Provide a file or a valid HTTP link.'));
                }
                $uploaded = $has_file ? upload_file($files['file']) : null;
                db_insert('project_documents', ['board_id'=>$id,'front_id'=>$front,'title'=>$title,'url'=>$url ?: null,
                    'filename'=>$uploaded['filename'] ?? null,'original_name'=>$uploaded['original_name'] ?? null]);
                break;
            case 'card-scope':
                $delivery = (int) ($input['delivery_id'] ?? 0) ?: null;
                if ($delivery && !db_fetch_one('SELECT 1 FROM project_deliveries WHERE id=? AND board_id=?', [$delivery,$id])) {
                    throw new InvalidArgumentException(t('The delivery belongs to another project.'));
                }
                db_update('project_cards',['front_id'=>$front,'delivery_id'=>$delivery],'id=? AND board_id=?',[$card['id'],$id]);
                break;
            case 'block':
                if (db_fetch_one('SELECT id FROM project_blockers WHERE card_id=? AND resolved_at IS NULL', [$card['id']])) {
                    throw new DomainException(t('This card already has an active blocker.'),409);
                }
                db_insert('project_blockers', ['card_id'=>$card['id'],'started_by'=>$user['id'],
                    'reason'=>project_workspace_text($input,'reason'),'next_actor'=>project_workspace_text($input,'next_actor')]);
                break;
            case 'resolve':
                db_query('UPDATE project_blockers SET resolved_by=?,resolved_at=NOW() WHERE card_id=? AND resolved_at IS NULL', [$user['id'],$card['id']]);
                break;
            default:
                throw new InvalidArgumentException(t('Invalid project action.'));
        }
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        if ($uploaded) {
            delete_attachment_file($uploaded['filename']);
        }
        throw $e;
    }
}
