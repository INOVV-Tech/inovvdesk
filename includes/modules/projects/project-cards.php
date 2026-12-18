<?php
/**
 * Project cards: query and view model.
 *
 * Phase 0 ships the read model for a board's cards (grouped by list, with
 * priority helpers using the module's own key convention). Phase 1
 * (MVP) adds create/edit/move/reorder/delete through this module.
 */

function project_priority_keys(): array
{
    return ['low', 'medium', 'high', 'urgent'];
}

function project_priority_normalize(?string $priority): string
{
    $priority = strtolower(trim((string) $priority));
    return in_array($priority, project_priority_keys(), true) ? $priority : 'medium';
}

function project_priority_label(string $priority): string
{
    $label = ucfirst(project_priority_normalize($priority));
    return function_exists('t') ? t($label) : $label;
}

function project_cards_for_board($board_id, array $filters = []): array
{
    $board_id = project_board_normalize_id($board_id);
    if ($board_id <= 0 || !project_cards_table_exists()) {
        return [];
    }

    $where = ['board_id = ?', 'is_archived = 0', project_front_scope_sql('project_cards.board_id', 'project_cards.front_id', current_user())];
    $params = [$board_id];

    if (!empty($filters['front_id'])) {
        $where[] = 'front_id = ?';
        $params[] = (int) $filters['front_id'];
    }

    $filter_assignee = $filters['assignee'] ?? 'all';
    if ($filter_assignee === 'unassigned') {
        $where[] = 'assignee_id IS NULL';
    } elseif ((int) $filter_assignee > 0) {
        $where[] = 'assignee_id = ?';
        $params[] = (int) $filter_assignee;
    }

    $filter_priority = $filters['priority'] ?? 'all';
    if (in_array($filter_priority, project_priority_keys(), true)) {
        $where[] = 'priority = ?';
        $params[] = $filter_priority;
    }

    $filter_due = $filters['due'] ?? 'all';
    switch ($filter_due) {
        case 'overdue':
            $where[] = 'due_date IS NOT NULL AND due_date < NOW()';
            break;
        case 'today':
            $where[] = 'due_date >= CURDATE() AND due_date < CURDATE() + INTERVAL 1 DAY';
            break;
        case 'upcoming':
            $where[] = 'due_date IS NOT NULL AND due_date >= NOW()';
            break;
        case 'none':
            $where[] = 'due_date IS NULL';
            break;
    }

    $filter_search = trim((string) ($filters['search'] ?? ''));
    if ($filter_search !== '') {
        $like = '%' . project_board_filter_escape_like($filter_search) . '%';
        $where[] = '(title LIKE ? OR description LIKE ?)';
        $params[] = $like;
        $params[] = $like;
    }

    return db_fetch_all(
        'SELECT * FROM project_cards WHERE ' . implode(' AND ', $where)
            . ' ORDER BY sort_order ASC, created_at DESC, id DESC',
        $params
    );
}

/**
 * Due date filter options for the board filter bar
 * (overdue | today | upcoming | none; documented in docs/PROJECTS_MODULE.md).
 */
function project_board_filter_due_options(): array
{
    return ['all', 'overdue', 'today', 'upcoming', 'none'];
}

function project_board_filter_due_label(string $due_key): string
{
    $labels = [
        'all' => 'Any due date',
        'overdue' => 'Overdue',
        'today' => 'Due today',
        'upcoming' => 'Upcoming',
        'none' => 'No due date',
    ];
    return $labels[$due_key] ?? 'Any due date';
}

/**
 * Normalize board filter state from a request (GET). Only known keys are
 * honored; anything else resets to the neutral value.
 */
function project_board_filter_state_from_request(array $request): array
{
    $assignee = trim((string) ($request['assignee'] ?? ''));
    if ((string) (int) $assignee === $assignee && (int) $assignee > 0) {
        $normalized_assignee = (int) $assignee;
    } elseif ($assignee === 'unassigned') {
        $normalized_assignee = 'unassigned';
    } else {
        $normalized_assignee = 'all';
    }

    $priority = trim((string) ($request['priority'] ?? ''));
    $normalized_priority = in_array($priority, project_priority_keys(), true) ? $priority : 'all';

    $due = trim((string) ($request['due'] ?? ''));
    $normalized_due = in_array($due, project_board_filter_due_options(), true) ? $due : 'all';

    return [
        'assignee' => $normalized_assignee,
        'priority' => $normalized_priority,
        'due' => $normalized_due,
        'search' => trim((string) ($request['search'] ?? '')),
    ];
}

function project_board_filter_has(array $state): bool
{
    return !empty($state['front_id']) || ($state['assignee'] ?? 'all') !== 'all'
        || ($state['priority'] ?? 'all') !== 'all'
        || ($state['due'] ?? 'all') !== 'all'
        || trim((string) ($state['search'] ?? '')) !== '';
}

/**
 * Escape LIKE wildcards (and the backslash escape itself) for safe
 * parametrized searches; the default MySQL escape character applies.
 */
function project_board_filter_escape_like(string $term): string
{
    return str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $term);
}

