<?php
/**
 * F01-T08 source guard: ticket_time_entries has exactly one INSERT path, time_entry_write().
 * Complements the behavioral e2e (tests/e2e/f01-repro-d2.spec.js); it does not replace it.
 */
$root = dirname(__DIR__);
$found = [];
$files = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS));
foreach ($files as $file) {
    $path = str_replace('\\', '/', substr($file->getPathname(), strlen($root) + 1));
    if ($file->getExtension() !== 'php' || preg_match('#^(tests|vendor|node_modules)/#', $path)) continue;
    $source = (string) file_get_contents($file->getPathname());
    $count = preg_match_all('/db_insert\(\s*[\'"]ticket_time_entries[\'"]|INSERT\s+INTO\s+`?ticket_time_entries\b/i', $source);
    if ($count) $found[$path] = $count;
}
if ($found !== ['includes/time-ledger-functions.php' => 1]) {
    fwrite(STDERR, 'ticket_time_entries must be inserted only by time_entry_write(): ' . json_encode($found) . PHP_EOL);
    exit(1);
}
echo "Time single writer contract OK\n";
