<?php
/**
 * Project module permissions.
 *
 * Projects are a staff surface: clients (role 'user') never see or use
 * them. Since Phase 2 (item 4), access is per board: admins have full
 * access and management rights everywhere; agents only see and edit boards
 * where they are members (the board creator is automatically a member).
 * Permission checks stay here so pages, API handlers and future native
 * clients share one model.
 */

require_once __DIR__ . '/project-hierarchy-time.php';

function project_is_staff_user(?array $user = null): bool
{
    $user = $user ?? (function_exists('current_user') ? current_user() : null);
    return !empty($user) && in_array((string) ($user['role'] ?? ''), ['admin', 'agent'], true);
}

function project_can_view(?array $user = null): bool
{
    return project_is_staff_user($user);
}

function project_can_manage(?array $user = null): bool
{
    return project_is_staff_user($user);
}

/**
 * Where a staff user's read access to a board comes from; null means none.
 * admin: global. member: explicit board row. root_manager: manager of the
 * team's root (read-only on the team). company: can_view_all_company_projects
 * on a root of one of the user's companies. executive: organization grant
 * (read-only on every root and team of that company). project_board_scope_sql()
 * is the SQL twin and must grant the same boards.
 */
function project_board_access_source(?array $board, ?array $user = null): ?string
{
    $user = $user ?? (function_exists('current_user') ? current_user() : null);
    if (!$board || !project_is_staff_user($user)) {
        return null;
    }
    if (in_array((string) ($user['role'] ?? ''), ['admin'], true)) {
        return 'admin';
    }

    $board_id = (int) ($board['id'] ?? 0);
    $user_id = (int) ($user['id'] ?? 0);
    if ($board_id <= 0) {
        return null;
    }
    if (project_board_is_member($board_id, $user_id)) {
        return 'member';
    }

    if (!empty($board['parent_board_id'])) {
        if (db_fetch_one("SELECT 1 FROM project_board_members WHERE board_id=? AND user_id=? AND project_role='manager'",
                [$board['parent_board_id'], $user_id])) {
            return 'root_manager';
        }
    } elseif (function_exists('project_board_organization_column_exists')
        && project_board_organization_column_exists()
        && function_exists('can_view_all_company_projects')
        && can_view_all_company_projects($user)) {
        $board_organization_id = (int) ($board['organization_id'] ?? 0);
        if ($board_organization_id > 0
            && function_exists('get_user_organization_ids')
            && in_array($board_organization_id, get_user_organization_ids($user_id), true)) {
            return 'company';
        }
    }

    $board_organization_id = (int) ($board['organization_id'] ?? 0);
    if ($board_organization_id > 0 && in_array($board_organization_id, project_executive_organization_ids($user), true)) {
        return 'executive';
    }

    return null;
}