function project_cards_for_list($list_id): array
{
    $list_id = project_board_normalize_id($list_id);
    if ($list_id <= 0 || !project_cards_table_exists()) {
        return [];
    }

    return db_fetch_all(
        "SELECT * FROM project_cards WHERE list_id = ? AND is_archived = 0 AND "
            . project_front_scope_sql('project_cards.board_id', 'project_cards.front_id', current_user())
            . " ORDER BY sort_order ASC, created_at DESC, id DESC",
        [$list_id]
    );
}

/**
 * Archived cards of a board (Phase 2 item 4): the module's own archived
 * model — cards leave their column surfaces and live in their own column
 * on the board page, newest archived first.
 */
function project_archived_cards_for_board($board_id, int $front_id = 0): array
{
    $board_id = project_board_normalize_id($board_id);
    if ($board_id <= 0 || !project_cards_table_exists()) {
        return [];
    }

    return db_fetch_all(
        "SELECT * FROM project_cards WHERE board_id = ? AND is_archived = 1 AND "
            . project_front_scope_sql('project_cards.board_id', 'project_cards.front_id', current_user())
            . ($front_id ? ' AND front_id = ?' : '') . " ORDER BY archived_at DESC, id DESC",
        $front_id ? [$board_id, $front_id] : [$board_id]
    );
}

/**
 * Archive or restore a card. Restoring clears the archive timestamp.
 */
function project_card_set_archived(int $card_id, bool $archived): bool
{
    $card_id = project_board_normalize_id($card_id);
    if ($card_id <= 0 || !project_card_get($card_id)) {
        return false;
    }
    if (!project_card_archived_column_exists()) {
        return false;
    }

    db_update(
        'project_cards',
        [
            'is_archived' => $archived ? 1 : 0,
            'archived_at' => $archived ? date('Y-m-d H:i:s') : null,
        ],
        'id = ?',
        [$card_id]
    );
    return true;
}

function project_card_get($card_id): ?array
{
    $card_id = project_board_normalize_id($card_id);
    if ($card_id <= 0 || !project_cards_table_exists()) {
        return null;
    }

    $card = db_fetch_one("SELECT * FROM project_cards WHERE id = ?", [$card_id]);
    return $card ?: null;
}

/**
 * Group cards by list id for board rendering.
 */
function project_board_cards_model(array $lists, array $cards): array
{
    $by_list = [];
    foreach ($lists as $list) {
        $by_list[(int) ($list['id'] ?? 0)] = [];
    }

    foreach ($cards as $card) {
        $list_key = (int) ($card['list_id'] ?? 0);
        if (!isset($by_list[$list_key])) {
            continue;
        }
$card['priority'] = project_priority_normalize((string) ($card['priority'] ?? ''));
    $card['priority_label'] = project_priority_label($card['priority']);
    $card['due_display'] = ((string) ($card['due_date'] ?? '') !== '')
        ? (function_exists('format_date') ? format_date($card['due_date']) : (string) $card['due_date'])
        : '';
    $assignee_name = '';
    if ((int) ($card['assignee_id'] ?? 0) > 0 && function_exists('get_user')) {
        $assignee = get_user((int) $card['assignee_id']);
        if ($assignee) {
            $assignee_name = function_exists('user_avatar_display_name')
                ? user_avatar_display_name($assignee)
                : trim((string) (($assignee['first_name'] ?? '') . ' ' . ($assignee['last_name'] ?? '')));
            if ($assignee_name === '') {
                $assignee_name = trim((string) ($assignee['email'] ?? ''));
            }
        }
    }
    $card['assignee_name'] = $assignee_name;
        $by_list[$list_key][] = $card;
    }

    return $by_list;
}

function project_card_priority_badge_class(array $card, string $base = 'badge-inline project-priority-inline'): string
{
    return $base . ' project-priority-inline--' . project_priority_normalize((string) ($card['priority'] ?? ''));
}

function project_card_validate_title($title): string
{
    $title = trim((string) $title);
    if ($title === '') {
        throw new InvalidArgumentException(project_validation_message('Card title is required.'));
    }
    if (function_exists('mb_strlen') ? mb_strlen($title) > 255 : strlen($title) > 255) {
        throw new InvalidArgumentException(project_validation_message('Card title is too long.'));
    }
    return $title;
}

function project_card_normalize_due_date($due_date): ?string
{
    $due_date = trim((string) $due_date);
    if ($due_date === '') {
        return null;
    }

    $formats = ['Y-m-d\TH:i', 'Y-m-d H:i:s', 'Y-m-d H:i', 'Y-m-d'];
    foreach ($formats as $format) {
        $parsed = DateTime::createFromFormat($format, $due_date);
        if ($parsed !== false) {
            if ($format === 'Y-m-d') {
                $parsed->setTime(0, 0, 0);
            }
            return $parsed->format('Y-m-d H:i:s');
        }
    }

    throw new InvalidArgumentException(project_validation_message('Invalid due date.'));
}

