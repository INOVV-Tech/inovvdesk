<?php
/** Workspace forms post to the same board URL, including its active tab. */
$form = static function (string $action): void {
    echo '<form method="post" class="space-y-2 mb-4" enctype="multipart/form-data">'
        . csrf_field() . '<input type="hidden" name="project_action" value="' . e($action) . '">';
};
$select = static function (string $label, string $name, array $options, $current = null): void {
    echo '<label class="block">' . e($label) . '<select class="form-select" name="' . e($name) . '" required>';
    foreach ($options as $value => $text) {
        echo '<option value="' . e((string) $value) . '"' . ((string) $current === (string) $value ? ' selected' : '') . '>' . e($text) . '</option>';
    }
    echo '</select></label>';
};
$submit = static function (string $label): void {
    echo '<button class="fd-button fd-button--secondary fd-button--sm" type="submit">' . e($label) . '</button></form>';
};
$roles = ['viewer'=>t('View project'),'contributor'=>t('Contribute'),'manager'=>t('Manage project access')];
if ($project_workspace_error) {
    echo '<p role="alert" class="fd-card">' . e($project_workspace_error) . '</p>';
}
if (!$workspace_enabled && $user['role'] !== 'admin') {
    return;
}
if ($user['role'] === 'admin' || $project_role === 'manager') {
    $people = array_column(project_workspace_people(), 'name', 'id');
}
$list_options = array_column($project_lists, 'name', 'id');
if (!$workspace_enabled): ?>
    <details class="fd-card p-4 mb-4"><summary><?= e(t('Enable project pilot')) ?></summary>
        <?php $form('activate');
        $select(t('Company'),'organization_id',[0=>t('No company')] + array_column(get_organizations(),'name','id'), $project_board['organization_id'] ?? 0);
        $select(t('Project lead'),'manager_id',[''=>t('Select')] + $people, $project_board['manager_id'] ?? '');
        $select(t('Final column'),'final_list_id',[''=>t('Select')] + $list_options);
        foreach ($project_members as $member) {
            $select(trim($member['first_name'] . ' ' . $member['last_name']), 'roles[' . $member['id'] . ']', $roles, $member['project_role'] ?? 'viewer');
        } ?>
        <label class="block"><input type="checkbox" name="members_reviewed" value="1" required> <?= e(t('I have reviewed the company, members and roles.')) ?></label>
        <?php $submit(t('Enable pilot')); ?>
    </details>
    <?php return;
endif;
$fronts = $project_fronts;
$front_options = [0=>t('No workstream')] + array_column($fronts,'name','id');
$deliveries = project_workspace_deliveries($project_board_id);
$delivery_options = [0=>t('No delivery')] + array_column($deliveries,'name','id');

$render_card_organization = static function () use ($form, $select, $submit, $front_options, $delivery_options): void {
    ?>
        <details data-card-organization class="project-card-detail-section" hidden><summary><?= e(t('Organize card')) ?></summary>
            <?php $form('card-scope'); ?><input type="hidden" name="card_id"><?php
            $select(t('Workstream'),'front_id',$front_options); $select(t('Delivery'),'delivery_id',$delivery_options); $submit(t('Save assignments')); ?>
            <?php $form('block'); ?><input type="hidden" name="card_id">
            <label class="block"><?= e(t('Reason')) ?> <input class="form-input" name="reason" required></label>
            <label class="block"><?= e(t('Next action owner')) ?> <input class="form-input" name="next_actor" required></label>
            <?php $submit(t('Mark as waiting')); ?>
        </details>
    <?php
};
?>
<nav data-project-workspace-tabs aria-label="<?= e(t('Project')) ?>" class="fd-segmented mb-4">
    <a class="fd-segmented__item" href="<?= e(url('project',['board_id'=>$project_board_id,'tab'=>'general'])) ?>" <?= $workspace_general ? 'aria-current="page"' : '' ?>><?= e(t('Overview')) ?></a>
    <a class="fd-segmented__item" href="<?= e(url('project',['board_id'=>$project_board_id,'tab'=>'board'])) ?>" <?= !$workspace_general ? 'aria-current="page"' : '' ?>><?= e(t('Board')) ?></a>
</nav>
<?php if (!$workspace_general): ?>
    <?php if ($selected_front):
        $documents = project_workspace_documents($project_board_id, $user, $selected_front); ?>
        <section class="fd-card p-4 mb-4"><h2><?= e($front_options[$selected_front]) ?> · <?= e(t('Documentation')) ?></h2>
            <?php foreach ($documents as $doc): ?>
                <p><a href="<?= e($doc['url'] ?: attachment_download_url($doc)) ?>"><?= e($doc['title']) ?></a></p>
            <?php endforeach; ?>
        </section>
    <?php endif; ?>
    <?php return; endif;
