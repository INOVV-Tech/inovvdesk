<?php
$period_start = $_GET['period_start'] ?? date('Y-m-01');
$period_end = $_GET['period_end'] ?? date('Y-m-t');
$period_range = project_hierarchy_period($_GET);
$period_valid = $period_range !== null;
$period_hours = $period_rollup = [];
if ($period_valid) {
    $period_fronts = array_column(db_fetch_all('SELECT id, name FROM project_fronts WHERE board_id=?', [$project_board_id]), 'name', 'id');
    foreach (project_hierarchy_time_totals($user, 'team', (int) $project_board_id, $period_range + ['audience' => 'project_internal'], ['front'])['rows'] as $period_row) {
        $period_hours[] = ['name' => $period_fronts[$period_row['front_id_at_entry']] ?? null, 'minutes' => $period_row['minutes']];
    }
    usort($period_hours, static fn($a, $b) => strnatcasecmp((string) $a['name'], (string) $b['name']));
    if (empty($project_board['parent_board_id']) && db_fetch_one('SELECT 1 FROM project_boards WHERE parent_board_id=? LIMIT 1', [$project_board_id])) {
        $period_rollup = project_hierarchy_time_totals($user, 'project', (int) $project_board_id, $period_range, ['project']);
    }
}
?>
<section data-project-period class="fd-card p-4">
    <h2><?= e(t('Project hours')) ?></h2>
    <form method="get" class="flex flex-wrap gap-2 items-end">
        <input type="hidden" name="page" value="project"><input type="hidden" name="board_id" value="<?= (int)$project_board_id ?>">
        <input type="hidden" name="tab" value="general">
        <label><?= e(t('From')) ?><input class="form-input" type="date" name="period_start" required data-native-date value="<?= e(is_string($period_start)?$period_start:'') ?>"></label>
        <label><?= e(t('To')) ?><input class="form-input" type="date" name="period_end" required data-native-date value="<?= e(is_string($period_end)?$period_end:'') ?>"></label>
        <button class="fd-button fd-button--secondary" type="submit"><?= e(t('Apply')) ?></button>
    </form>
    <?php if (!$period_valid): ?><p role="alert"><?= e(t('Invalid period.')) ?></p>
    <?php else: ?>
        <p><?= e(t('Total')) ?> <strong data-period-total><?= array_sum(array_column($period_hours,'minutes')) ?></strong> min</p>
        <ul><?php foreach ($period_hours as $period_group): ?>
            <li data-period-front><?= e($period_group['name'] ?? t('No workstream')) ?> · <span data-minutes><?= (int)$period_group['minutes'] ?></span> min</li>
        <?php endforeach; ?></ul>
        <?php if ($period_rollup): ?>
        <div data-period-rollup="<?= (int) $period_rollup['minutes'] ?>"><h3><?= e(t('By team')) ?> · <?= (int) $period_rollup['minutes'] ?> min</h3>
        <ul><?php foreach ($period_rollup['rows'] as $period_row): $period_team = project_board_get((int) $period_row['project_id']); ?>
            <li data-period-team="<?= (int) $period_row['project_id'] ?>"><?= e($period_team['name'] ?? '') ?> · <span data-minutes><?= (int) $period_row['minutes'] ?></span> min</li>
        <?php endforeach; ?></ul></div>
        <?php endif; ?>
        <small><?= e(t('Totals include only hours you can access.')) ?></small>
    <?php endif; ?>
</section>