function project_card_validate_assignee($assignee_id): ?int
{
    $assignee_id = project_board_normalize_id($assignee_id);
    if ($assignee_id <= 0) {
        return null;
    }

    $assignee = function_exists('get_user') ? get_user($assignee_id) : null;
    if (!$assignee || !in_array((string) ($assignee['role'] ?? ''), ['admin', 'agent'], true)) {
        throw new InvalidArgumentException(project_validation_message('Invalid assignee.'));
    }
    return $assignee_id;
}

/**
 * Staff users available as card assignees.
 */
function project_assignee_options(): array
{
    if (!function_exists('get_all_users')) {
        return [];
    }

    $options = [];
    foreach (get_all_users() as $candidate) {
        if (!in_array((string) ($candidate['role'] ?? ''), ['admin', 'agent'], true)) {
            continue;
        }
        $options[] = [
            'id' => (int) ($candidate['id'] ?? 0),
            'name' => trim((string) (($candidate['first_name'] ?? '') . ' ' . ($candidate['last_name'] ?? ''))) ?: (string) ($candidate['email'] ?? ''),
        ];
    }
    return $options;
}

/**
 * Board-scoped assignee options (Phase 2 item 4): only board members may be
 * assigned to a card. Falls back to all staff while membership is absent.
 */
function project_assignee_options_for_board(int $board_id): array
{
    $board_id = project_board_normalize_id($board_id);
    if ($board_id <= 0 || !project_board_members_table_exists()) {
        return project_assignee_options();
    }

    $options = [];
    foreach (project_board_members_for_board($board_id) as $member) {
        if (!in_array((string) ($member['role'] ?? ''), ['admin', 'agent'], true)) {
            continue;
        }
        $options[] = [
            'id' => (int) ($member['id'] ?? 0),
            'name' => trim((string) (($member['first_name'] ?? '') . ' ' . ($member['last_name'] ?? ''))) ?: (string) ($member['email'] ?? ''),
        ];
    }
    if (!$options) {
        return project_assignee_options();
    }
    return $options;
}

/**
 * API-level assignee rule: the assignee must be a member of the card's
 * board (admins stay valid without membership). Unassigned is always valid.
 */
function project_assignee_valid_for_board(?int $assignee_id, int $board_id): bool
{
    $assignee_id = project_board_normalize_id($assignee_id);
    $board_id = project_board_normalize_id($board_id);
    if ($assignee_id <= 0 || $board_id <= 0) {
        return true;
    }
    if (!project_board_members_table_exists()) {
        return true;
    }

    $assignee = function_exists('get_user') ? get_user($assignee_id) : null;
    if (!$assignee) {
        return false;
    }
    if (in_array((string) ($assignee['role'] ?? ''), ['admin'], true)) {
        return true;
    }
    return project_board_is_member($board_id, $assignee_id);
}

function project_card_create(int $board_id, int $list_id, string $title, ?string $description, ?int $assignee_id, $due_date, $priority, int $created_by, ?int $sort_order = null): int
{
    $board_id = project_board_normalize_id($board_id);
    if ($board_id <= 0 || !project_board_get($board_id)) {
        throw new InvalidArgumentException(project_validation_message('Project not found.'));
    }
    if (!project_list_belongs_to_board($list_id, $board_id)) {
        throw new InvalidArgumentException(project_validation_message('Invalid list.'));
    }

    $title = project_card_validate_title($title);
    $assignee_id = project_card_validate_assignee($assignee_id);
    if (!project_assignee_valid_for_board($assignee_id, $board_id)) {
        throw new InvalidArgumentException(project_validation_message('Invalid assignee.'));
    }
    $due_date = project_card_normalize_due_date($due_date);
    $priority = project_priority_normalize($priority);
    $created_by = project_board_normalize_id($created_by);
    if ($created_by <= 0) {
        throw new InvalidArgumentException(project_validation_message('Card owner is required.'));
    }

    // A card never starts completed: the final column of an enabled board is reached only through movement.
    $pdo = get_db();
    $own = !$pdo->inTransaction();
    if ($own) $pdo->beginTransaction();
    try {
        $board = db_fetch_one('SELECT * FROM project_boards WHERE id=? LOCK IN SHARE MODE', [$board_id]);
        $list = db_fetch_one('SELECT * FROM project_lists WHERE id=? AND board_id=?', [$list_id, $board_id]);
        if (!empty($board['workspace_enabled']) && !empty($list['is_done'])) {
            throw new DomainException(project_validation_message('Create the task in another column, then complete it.'), 409);
        }
        $sort_order = $sort_order ?? project_card_next_sort_order($list_id);
        $id = (int) db_insert('project_cards', [
            'board_id' => $board_id,
            'list_id' => $list_id,
            'title' => $title,
            'description' => trim((string) $description) !== '' ? trim((string) $description) : null,
            'assignee_id' => $assignee_id,
            'due_date' => $due_date,
            'priority' => $priority,
            'sort_order' => max(0, (int) $sort_order),
            'created_by' => $created_by,
        ]);
        if ($own) $pdo->commit();
        return $id;
    } catch (Throwable $error) {
        if ($own && $pdo->inTransaction()) $pdo->rollBack();
        throw $error;
    }
}