/** DDL commits implicitly: call only outside transactions (admin page, grant writes, upgrade). */
function ensure_organization_executive_access_table(): bool
{
    static $ready = false;
    if (!$ready) {
        db_query("CREATE TABLE IF NOT EXISTS organization_executive_access (
            organization_id INT NOT NULL,
            user_id INT NOT NULL,
            granted_by INT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (organization_id, user_id),
            INDEX idx_org_executive_user (user_id),
            CONSTRAINT fk_org_executive_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
            CONSTRAINT fk_org_executive_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
        $ready = true;
    }
    return true;
}

/**
 * Companies where an agent is an authorized executive: grant rows that are
 * still backed by a current membership. Never creates the table (reads may
 * run inside transactions).
 */
function project_executive_organization_ids(?array $user): array
{
    $user_id = (int) ($user['id'] ?? 0);
    if (($user['role'] ?? '') !== 'agent' || $user_id <= 0 || !table_exists('organization_executive_access')) {
        return [];
    }
    $granted = array_map('intval', array_column(db_fetch_all(
        'SELECT organization_id FROM organization_executive_access WHERE user_id=?', [$user_id]), 'organization_id'));
    return array_values(array_intersect($granted, get_user_organization_ids($user_id)));
}

/** Admin-only grant or revocation for an active agent who belongs to the company. */
function project_set_executive_access(int $organization_id, int $user_id, bool $grant, array $actor): bool
{
    if (($actor['role'] ?? '') !== 'admin') {
        throw new DomainException(t('Access denied.'), 403);
    }
    ensure_organization_executive_access_table();
    if (!$grant) {
        db_delete('organization_executive_access', 'organization_id=? AND user_id=?', [$organization_id, $user_id]);
        return true;
    }
    $target = get_user($user_id);
    if (!$target || ($target['role'] ?? '') !== 'agent' || empty($target['is_active'])
        || !db_fetch_one('SELECT 1 FROM organizations WHERE id=?', [$organization_id])
        || !in_array($organization_id, get_user_organization_ids($user_id), true)) {
        throw new InvalidArgumentException(t('Executive access requires an active agent who belongs to the company.'));
    }
    db_query('INSERT IGNORE INTO organization_executive_access (organization_id,user_id,granted_by) VALUES (?,?,?)',
        [$organization_id, $user_id, (int) $actor['id']]);
    return true;
}

function project_can_view_organization_overview(int $organization_id, ?array $user = null): bool
{
    $user = $user ?? (function_exists('current_user') ? current_user() : null);
    return ($user['role'] ?? '') === 'admin'
        || ($organization_id > 0 && in_array($organization_id, project_executive_organization_ids($user), true));
}

/**
 * Per-board visibility: admins bypass membership; agents need a membership,
 * a manager role on the team's root, or company-wide project access.
 */
function project_can_view_board(?array $board, ?array $user = null): bool
{
    return project_board_access_source($board, $user) !== null;
}

/**
 * Per-board management follows the board role (legacy boards: members and
 * company access manage; read-only grants never do).
 */
function project_can_manage_board(?array $board, ?array $user = null): bool
{
    return $board !== null && project_workspace_role($board, $user) === 'manager';
}

/**
 * Writing a project_internal ticket (edit, participants, time) needs a
 * contributor or manager role on its board and read access to its front.
 * Reading the board alone never grants it (D03).
 */
function project_can_contribute_internal_ticket(array $ticket, array $user): bool
{
    $board = project_board_get((int) ($ticket['project_id'] ?? 0));
    return $board !== null
        && in_array(project_workspace_role($board, $user), ['manager', 'contributor'], true)
        && project_can_read_front($board, (int) ($ticket['front_id_at_entry'] ?? 0) ?: null, $user);
}

/**
 * Only admins manage board membership (product decision 2026-08-12).
 */
function project_board_admin_can_manage_members(?array $user = null): bool
{
    $user = $user ?? (function_exists('current_user') ? current_user() : null);
    return project_is_staff_user($user) && in_array((string) ($user['role'] ?? ''), ['admin'], true);
}

/**
 * Membership read model.
 */
function project_board_is_member(int $board_id, ?int $user_id): bool
{
    $board_id = project_board_normalize_id($board_id);
    $user_id = max(0, (int) $user_id);
    if ($board_id <= 0 || $user_id <= 0 || !project_board_members_table_exists()) {
        return false;
    }

    return (bool) db_fetch_one(
        "SELECT 1 FROM project_board_members WHERE board_id = ? AND user_id = ?",
        [$board_id, $user_id]
    );
}

/**
 * Staff rows for a board's members, ordered for the member strip.
 */
function project_board_members_for_board($board_id): array
{
    $board_id = project_board_normalize_id($board_id);
    if ($board_id <= 0 || !project_board_members_table_exists()) {
        return [];
    }

    return db_fetch_all(
        "SELECT u.id, u.first_name, u.last_name, u.email, u.role, m.*
         FROM project_board_members m
         JOIN users u ON u.id = m.user_id
         WHERE m.board_id = ?
         ORDER BY u.first_name ASC, u.last_name ASC, u.id ASC",
        [$board_id]
    );
}

/**
 * Staff users not yet members of the board (admin picker candidates).
 */
function project_board_member_candidates($board_id, ?int $limit = 50): array
{
    $board_id = project_board_normalize_id($board_id);
    if ($board_id <= 0 || !project_board_members_table_exists() || !function_exists('get_all_users')) {
        return [];
    }

    $members = [];
    foreach (project_board_members_for_board($board_id) as $member) {
        $members[(int) ($member['id'] ?? 0)] = true;
    }

    $candidates = [];
    foreach (get_all_users() as $candidate) {
        if (!in_array((string) ($candidate['role'] ?? ''), ['admin', 'agent'], true)) {
            continue;
        }
        if (isset($members[(int) ($candidate['id'] ?? 0)])) {
            continue;
        }
        $candidates[] = [
            'id' => (int) ($candidate['id'] ?? 0),
            'name' => trim((string) (($candidate['first_name'] ?? '') . ' ' . ($candidate['last_name'] ?? ''))) ?: (string) ($candidate['email'] ?? ''),
        ];
        if ($limit > 0 && count($candidates) >= $limit) {
            break;
        }
    }
    return $candidates;
}

/**
 * Add a staff member to a board (idempotent). Validates the target user.
 */
function project_board_member_add(int $board_id, int $user_id): bool
{
    $board_id = project_board_normalize_id($board_id);
    $user_id = project_board_normalize_id($user_id);
    if ($board_id <= 0 || !project_board_get($board_id)) {
        throw new InvalidArgumentException(project_validation_message('Project not found.'));
    }
    if ($user_id <= 0) {
        throw new InvalidArgumentException(project_validation_message('Invalid member.'));
    }
    if (!project_board_members_table_exists()) {
        return false;
    }

    $user = function_exists('get_user') ? get_user($user_id) : null;
    if (!$user || !in_array((string) ($user['role'] ?? ''), ['admin', 'agent'], true)) {
        throw new InvalidArgumentException(project_validation_message('Invalid member.'));
    }

    db_query(
        "INSERT IGNORE INTO project_board_members (board_id, user_id) VALUES (?, ?)",
        [$board_id, $user_id]
    );
    return true;
}

/**
 * Remove a member. The last member of a board can never be removed (the
 * board would become invisible to its agents).
 */
function project_board_member_remove(int $board_id, int $user_id): bool
{
    $board_id = project_board_normalize_id($board_id);
    $user_id = project_board_normalize_id($user_id);
    if ($board_id <= 0 || $user_id <= 0 || !project_board_members_table_exists()) {
        return false;
    }
    if (!project_board_is_member($board_id, $user_id)) {
        return false;
    }

    $count_row = db_fetch_one(
        "SELECT COUNT(*) AS total FROM project_board_members WHERE board_id = ?",
        [$board_id]
    );
    if ((int) ($count_row['total'] ?? 0) <= 1) {
        throw new InvalidArgumentException(project_validation_message('At least one member is required.'));
    }

    $db = get_db();
    $db->beginTransaction();
    try {
        if (table_exists('project_front_members')) {
            db_query('DELETE fm FROM project_front_members fm JOIN project_fronts f ON f.id=fm.front_id
                WHERE f.board_id=? AND fm.user_id=?', [$board_id, $user_id]);
        }
        db_delete('project_board_members', 'board_id = ? AND user_id = ?', [$board_id, $user_id]);
        $db->commit();
        return true;
    } catch (Throwable $e) {
        $db->rollBack();
        throw $e;
    }
}

/**
 * Add a user as member of every active board linked to one of their
 * companies. Called when can_view_all_company_projects is enabled so the
 * membership table stays consistent with the company-wide permission
 * (member-scoped features — assignee options, work summary — keep working).
 * Idempotent; never removes memberships.
 */
function project_board_sync_company_memberships(int $user_id, array $organization_ids): bool
{
    $user_id = project_board_normalize_id($user_id);
    $organization_ids = function_exists('normalize_organization_ids')
        ? normalize_organization_ids($organization_ids)
        : array_values(array_filter(array_map('intval', $organization_ids), static fn ($id) => $id > 0));

    if ($user_id <= 0 || empty($organization_ids)
        || !project_board_members_table_exists()
        || !project_board_organization_column_exists()) {
        return false;
    }

    $placeholders = implode(',', array_fill(0, count($organization_ids), '?'));
    $root_filter = project_parent_column_exists() ? ' AND parent_board_id IS NULL' : '';
    $params = [$user_id];
    foreach ($organization_ids as $organization_id) {
        $params[] = (int) $organization_id;
    }

    db_query(
        "INSERT IGNORE INTO project_board_members (board_id, user_id)
         SELECT id, ? FROM project_boards
         WHERE organization_id IN ({$placeholders}) AND is_archived = 0 $root_filter",
        $params
    );
    return true;
}

function project_requires_staff_redirect(): void
{
    if (project_can_view()) {
        return;
    }

    $home = function_exists('foxdesk_authenticated_home_page') ? foxdesk_authenticated_home_page() : 'work';
    header('Location: index.php?page=' . $home);
    exit;
}

function project_active_tab(): string
{
    return 'projects';
}
