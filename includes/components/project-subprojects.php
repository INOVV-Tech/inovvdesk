<?php
$children = project_workspace_children($project_board_id, $user);
$milestones = project_workspace_next_deliveries(array_column($children, 'id'), $user);
?>
<?php if ($children): ?>
<section class="fd-card p-4" data-project-children>
    <h2><?= e(t('Subprojects')) ?></h2>
    <ul class="project-children-list">
        <?php foreach ($children as $child): $milestone = $milestones[$child['id']] ?? null; ?>
        <li>
            <div>
                <a class="project-child-link" href="<?= e(project_board_url($child)) ?>"><?= e($child['name']) ?></a>
                <small><?= e(t('Project lead')) ?> · <?= e($child['lead_name']) ?></small>
            </div>
            <div>
                <small><?= e(t('Next delivery')) ?></small>
                <?php if ($milestone): ?>
                    <?= e($milestone['name']) ?>
                    <time datetime="<?= e($milestone['due_date']) ?>"><?= e(format_date($milestone['due_date'], 'd/m/Y')) ?></time>
                <?php else: ?><?= e(t('No delivery planned')) ?><?php endif; ?>
            </div>
            <?php if ($child['blockers']): ?><span><?= e(t('Blockers')) ?> (<?= (int) $child['blockers'] ?>)</span><?php endif; ?>
        </li>
        <?php endforeach; ?>
    </ul>
</section>
<?php endif; ?>
<?php if ($project_role === 'manager'): ?>
<details class="project-child-create" <?= ($project_workspace_error && ($_POST['project_action'] ?? '') === 'subproject') ? 'open' : '' ?>>
    <summary><?= e(t('Create subproject')) ?></summary>
    <?php $form('subproject'); ?>
    <label><?= e(t('Subproject name')) ?><input class="form-input" name="name" maxlength="255" required></label>
    <?php $select(t('Project lead'), 'manager_id', [''=>t('Select')] + $people); ?>
    <fieldset>
        <legend><?= e(t('Contributors')) ?></legend>
        <p><?= e(t('Selected people can work on this subproject. Root project managers can follow its progress.')) ?></p>
        <div class="project-child-people">
            <?php foreach ($people as $person_id => $person_name): ?>
                <label><input type="checkbox" name="member_ids[]" value="<?= (int) $person_id ?>"> <?= e($person_name) ?></label>
            <?php endforeach; ?>
        </div>
    </fieldset>
    <?php $submit(t('Create subproject')); ?>
</details>
<?php endif; ?>