function project_card_next_sort_order(int $list_id): int
{
    $list_id = project_board_normalize_id($list_id);
    $row = db_fetch_one(
        "SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM project_cards WHERE list_id = ?",
        [$list_id]
    );
    return (int) ($row['next_order'] ?? 0);
}

function project_card_update(int $card_id, string $title, ?string $description, ?int $assignee_id, $due_date, $priority): bool
{
    $card_id = project_board_normalize_id($card_id);
    $card = $card_id > 0 ? project_card_get($card_id) : null;
    if (!$card) {
        return false;
    }

    $assignee_id = project_card_validate_assignee($assignee_id);
    if (!project_assignee_valid_for_board($assignee_id, (int) ($card['board_id'] ?? 0))) {
        throw new InvalidArgumentException(project_validation_message('Invalid assignee.'));
    }

    db_update('project_cards', [
        'title' => project_card_validate_title($title),
        'description' => trim((string) $description) !== '' ? trim((string) $description) : null,
        'assignee_id' => $assignee_id,
        'due_date' => project_card_normalize_due_date($due_date),
        'priority' => project_priority_normalize($priority),
    ], 'id = ?', [$card_id]);

    return true;
}

/**
 * Move a card to another list (or reorder within the same list).
 *
 * $order must be the full ordered card id list of the target list after the
 * move; the target list is renumbered from 1. Other lists keep their order
 * (gaps are fine because sorting falls back to created_at).
 */
function project_card_move(int $card_id, int $to_list_id, array $order): bool
{
    $card = project_card_get($card_id);
    if (!$card) {
        return false;
    }

    $board_id = (int) ($card['board_id'] ?? 0);
    if (!project_list_belongs_to_board($to_list_id, $board_id)) {
        return false;
    }

    $position = $card['sort_order'];
    if (!$order && (int)$card['list_id'] !== $to_list_id) {
        $position = project_card_next_sort_order($to_list_id);
    }
    db_update('project_cards', ['list_id' => $to_list_id, 'sort_order' => $position], 'id = ?', [$card_id]);

    $position = 1;
    foreach ($order as $ordered_card_id) {
        $ordered_card_id = project_board_normalize_id($ordered_card_id);
        if ($ordered_card_id <= 0) {
            continue;
        }
        // Only renumber cards that belong to the target list of the same board.
        $ordered_card = project_card_get($ordered_card_id);
        if (!$ordered_card || (int)$ordered_card['list_id'] !== $to_list_id || (int)$ordered_card['board_id'] !== $board_id) {
            continue;
        }
        db_update('project_cards', ['sort_order' => $position], 'id = ?', [$ordered_card_id]);
        $position++;
    }

    return true;
}

function project_card_delete(int $card_id): bool
{
    return project_delete_object('card', $card_id);
}

function project_card_belongs_to_board(int $card_id, int $board_id): bool
{
    $card = project_card_get($card_id);
    return $card !== null && (int) ($card['board_id'] ?? 0) === $board_id;
}

/**
 * Project card detail support (Phase 2): comments, checklists, attachments.
 * All storage lives in module-owned project_card_* tables; cards never
 * touch the ticket attachments/comments tables.
 */

function project_card_preview_description(?string $description): string
{
    $description = trim((string) $description);
    if ($description === '') {
        return '';
    }
    $flattened = preg_replace(
        '/<\/?(?:p|div|li|h[1-6]|ul|ol|blockquote|pre|br)[^>]*>/i',
        ' ',
        $description
    ) ?? $description;
    $plain = trim(strip_tags($flattened));
    return preg_replace('/\s+/u', ' ', $plain) ?: '';
}

/**
 * Render a card description as safe HTML for previews and the detail modal.
 *
 * Rich text (Quill) is stored as HTML; only a strict element/attribute
 * allowlist survives (formatting, links and structure — no scripts, no
 * event handlers). Plain text descriptions get newlines converted to
 * <br> so both composer styles render the same way.
 */
