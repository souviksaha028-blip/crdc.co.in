<?php
// FILE #1025 · Give an existing account a staff role (command line only) · see docs/FILE-MAP.md
//
//   php .../public_html/api/make-admin.php someone@example.com [admin|customer|...]
// The person must have signed up first. Prints what changed; never prints secrets.
declare(strict_types=1);

namespace Crdc;

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

require __DIR__ . '/index.php';

$email = strtolower(trim((string) ($argv[1] ?? '')));
$role = (string) ($argv[2] ?? 'admin');
try {
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) throw new \RuntimeException('usage: php make-admin.php email [role]');
    Db::connect(config());
    $roles = ['customer', 'staff', 'editor', 'manager', 'admin'];   // profiles_role_chk
    if (!in_array($role, $roles, true)) throw new \RuntimeException('unknown role; use one of: ' . implode(', ', $roles));
    $p = Db::one('SELECT p.id, p.role FROM profiles p JOIN users u ON u.id = p.id WHERE u.email = ?', [$email]);
    if (!$p) throw new \RuntimeException("no account for $email yet: sign up on the site first");
    Db::run('UPDATE profiles SET role = ? WHERE id = ?', [$role, $p['id']]);
    echo "role of $email: {$p['role']} -> $role", PHP_EOL;
} catch (\Throwable $e) {
    echo 'FAILED: ', $e->getMessage(), PHP_EOL;
    exit(1);
}
