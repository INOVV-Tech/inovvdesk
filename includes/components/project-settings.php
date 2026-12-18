<?php
// Each section contains independent forms, with one submit button per change.
$section = static function (string $id, string $title, string $icon) use ($active_section, $posted_section, $project_workspace_error): void {
    ?>
    <details class="project-settings-section" name="project-settings-section" id="project-settings-<?= e($id) ?>"
             <?= ($active_section ?? 'profile') === $id ? 'open' : '' ?>>
        <summary><?= get_icon($icon, 'w-4 h-4') ?><span><?= e($title) ?></span><?= get_icon('chevron-down', 'project-settings-chevron') ?></summary>
        <?php if ($posted_section === $id && $project_workspace_error): ?>
            <p role="alert" class="project-settings-error"><?= e($project_workspace_error) ?></p>
        <?php endif; ?>
    <?php
};
$prior = static function (string $action, string $field, $default = '') use ($posted_action, $project_workspace_error) {
    $value = $_POST[$field] ?? null;
    return $project_workspace_error && $action === $posted_action && is_string($value) ? $value : $default;
};
$settings_form = static function (string $action) use ($form, $settings_sections): void {
    $form($action, 'project-settings-' . $settings_sections[$action]);
};
$choose = ['' => t('Select')];
?>
<details class="fd-card project-settings" data-project-settings <?= $active_section ? 'open' : '' ?>>
    <summary><?= e(t('Manage project')) ?><?= get_icon('chevron-down', 'project-settings-chevron') ?></summary>
    <?php $section('profile', t('Project details'), 'edit'); ?>
        <?php $settings_form('settings'); ?>
        <label class="project-settings-wide"><?= e(t('Objective')) ?>
            <textarea name="objective" class="form-input" rows="2"><?= e($prior('settings', 'objective', $project_board['objective'])) ?></textarea>
        </label>
        <?php
        $select(t('Project lead'), 'manager_id', $people, $prior('settings', 'manager_id', $project_board['manager_id']));
        if (!$project_board['organization_id']) {
            $companies = array_column(get_organizations(), 'name', 'id');
            $allowed = user_selectable_organization_ids($user);
            if ($allowed !== null) $companies = array_intersect_key($companies, array_flip($allowed));
            $select(t('Company'), 'organization_id', [0 => t('No company')] + $companies, $prior('settings', 'organization_id', 0));
        }
        $submit(t('Save project')); ?>
    </details>

    <?php $section('access', t('Members & access'), 'users'); ?>
        <?php $settings_form('role'); ?>
        <h3><?= e(t('Project roles')) ?></h3>
        <?php
        $select(t('Person'), 'user_id', $choose + $people, $prior('role', 'user_id'));
        $select(t('Role'), 'role', $choose + $roles, $prior('role', 'role'));
        $submit(t('Save role')); ?>
        <?php if ($fronts): ?>
            <?php $settings_form('front-member'); ?>
            <h3><?= e(t('Workstream access')) ?></h3>
            <?php
            $select(t('Workstream'), 'front_id', $choose + array_column($fronts, 'name', 'id'), $prior('front-member', 'front_id'));
            $select(t('Member'), 'user_id', $choose + $people, $prior('front-member', 'user_id'));
            $select(t('Access'), 'grant', [1 => t('Grant'), 0 => t('Revoke')], $prior('front-member', 'grant', 1));
            $submit(t('Update access')); ?>
        <?php endif; ?>
    </details>

    <?php $section('workflow', t('Board and workstreams'), 'list'); ?>
        <?php $settings_form('final-list');
        $final = array_values(array_filter($project_lists, static fn($list) => !empty($list['is_done'])));
        $select(t('Final column'), 'final_list_id', $list_options, $prior('final-list', 'final_list_id', $final[0]['id'] ?? null));
        $submit(t('Save final column')); ?>
        <?php $settings_form('front'); ?>
        <h3><?= e(t('Add workstream')) ?></h3>
        <label><?= e(t('New workstream')) ?><input class="form-input" name="name" value="<?= e($prior('front', 'name')) ?>" required></label>
        <?php
        $select(t('Visibility'), 'visibility', ['shared' => t('Shared workstream'), 'restricted' => t('Restricted workstream')], $prior('front', 'visibility', 'shared'));
        $submit(t('Add workstream')); ?>
    </details>

    <?php $section('deliveries', t('Deliveries'), 'flag'); ?>
        <?php $settings_form('delivery'); ?>
        <label class="project-settings-wide"><?= e(t('New delivery')) ?><input class="form-input" name="name" value="<?= e($prior('delivery', 'name')) ?>" data-delivery-name required></label>
        <label><?= e(t('Delivery date')) ?><input class="form-input" type="date" name="due_date" value="<?= e($prior('delivery', 'due_date')) ?>" required></label>
        <?php
        $select(t('Delivery owner'), 'owner_id', $choose + $people, $prior('delivery', 'owner_id'));
        $submit(t('Add delivery')); ?>
    </details>

    <?php $section('documents', t('Documentation'), 'paperclip'); ?>
        <?php $settings_form('document'); ?>
        <label><?= e(t('Document title')) ?><input class="form-input" name="title" value="<?= e($prior('document', 'title')) ?>" required></label>
        <?php $select(t('Document workstream'), 'front_id', [0 => t('Whole project')] + array_column($fronts, 'name', 'id'), $prior('document', 'front_id', 0)); ?>
        <fieldset class="project-settings-wide">
            <legend><?= e(t('Add a link or upload a file')) ?></legend>
            <label><?= e(t('Link')) ?><input class="form-input" type="url" name="url" value="<?= e($prior('document', 'url')) ?>"></label>
            <label><?= e(t('File')) ?><input type="file" name="file"></label>
        </fieldset>
        <?php $submit(t('Add document')); ?>
    </details>

    <?php if ($user['role'] === 'admin'): ?>
        <?php $section('administration', t('Administration'), 'shield'); ?>
            <?php $settings_form('pause'); $submit(t('Disable pilot')); ?>
        </details>
    <?php endif; ?>
</details>