function project_card_description_html(?string $description): string
{
    $description = trim((string) $description);
    if ($description === '') {
        return '';
    }

    if (!str_contains($description, '<')) {
        return nl2br(e($description));
    }

    $allowed_elements = [
        'p' => true, 'br' => true, 'strong' => true, 'b' => true, 'em' => true, 'i' => true,
        'u' => true, 's' => true, 'strike' => true, 'ul' => true, 'ol' => true, 'li' => true,
        'blockquote' => true, 'pre' => true, 'h1' => true, 'h2' => true, 'h3' => true,
        'h4' => true, 'h5' => true, 'h6' => true, 'span' => true, 'a' => true,
    ];
    $allowed_attributes = [
        'a' => ['href' => true],
    ];

    $dom = new DOMDocument();
    libxml_use_internal_errors(true);
    // Wrap in a root div; ignore the doctype/html scaffolding libxml adds.
    $dom->loadHTML(
        '<?xml encoding="UTF-8"><div id="project-desc-root">' . $description . '</div>',
        LIBXML_HTML_NOIMPLIED | LIBXML_HTML_NODEFDTD
    );
    libxml_clear_errors();

    $xpath = new DOMXPath($dom);
    $root = $xpath->query('//*[@id="project-desc-root"]')->item(0);
    if (!$root) {
        return '';
    }

    $remove_queue = [];

    foreach ($xpath->query('descendant::*', $root) as $node) {
        $tag = strtolower($node->nodeName);

        if ($tag === 'script' || $tag === 'style' || $tag === 'iframe' || $tag === 'object' || $tag === 'embed' || $tag === 'form' || $tag === 'input' || $tag === 'button' || $tag === 'video' || $tag === 'audio' || $tag === 'link' || $tag === 'meta') {
            $remove_queue[] = $node;
            continue;
        }

        if (!isset($allowed_elements[$tag])) {
            // Unwrap disallowed elements, keeping their text content.
            $fragment = $dom->createDocumentFragment();
            while ($node->firstChild) {
                $fragment->appendChild($node->firstChild);
            }
            $node->parentNode->replaceChild($fragment, $node);
            continue;
        }

        $allowed = $allowed_attributes[$tag] ?? [];
        foreach (iterator_to_array($node->attributes) as $attribute) {
            $attr_name = strtolower($attribute->nodeName);
            if ($attr_name === 'style' || str_starts_with($attr_name, 'on') || !isset($allowed[$attr_name])) {
                $node->removeAttribute($attribute->nodeName);
                continue;
            }
            if ($attr_name === 'href') {
                $href = strtolower(trim((string) $attribute->nodeValue));
                if (str_starts_with($href, 'javascript:') || str_starts_with($href, 'data:')) {
                    $node->removeAttribute($attribute->nodeName);
                }
            }
        }
    }

    foreach ($remove_queue as $node) {
        $node->parentNode->removeChild($node);
    }

    $html = '';
    foreach ($root->childNodes as $child) {
        $html .= $dom->saveHTML($child);
    }

    return $html;
}

function project_comment_validate_body($body): string
{
    $body = trim((string) $body);
    if ($body === '') {
        throw new InvalidArgumentException(project_validation_message('Comment body is required.'));
    }
    return $body;
}

function project_card_comment_create(int $card_id, int $author_id, string $body): int
{
    $card_id = project_board_normalize_id($card_id);
    if ($card_id <= 0 || !project_card_get($card_id)) {
        throw new InvalidArgumentException(project_validation_message('Card not found.'));
    }
    $author_id = project_board_normalize_id($author_id);
    if ($author_id <= 0) {
        throw new InvalidArgumentException(project_validation_message('Comment author is required.'));
    }
    $body = project_comment_validate_body($body);

    return (int) db_insert('project_card_comments', [
        'card_id' => $card_id,
        'author_id' => $author_id,
        'body' => $body,
    ]);
}

function project_card_comment_update(int $comment_id, string $body): bool
{
    $comment_id = project_board_normalize_id($comment_id);
    if ($comment_id <= 0 || !project_card_comment_get($comment_id)) {
        return false;
    }

    db_update('project_card_comments', ['body' => project_comment_validate_body($body)], 'id = ?', [$comment_id]);
    return true;
}

function project_card_comment_delete(int $comment_id): bool
{
    $comment_id = project_board_normalize_id($comment_id);
    if ($comment_id <= 0 || !project_card_comment_get($comment_id)) {
        return false;
    }

    db_delete('project_card_comments', 'id = ?', [$comment_id]);
    return true;
}

/**
 * Comments are internal by construction (the module is staff-only).
 * The author edits their own comment; author or admin may delete.
 */
function project_card_comment_can_modify(array $comment, ?array $user, bool $for_delete = false): bool
{
    if (!$user || empty($user['id'])) {
        return false;
    }
    if ((int) ($comment['author_id'] ?? 0) === (int) ($user['id'] ?? 0)) {
        return true;
    }
    if ($for_delete && in_array((string) ($user['role'] ?? ''), ['admin'], true)) {
        return true;
    }
    return false;
}

function project_card_comment_get(int $comment_id): ?array
{
    $comment_id = project_board_normalize_id($comment_id);
    if ($comment_id <= 0 || !project_card_comments_table_exists()) {
        return null;
    }

    $comment = db_fetch_one("SELECT * FROM project_card_comments WHERE id = ?", [$comment_id]);
    return $comment ?: null;
}

function project_card_comments_for_card(int $card_id): array
{
    $card_id = project_board_normalize_id($card_id);
    if ($card_id <= 0 || !project_card_comments_table_exists()) {
        return [];
    }

    return db_fetch_all(
        "SELECT c.*, u.first_name, u.last_name, u.email AS author_email
         FROM project_card_comments c
         LEFT JOIN users u ON u.id = c.author_id
         WHERE c.card_id = ?
         ORDER BY c.created_at ASC, c.id ASC",
        [$card_id]
    );
}

function project_card_checklist_validate_name($name): string
{
    $name = trim((string) $name);
    if ($name === '') {
        throw new InvalidArgumentException(project_validation_message('Checklist name is required.'));
    }
    if (function_exists('mb_strlen') ? mb_strlen($name) > 255 : strlen($name) > 255) {
        throw new InvalidArgumentException(project_validation_message('Checklist name is too long.'));
    }
    return $name;
}

