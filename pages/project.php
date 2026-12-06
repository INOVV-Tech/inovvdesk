<?php
/**
 * Project page: board detail.
 *
 * Thin route: permission guard, read models and rendering come from modules
 * and components; all writes go through the project API handler with CSRF.
 */

$page_title = t('Project');
$page = 'project';
$user = current_user();

project_requires_staff_redirect();
ensure_project_tables();
ensure_project_detail_tables();
ensure_project_governance_tables();

$project_board_id = project_board_normalize_id($_GET['board_id'] ?? 0);
$project_board = project_board_get_visible($project_board_id);
if (!$project_board) {
    flash(t('Project not found.'), 'warning');
    header('Location: index.php?page=projects');
    exit;
}
if (!project_can_view_board($project_board, $user)) {
    flash(t('Project not found.'), 'warning');
    header('Location: index.php?page=projects');
    exit;
}

$requested_card_id = project_board_normalize_id($_GET['card_id'] ?? 0);
if ($requested_card_id) {
    $requested_card = project_card_get($requested_card_id);
    if (!$requested_card || (int) $requested_card['board_id'] !== $project_board_id || !project_can_read_card($requested_card, $user)) {
        http_response_code(404);
        echo e(t('Card unavailable.'));
        exit;
    }
}
$settings_sections = [
    'settings' => 'profile', 'role' => 'access', 'front-member' => 'access',
    'final-list' => 'workflow', 'front' => 'workflow', 'delivery' => 'deliveries',
    'document' => 'documents', 'pause' => 'administration',
];
$posted_action = $_POST['project_action'] ?? null;
$posted_section = is_string($posted_action) ? ($settings_sections[$posted_action] ?? null) : null;
$active_section = $posted_section ?? ($_GET['manage'] ?? null);
if (!in_array($active_section, $settings_sections, true)) $active_section = null;
$project_workspace_error = null;
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    require_csrf_token();
    try {
        project_workspace_save($project_board, $user, $_POST, $_FILES);
        $return_tab = ($_GET['tab'] ?? '') === 'board' ? 'board' : 'general';
        $return_params = ['board_id'=>$project_board_id, 'tab'=>$return_tab];
        if ($return_tab === 'board' && !empty($_GET['front_id'])) {
            $return_params['front_id'] = (int) $_GET['front_id'];
        }
        $anchor = '';
        if ($posted_section && $posted_action !== 'pause') {
            $return_params['manage'] = $posted_section;
            $anchor = '#project-settings-' . $posted_section;
            flash(t('Changes saved.'), 'success');
        }
        header('Location: ' . url('project', $return_params) . $anchor, true, 303);
        exit;
    } catch (Exception $error) {
        $domain_error = $error instanceof DomainException;
        http_response_code($domain_error ? (int) $error->getCode() : 400);
        $project_workspace_error = $error instanceof PDOException ? t('Could not save your changes.') : $error->getMessage();
    }
}
$workspace_enabled = !empty($project_board['workspace_enabled']);
$workspace_general = $workspace_enabled && !$requested_card_id && ($_GET['tab'] ?? 'general') !== 'board';
$project_role = project_workspace_role($project_board, $user);
$page_title = project_board_label($project_board);
$project_card_filters = project_board_filter_state_from_request($_GET);
$project_fronts = $workspace_enabled ? project_workspace_fronts($project_board_id, $user) : [];
$selected_front = $workspace_enabled ? (int) ($_GET['front_id'] ?? 0) : 0;
if ($selected_front && !in_array($selected_front, array_map('intval', array_column($project_fronts, 'id')), true)) {
    http_response_code(404);
    echo e(t('Workstream unavailable.'));
    exit;
}
if ($selected_front) {
    $project_card_filters['front_id'] = $selected_front;
}
$project_lists = project_lists_for_board($project_board_id);
$project_cards = project_cards_for_board($project_board_id, $project_card_filters);
$project_blockers = $workspace_enabled ? project_workspace_blockers($project_board_id, $user) : [];
if (!$workspace_general && $project_blockers) {
    $by_card = array_column($project_blockers, null, 'card_id');
    foreach ($project_cards as $key => $card) {
        $project_cards[$key]['blocker'] = $by_card[$card['id']] ?? null;
    }
}
$project_cards_by_list = project_board_cards_model($project_lists, $project_cards);
$project_agents = function_exists('project_assignee_options_for_board')
    ? project_assignee_options_for_board($project_board_id)
    : [];
$project_members = project_board_members_for_board($project_board_id);
$project_member_candidates = project_board_member_candidates($project_board_id);
$project_admin_can_manage_members = $workspace_enabled ? $project_role === 'manager' : project_board_admin_can_manage_members($user);
$project_archived_cards = project_archived_cards_for_board($project_board_id, $selected_front);

$parent = !empty($project_board['parent_board_id']) ? project_board_get_visible($project_board['parent_board_id']) : null;
if ($parent && !project_can_view_board($parent, $user)) $parent = null;
require_once BASE_PATH . '/includes/header.php';
?>

<section class="fd-card fd-page-section project-board-page" data-project-board data-open-card="<?= $requested_card_id ?>"
         data-app-contract-surface="project"
         data-app-contract-action="app-project-board">
    <?php project_render_board_header($project_board, $parent); ?>
    <?php require BASE_PATH . '/includes/components/project-workspace.php'; ?>
    <?php if (!$workspace_general): ?>

    <?php project_render_board_members($project_board_id, $project_members, $project_member_candidates, $project_admin_can_manage_members); ?>

    <?php project_render_board_filters($project_card_filters, $project_board_id, $project_agents, $project_fronts); ?>

    <?php if (empty($project_lists)): ?>
        <div class="projects-empty">
            <div class="projects-empty-icon"><?php echo get_icon('list-alt', 'w-10 h-10'); ?></div>
            <p class="projects-empty-title"><?php echo e(t('No lists yet')); ?></p>
            <p class="projects-empty-text"><?php echo e(t('Boards are made of lists. Add your first column to start moving cards.')); ?></p>
        </div>
        <?php if ($project_role === 'manager'): ?>
        <div class="project-board-first-list">
            <input type="text" class="form-input w-full project-list-composer-input"
                   placeholder="<?php echo e(t('List name...')); ?>"
                   aria-label="<?php echo e(t('List name')); ?>">
            <button type="button" class="fd-button fd-button--primary"
                    data-project-action="list-create">
                <?php echo e(t('Add list')); ?>
            </button>
        </div>
        <?php endif; ?>
    <?php else: ?>
        <?php project_render_board($project_lists, $project_cards_by_list, $project_role); ?>
    <?php endif; ?>

    <?php project_render_archived_column($project_archived_cards, $project_role !== 'viewer'); ?>
    <?php endif; ?>
</section>

<?php project_render_modal_templates($project_lists, $project_agents); ?>
<?php project_render_card_detail_modal($project_agents, $workspace_enabled && $project_role !== 'viewer' ? $render_card_organization : null); ?>

<script defer src="<?php echo e(foxdesk_asset_url('assets/js/project-board.js')); ?>"></script>
<link href="https://cdn.quilljs.com/1.3.7/quill.snow.css" rel="stylesheet">
<script defer src="https://cdn.quilljs.com/1.3.7/quill.min.js"></script>
<script defer src="<?= e(foxdesk_asset_url('assets/js/quill-image-upload.js')) ?>"></script>
<script defer src="<?= e(foxdesk_asset_url('assets/js/project-card-detail.js')) ?>"></script>

<?php require_once BASE_PATH . '/includes/footer.php'; ?>
