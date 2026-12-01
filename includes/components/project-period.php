<?php
$period_date = static function ($value): bool {
    if (!is_string($value) || !preg_match('/^\d{4}-\d{2}-\d{2}$/D',$value)) return false;
    $date = DateTimeImmutable::createFromFormat('!Y-m-d',$value);
    return $date && $date->format('Y-m-d') === $value;
};
$start = $_GET['period_start'] ?? date('Y-m-01');
$end = $_GET['period_end'] ?? date('Y-m-t');
$valid = $period_date($start) && $period_date($end) && $start <= $end;
$hours = $valid ? project_period_hours($project_board_id,$user,$start,$end) : [];
?>
<section data-project-period class="fd-card p-4">
    <h2><?= e(t('Project hours')) ?></h2>
    <form method="get" class="flex flex-wrap gap-2 items-end">
        <input type="hidden" name="page" value="project"><input type="hidden" name="board_id" value="<?= (int)$project_board_id ?>">
        <input type="hidden" name="tab" value="general">
        <label><?= e(t('From')) ?><input class="form-input" type="date" name="period_start" required data-native-date value="<?= e(is_string($start)?$start:'') ?>"></label>
        <label><?= e(t('To')) ?><input class="form-input" type="date" name="period_end" required data-native-date value="<?= e(is_string($end)?$end:'') ?>"></label>
        <button class="fd-button fd-button--secondary" type="submit"><?= e(t('Apply')) ?></button>
    </form>
    <?php if (!$valid): ?><p role="alert"><?= e(t('Invalid period.')) ?></p>
    <?php else: ?>
        <p><?= e(t('Total')) ?> <strong data-period-total><?= array_sum(array_column($hours,'minutes')) ?></strong> min</p>
        <ul><?php foreach ($hours as $group): ?>
            <li data-period-front><?= e($group['name'] ?? t('No workstream')) ?> · <span data-minutes><?= (int)$group['minutes'] ?></span> min</li>
        <?php endforeach; ?></ul>
    <?php endif; ?>
</section>