function project_card_checklist_create(int $card_id, string $name): int
{
    $card_id = project_board_normalize_id($card_id);
    if ($card_id <= 0 || !project_card_get($card_id)) {
        throw new InvalidArgumentException(project_validation_message('Card not found.'));
    }
    $name = project_card_checklist_validate_name($name);

    return (int) db_insert('project_card_checklists', [
        'card_id' => $card_id,
        'name' => $name,
        'sort_order' => project_card_checklist_next_sort_order($card_id),
    ]);
}

function project_card_checklist_update(int $checklist_id, string $name): bool
{
    $checklist_id = project_board_normalize_id($checklist_id);
    if ($checklist_id <= 0 || !project_card_checklist_get($checklist_id)) {
        return false;
    }

    db_update('project_card_checklists', ['name' => project_card_checklist_validate_name($name)], 'id = ?', [$checklist_id]);
    return true;
}

function project_card_checklist_delete(int $checklist_id): bool
{
    $checklist_id = project_board_normalize_id($checklist_id);
    if ($checklist_id <= 0 || !project_card_checklist_get($checklist_id)) {
        return false;
    }

    db_delete('project_card_checklists', 'id = ?', [$checklist_id]);
    return true;
}

function project_card_checklist_get(int $checklist_id): ?array
{
    $checklist_id = project_board_normalize_id($checklist_id);
    if ($checklist_id <= 0 || !project_card_checklists_table_exists()) {
        return null;
    }

    $checklist = db_fetch_one("SELECT * FROM project_card_checklists WHERE id = ?", [$checklist_id]);
    return $checklist ?: null;
}

function project_card_checklist_next_sort_order(int $card_id): int
{
    $card_id = project_board_normalize_id($card_id);
    $row = db_fetch_one(
        "SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM project_card_checklists WHERE card_id = ?",
        [$card_id]
    );
    return (int) ($row['next_order'] ?? 0);
}

/**
 * Progress of a checklist item set: ['done' => n, 'total' => m].
 */
function project_card_checklist_progress(array $items): array
{
    $total = count($items);
    $done = 0;
    foreach ($items as $item) {
        if (!empty($item['is_checked'])) {
            $done++;
        }
    }
    return ['done' => $done, 'total' => $total];
}

/**
 * Nest card checklist items into their checklists (pure view model).
 */
function project_checklists_model(array $checklists, array $items): array
{
    $by_checklist = [];
    foreach ($checklists as $checklist) {
        $by_checklist[(int) ($checklist['id'] ?? 0)] = $checklist;
    }

    foreach ($items as $item) {
        $checklist_key = (int) ($item['checklist_id'] ?? 0);
        if (!isset($by_checklist[$checklist_key])) {
            continue;
        }
        $by_checklist[$checklist_key]['items'][] = $item;
    }

    foreach ($by_checklist as $key => $checklist) {
        $by_checklist[$key]['items'] = $by_checklist[$key]['items'] ?? [];
        $by_checklist[$key]['progress'] = project_card_checklist_progress($by_checklist[$key]['items']);
    }

    return $by_checklist;
}

function project_card_checklists_for_card(int $card_id): array
{
    $card_id = project_board_normalize_id($card_id);
    if ($card_id <= 0 || !project_card_checklists_table_exists()) {
        return [];
    }

    $checklists = db_fetch_all(
        "SELECT * FROM project_card_checklists WHERE card_id = ? ORDER BY sort_order ASC, id ASC",
        [$card_id]
    );
    if (!$checklists) {
        return [];
    }

    $items = db_fetch_all(
        "SELECT * FROM project_card_checklist_items
         WHERE checklist_id IN (SELECT id FROM project_card_checklists WHERE card_id = ?)
         ORDER BY sort_order ASC, id ASC",
        [$card_id]
    );

    $model = project_checklists_model($checklists, $items ?: []);
    return array_values($model);
}

function project_card_checklist_item_create(int $checklist_id, string $name): int
{
    $checklist_id = project_board_normalize_id($checklist_id);
    if ($checklist_id <= 0 || !project_card_checklist_get($checklist_id)) {
        throw new InvalidArgumentException(project_validation_message('Checklist not found.'));
    }
    $name = project_card_checklist_validate_name($name);

    return (int) db_insert('project_card_checklist_items', [
        'checklist_id' => $checklist_id,
        'name' => $name,
        'sort_order' => project_card_checklist_item_next_sort_order($checklist_id),
    ]);
}

function project_card_checklist_item_toggle(int $item_id, bool $is_checked): bool
{
    $item_id = project_board_normalize_id($item_id);
    if ($item_id <= 0 || !project_card_checklist_item_get($item_id)) {
        return false;
    }

    db_update('project_card_checklist_items', ['is_checked' => $is_checked ? 1 : 0], 'id = ?', [$item_id]);
    return true;
}