$manager = get_user((int) $project_board['manager_id']);
$documents = project_workspace_documents($project_board_id, $user);
$blockers = $project_blockers;
$next = project_workspace_next_deliveries([$project_board_id], $user)[$project_board_id] ?? null;
?>
<div class="project-overview">
    <section data-project-objective class="project-context"><h2><?= e(t('Project objective')) ?></h2>
        <p><?= nl2br(e($project_board['objective'])) ?></p><p><?= e(t('Project lead')) ?> · <?= e(trim(($manager['first_name'] ?? '') . ' ' . ($manager['last_name'] ?? ''))) ?></p>
    </section>
    <div class="project-priorities">
        <div class="project-upcoming"><?php project_render_next_delivery($project_board_id, $next, $project_role === 'manager'); ?></div>
        <section data-project-blockers class="project-blockers"><h2><?= e(t('Blockers')) ?></h2>
            <?php if (!$blockers): ?><p><?= e(t('No visible blockers')) ?></p><?php endif; ?>
            <?php foreach ($blockers as $blocker): ?>
                <p class="project-blocker-item"><a href="<?= e(url('project',['board_id'=>$project_board_id,'tab'=>'board','card_id'=>$blocker['card_id']])) ?>"><?= e($blocker['title']) ?></a>
                    <span><?= e($blocker['reason']) ?></span>
                    <small><?= e(t('Next action owner')) ?> · <?= e($blocker['next_actor']) ?></small>
                    <time datetime="<?= e(str_replace(' ', 'T', $blocker['started_at'])) ?>"><?= e(format_date($blocker['started_at'])) ?></time></p>
                <?php if ($project_role !== 'viewer') { $form('resolve'); ?>
                    <input type="hidden" name="card_id" value="<?= (int) $blocker['card_id'] ?>">
                    <?php $submit(t('Resolve blocker')); } ?>
            <?php endforeach; ?>
        </section>
    </div>
    <?php if (empty($project_board['parent_board_id'])) require __DIR__ . '/project-subprojects.php'; ?>
    <?php if ($deliveries): ?>
        <section class="fd-card p-4"><h2><?= e(t('Deliveries')) ?></h2>
            <ul class="project-delivery-list"><?php foreach ($deliveries as $delivery): ?><li>
                <strong><?= e($delivery['name']) ?></strong>
                <time datetime="<?= e($delivery['due_date']) ?>"><?= e(format_date($delivery['due_date'], 'd/m/Y')) ?></time>
                <span><?= e($delivery['owner_name']) ?></span>
                <span><?= e($delivery['status'] === 'delivered' ? t('Delivered') : t('Open')) ?></span>
            </li><?php endforeach; ?></ul>
        </section>
    <?php endif; ?>
    <?php require __DIR__ . '/project-period.php'; ?>
    <?php if ($documents): ?><section class="fd-card p-4"><h2><?= e(t('Documentation')) ?></h2>
        <?php foreach ($documents as $doc): ?>
            <p><a href="<?= e($doc['url'] ?: attachment_download_url($doc)) ?>"><?= e($doc['title']) ?></a> <?= e($doc['front_name'] ?? '') ?></p>
        <?php endforeach; ?>
    </section><?php endif; ?>
    <?php if ($fronts): ?><section class="fd-card p-4"><h2><?= e(t('Workstreams')) ?></h2>
        <ul><?php foreach ($fronts as $front): ?><li><a href="<?= e(url('project',['board_id'=>$project_board_id,'tab'=>'board','front_id'=>$front['id']])) ?>"><?= e($front['name']) ?></a></li><?php endforeach; ?></ul>
    </section><?php endif; ?>
    <?php if ($project_role === 'manager'): ?>
        <details class="fd-card p-4" data-project-settings><summary><?= e(t('Manage project')) ?></summary>
            <?php $form('settings');
            if (!$project_board['organization_id']) {
                $companies = array_column(get_organizations(),'name','id');
                $allowed = user_selectable_organization_ids($user);
                if ($allowed !== null) $companies = array_intersect_key($companies,array_flip($allowed));
                $select(t('Company'),'organization_id',[0=>t('No company')] + $companies,0);
            } ?>
            <label class="block"><?= e(t('Objective')) ?> <textarea name="objective" class="form-input"><?= e($project_board['objective']) ?></textarea></label>
            <?php $select(t('Project lead'),'manager_id',$people,$project_board['manager_id']); $submit(t('Save project')); ?>
            <?php $form('role'); $select(t('Person'),'user_id',$people); $select(t('Role'),'role',$roles); $submit(t('Save role')); ?>
            <?php $form('final-list'); $final = array_values(array_filter($project_lists,static fn($l)=>!empty($l['is_done'])));
            $select(t('Final column'),'final_list_id',$list_options,$final[0]['id'] ?? null); $submit(t('Save final column')); ?>
            <?php $form('front'); ?>
            <label class="block"><?= e(t('New workstream')) ?> <input class="form-input" name="name" required></label>
            <?php $select(t('Visibility'),'visibility',['shared'=>t('Shared workstream'),'restricted'=>t('Restricted workstream')]); $submit(t('Add workstream')); ?>
            <?php if ($fronts) { $form('front-member'); $select(t('Workstream'),'front_id',array_column($fronts,'name','id'));
                $select(t('Member'),'user_id',$people); $select(t('Access'),'grant',[1=>t('Grant'),0=>t('Revoke')]); $submit(t('Update access')); } ?>
            <?php $form('delivery'); ?>
            <label class="block"><?= e(t('New delivery')) ?> <input class="form-input" name="name" data-delivery-name required></label>
            <label class="block"><?= e(t('Delivery date')) ?> <input class="form-input" type="date" name="due_date" required></label>
            <?php $select(t('Delivery owner'),'owner_id',$people); $submit(t('Add delivery')); ?>
            <?php $form('document'); ?>
            <label class="block"><?= e(t('Document title')) ?> <input class="form-input" name="title" required></label>
            <label class="block"><?= e(t('Link')) ?> <input class="form-input" type="url" name="url"></label>
            <label class="block"><?= e(t('File')) ?> <input type="file" name="file"></label>
            <?php $select(t('Document workstream'),'front_id',[0=>t('Whole project')] + array_column($fronts,'name','id')); $submit(t('Add document')); ?>
            <?php if ($user['role'] === 'admin') { $form('pause'); $submit(t('Disable pilot')); } ?>
        </details>
    <?php endif; ?>
</div>
