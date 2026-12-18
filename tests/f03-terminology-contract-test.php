<?php
// F03-T02: child projects are "Teams"; the staff set is "Staff". Internal identifiers stay unchanged.
$root = dirname(__DIR__);
$fail = static function (string $message): void {
    fwrite(STDERR, $message . PHP_EOL);
    exit(1);
};
$lang = [];
foreach (['en', 'pt', 'cs', 'de', 'es', 'it'] as $code) {
    $lang[$code] = require $root . '/includes/lang/' . $code . '.php';
}

$expected_pt = [
    'Teams' => 'Equipes',
    'Team' => 'Equipe',
    'Create team' => 'Criar equipe',
    'Team name' => 'Nome da equipe',
    'Team lead' => 'Líder da equipe',
    'Only an active root project can have teams.' => 'Somente um projeto raiz ativo pode ter equipes.',
    'Remove teams before deleting this project.' => 'Remova as equipes antes de excluir este projeto.',
    'Staff' => 'Colaboradores',
    'Staff time' => 'Tempo dos colaboradores',
    'No staff time yet.' => 'Nenhum tempo registrado pelos colaboradores.',
    'Members & access' => 'Membros e acesso',
    'Users & access' => 'Usuários e acesso',
    'Select a person.' => 'Selecione uma pessoa.',
];
foreach ($expected_pt as $key => $value) {
    if (!array_key_exists($key, $lang['en'])) $fail('English key missing: ' . $key);
    if (($lang['pt'][$key] ?? null) !== $value) $fail('Unexpected Portuguese value for: ' . $key);
}
// Fixed F01 strings (CANONICAL_TIME_CONTRACT.md §5).
foreach ([
    'Create the task in another column, then complete it.',
    'Move the tasks out of both columns first.',
    'Tickets are created when the task is completed.',
    'Task completed when the project workspace was activated.',
    'Choose the task this time belongs to.',
    'Ticket created at completion',
] as $key) {
    if (!isset($lang['en'][$key], $lang['pt'][$key]) || $lang['pt'][$key] === $key) $fail('F01 string not translated: ' . $key);
}
foreach (array_keys($lang['en']) as $key) {
    if (!array_key_exists($key, $lang['pt'])) $fail('en key missing in pt: ' . $key);
}
foreach ($lang['pt'] as $key => $value) {
    if (stripos((string) $value, 'subprojet') !== false) $fail('Portuguese still says subprojeto: ' . $key);
}
foreach (['cs' => 'Tým', 'de' => 'Team', 'es' => 'Equipo', 'it' => 'Team'] as $code => $staff) {
    if (($lang[$code]['Staff'] ?? null) !== $staff || ($lang[$code]['Team'] ?? null) !== $staff) $fail('Staff label must copy Team in ' . $code);
}
if (($lang['cs']['Staff time'] ?? null) !== $lang['cs']['Team time'] || ($lang['cs']['No staff time yet.'] ?? null) !== $lang['cs']['No team time yet.']) {
    $fail('Czech staff time labels must copy the team time labels.');
}

// No Subproject copy outside the catalogs. project-completion.php:134 is F01-owned until INT-T01.
$iterator = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root . '/includes'));
$files = array_merge(iterator_to_array($iterator), glob($root . '/pages/*.php'), glob($root . '/pages/admin/*.php'));
foreach ($files as $file) {
    $path = str_replace('\\', '/', (string) $file);
    if (!str_ends_with($path, '.php') || str_contains($path, '/includes/lang/') || str_ends_with($path, '/project-completion.php')) continue;
    if (preg_match("/\\bt\\(\\s*'[Ss]ubproject/", (string) file_get_contents($path))) $fail('Subproject copy remains in ' . $path);
}

$subprojects = (string) file_get_contents($root . '/includes/components/project-subprojects.php');
foreach (['data-project-children', 'project-child-create', "\$form('subproject')"] as $hook) {
    if (!str_contains($subprojects, $hook)) $fail('Internal hook changed: ' . $hook);
}
if (count(file($root . '/pages/dashboard.php')) > 2400) $fail('pages/dashboard.php exceeds its 2400-line budget.');

echo "F03 terminology contract OK\n";