function project_card_checklist_item_delete(int $item_id): bool
{
    $item_id = project_board_normalize_id($item_id);
    if ($item_id <= 0 || !project_card_checklist_item_get($item_id)) {
        return false;
    }

    db_delete('project_card_checklist_items', 'id = ?', [$item_id]);
    return true;
}

function project_card_checklist_item_get(int $item_id): ?array
{
    $item_id = project_board_normalize_id($item_id);
    if ($item_id <= 0 || !project_card_checklist_items_table_exists()) {
        return null;
    }

    $item = db_fetch_one("SELECT * FROM project_card_checklist_items WHERE id = ?", [$item_id]);
    return $item ?: null;
}

function project_card_checklist_item_next_sort_order(int $checklist_id): int
{
    $checklist_id = project_board_normalize_id($checklist_id);
    $row = db_fetch_one(
        "SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM project_card_checklist_items WHERE checklist_id = ?",
        [$checklist_id]
    );
    return (int) ($row['next_order'] ?? 0);
}

function project_card_attachments_for_card(int $card_id): array
{
    $card_id = project_board_normalize_id($card_id);
    if ($card_id <= 0 || !project_card_attachments_table_exists()) {
        return [];
    }

    return db_fetch_all(
        "SELECT a.*, u.first_name, u.last_name, u.email AS uploader_email
         FROM project_card_attachments a
         LEFT JOIN users u ON u.id = a.uploaded_by
         WHERE a.card_id = ?
         ORDER BY a.created_at ASC, a.id ASC",
        [$card_id]
    );
}

function project_card_attachment_delete(int $attachment_id): bool
{
    $attachment_id = project_board_normalize_id($attachment_id);
    if ($attachment_id <= 0 || !project_card_attachments_table_exists()) {
        return false;
    }

    $attachment = db_fetch_one("SELECT * FROM project_card_attachments WHERE id = ?", [$attachment_id]);
    if (!$attachment) {
        return false;
    }

    if (function_exists('delete_attachment_file')) {
        delete_attachment_file((string) ($attachment['filename'] ?? ''));
    }

    db_delete('project_card_attachments', 'id = ?', [$attachment_id]);
    return true;
}

/**
 * Full card detail view model: card + comments + checklists + attachments.
 */
function project_card_detail_model(int $card_id): ?array
{
    $card = project_card_get($card_id);
    if (!project_can_read_card($card)) {
        return null;
    }

    $card['priority'] = project_priority_normalize((string) ($card['priority'] ?? ''));
    $board = project_board_get($card['board_id']);
    $card['workspace_enabled'] = !empty($board['workspace_enabled']);
    $card['board_name'] = $board['name'];
    $card['front_name'] = null;
    if ($card['workspace_enabled'] && !empty($card['front_id'])) {
        $front = db_fetch_one('SELECT name FROM project_fronts WHERE id=? AND board_id=?', [$card['front_id'], $board['id']]);
        $card['front_name'] = $front['name'] ?? null;
    }

    $attachments = project_card_attachments_for_card($card_id);
    if (function_exists('attachment_download_url')) {
        foreach ($attachments as $key => $attachment) {
            $attachments[$key]['download_url'] = attachment_download_url($attachment);
        }
    }

    return [
        'card' => $card,
        'time' => function_exists('project_card_time_model') && table_exists('project_card_ticket_links')
            ? project_card_time_model($card, $board, current_user()) : null,
        'history' => table_exists('project_card_history') ? project_card_history($card_id,current_user()) : [],
        'final_list_id' => $card['workspace_enabled'] && !$board['is_archived'] && !$card['is_archived']
            ? (int)(db_fetch_one('SELECT id FROM project_lists WHERE board_id=? AND is_done=1',[$card['board_id']])['id'] ?? 0) : 0,
        'actions' => ['can_execute' => in_array(project_workspace_role($board), ['manager','contributor'], true)],
        'blockers' => $card['workspace_enabled'] ? project_workspace_card_blockers($card_id) : [],
        'assignee_options' => $card['workspace_enabled'] ? project_assignee_options_for_board($board['id']) : [],
        'description_html' => project_card_description_html((string) ($card['description'] ?? '')),
        'comments' => project_card_comments_for_card($card_id),
        'checklists' => project_card_checklists_for_card($card_id),
        'attachments' => $attachments,
    ];
}
/**
 * "My cards" summary for the Work page and the app feed (Fase 2 item 3).
 *
 * Staff-only by construction: open cards assigned to the user in boards that
 * are not archived. Clients never reach this model.
 */
