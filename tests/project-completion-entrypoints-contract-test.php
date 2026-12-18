<?php
/**
 * F01-T07 source guard: completion state of a card changes in one place only.
 * Complements the behavioral e2e (tests/e2e/f01-repro-d1.spec.js); it does not replace it.
 */
$root = dirname(__DIR__);
$assert = static function (bool $condition, string $message): void {
    if (!$condition) {
        fwrite(STDERR, $message . PHP_EOL);
        exit(1);
    }
};

/** Returns [relative path, function name] for every match of $pattern outside tests and vendor. */
$sites = static function (string $pattern) use ($root): array {
    $found = [];
    $files = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS));
    foreach ($files as $file) {
        $path = str_replace('\\', '/', substr($file->getPathname(), strlen($root) + 1));
        if ($file->getExtension() !== 'php' || preg_match('#^(tests|vendor|node_modules)/#', $path)) continue;
        $source = (string) file_get_contents($file->getPathname());
        preg_match_all($pattern, $source, $matches, PREG_OFFSET_CAPTURE);
        foreach ($matches[0] as [, $offset]) {
            preg_match_all('/^function\s+(\w+)\s*\(/m', substr($source, 0, $offset), $functions);
            $found[] = [$path, end($functions[1]) ?: '(file scope)'];
        }
    }
    return $found;
};

$moves = $sites('/(?<!function )\bproject_card_move\s*\(/');
$assert($moves === [['includes/modules/projects/project-completion.php', 'project_apply_movement']],
    'project_card_move() must be called only by project_apply_movement(): ' . json_encode($moves));

$finals = $sites('/UPDATE\s+project_lists\s+SET\s+is_done/i');
$assert($finals === [['includes/modules/projects/project-workspace.php', 'project_workspace_set_final']],
    'project_lists.is_done must change only in project_workspace_set_final(): ' . json_encode($finals));

echo "Project completion entry points contract OK\n";