function project_card_work_summary(array $user, int $limit = 5, int $page = 1, string $search = ''): array
{
    if (in_array((string) ($user['role'] ?? ''), ['admin', 'agent'], true) === false) {
        return ['count' => 0, 'overdue_count' => 0, 'items' => []];
    }

    $user_id = (int) ($user['id'] ?? 0);
    if ($user_id <= 0 || !project_cards_table_exists()) {
        return ['count' => 0, 'overdue_count' => 0, 'items' => []];
    }

    $archived_guard = project_card_archived_column_exists() ? ' AND pc.is_archived = 0' : '';
    $pilot = column_exists('project_boards', 'workspace_enabled') && column_exists('project_cards', 'front_id');
    $scoped = "FROM project_cards pc
               JOIN project_boards pb ON pb.id = pc.board_id "
        . ($pilot ? 'JOIN project_lists pl ON pl.id=pc.list_id LEFT JOIN project_fronts pf ON pf.id=pc.front_id ' : '')
        . "WHERE pc.assignee_id = ? AND pb.is_archived = 0" . $archived_guard
        . ($pilot ? ' AND (pb.workspace_enabled=0 OR pl.is_done=0)' : '')
        . ' AND ' . project_board_scope_sql('pb', $user)
        . ' AND ' . project_front_scope_sql('pc.board_id', 'pc.front_id', $user);
    $params = [$user_id];
    $all_counts = null;
    if ($search !== '') {
        $all_counts = db_fetch_one('SELECT COUNT(*) AS total, SUM(pc.due_date < NOW()) AS overdue ' . $scoped, $params);
        $scoped .= ' AND pc.title LIKE ?';
        $params[] = '%' . project_board_filter_escape_like($search) . '%';
    }
    $count_row = db_fetch_one('SELECT COUNT(*) AS total, SUM(pc.due_date < NOW()) AS overdue, '
        . ($pilot ? 'MAX(pb.workspace_enabled)' : '0') . ' AS has_workspace ' . $scoped, $params);

    $limit = max(1, min(20, $limit));
    $items = db_fetch_all(
        'SELECT pc.id, pc.title, pc.board_id, pb.name AS board_name, pc.due_date, '
            . ($pilot ? 'pb.workspace_enabled, IF(pb.workspace_enabled,pf.name,NULL) AS front_name ' : '0 AS workspace_enabled,NULL AS front_name ')
            . $scoped
            . ' ORDER BY (pc.due_date IS NULL) ASC, pc.due_date ASC, pc.id DESC LIMIT ' . $limit . ' OFFSET ' . (($page - 1) * $limit),
        $params
    );

    foreach ($items as $key => $item) {
        $due = (string) ($item['due_date'] ?? '');
        $items[$key]['is_overdue'] = $due !== '' && strtotime($due) < time();
        $items[$key]['due_display'] = $due === '' ? '' : format_date($due, 'd/m/Y');
        $items[$key]['url'] = url('project', ['board_id'=>(int) $item['board_id'], 'tab'=>'board', 'card_id'=>(int) $item['id']]);
    }

    return [
        'count' => (int) ($count_row['total'] ?? 0),
        'overdue_count' => (int) ($count_row['overdue'] ?? 0),
        'all_open' => (int) (($all_counts ?? $count_row)['total'] ?? 0),
        'all_overdue' => (int) (($all_counts ?? $count_row)['overdue'] ?? 0),
        'has_workspace' => !empty($count_row['has_workspace']),
        'items' => $items,
    ];
}

/**
 * Due alert candidates for the notification sweep (Fase 2 item 3).
 *
 * Only cards with an assignee in non-archived boards: due_soon within the
 * next window, overdue already past. Consumers pair these candidates with
 * should_send_project_card_email() before sending anything.
 */
function project_card_due_alert_candidates(int $soon_minutes = 30): array
{
    if (!project_cards_table_exists()) {
        return ['due_soon' => [], 'overdue' => []];
    }

    $soon_minutes = max(1, min(1440, $soon_minutes));

    $archived_guard = project_card_archived_column_exists() ? ' AND pc.is_archived = 0' : '';
    $pilot = column_exists('project_lists','is_done');
    $scoped = "FROM project_cards pc JOIN project_boards pb ON pb.id=pc.board_id "
        . ($pilot ? 'JOIN project_lists pl ON pl.id=pc.list_id ' : '')
        . 'WHERE pb.is_archived=0 AND pc.assignee_id IS NOT NULL AND pc.assignee_id>0'
        . ($pilot ? ' AND (pb.workspace_enabled=0 OR pl.is_done=0)' : '') . $archived_guard;

    $due_soon = db_fetch_all(
        'SELECT pc.*, pb.name AS board_name '
            . $scoped
            . ' AND pc.due_date IS NOT NULL AND pc.due_date >= NOW()
               AND pc.due_date <= NOW() + INTERVAL ' . (int) $soon_minutes . ' MINUTE
               ORDER BY pc.due_date ASC, pc.id DESC'
    );
    $overdue = db_fetch_all(
        'SELECT pc.*, pb.name AS board_name '
            . $scoped
            . ' AND pc.due_date IS NOT NULL AND pc.due_date < NOW()
               ORDER BY pc.due_date ASC, pc.id DESC'
    );

    $visible_to_assignee = static function (array $card): bool {
        $assignee = get_user((int) $card['assignee_id']);
        return $assignee && !empty($assignee['is_active']) && project_can_read_card($card, $assignee);
    };
    return ['due_soon' => array_values(array_filter($due_soon, $visible_to_assignee)),
        'overdue' => array_values(array_filter($overdue, $visible_to_assignee))];
}
