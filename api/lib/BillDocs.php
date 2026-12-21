<?php
// FILE #1054 · API: documents kept with bills (types, encrypted files, masked reference numbers, retention) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * functions/v1/billdocs
 *
 *  - Document types (PAN card, GST certificate, purchase order…) are managed by the administrator: whether a
 *    reference number is asked for, whether it is sensitive (masked), whether it may appear on a bill, and how
 *    long the file is kept.
 *  - Files are encrypted on the server (AES-256-GCM, key derived from the server secret) in the private storage
 *    folder outside public_html, and travel only over HTTPS. Reference numbers are stored encrypted too; only their
 *    last 4 characters are kept in clear, for the masked display.
 *  - Details read from a document (OCR in the browser, js/ocr.js) are saved only after a person reviewed and
 *    corrected them; who did and when is recorded.
 *  - Seeing a full sensitive number, opening a file, replacing and deleting are all logged.
 *  - Needs "Documents kept with bills" (billing.documents); the administrator manages the types.
 */
final class BillDocs
{
    private const MAX = 10 * 1024 * 1024;
    private const TYPES = ['application/pdf' => 'pdf', 'image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp'];
    private const FIELDS = ['name' => 120, 'number' => 40, 'date' => 10, 'gstin' => 15, 'pan' => 10, 'amount' => 20, 'issuer' => 160, 'address' => 400, 'note' => 400];
    private static string $dir = '';
    private static string $secret = '';

    public static function init(array $cfg): void
    {
        self::$dir = rtrim((string) ($cfg['storage_dir'] ?? ''), '/');
        self::$secret = (string) ($cfg['jwt_secret'] ?? '');
    }

    private static function raise(string $msg, int $code = 400): never
    {
        throw new HttpError($code, $msg, $code === 403 ? '42501' : 'P0001');
    }

    private static function need(): void
    {
        Ctx::requireUser();
        if (!Ctx::isAdmin() && !Ctx::can('billing.documents')) self::raise('You do not have permission to work with documents kept with bills', 403);
    }

    public static function route(): never
    {
        $b = Http::json();
        $id = (string) ($b['id'] ?? '');
        Http::send(match ((string) ($b['action'] ?? '')) {
            'types' => self::types(),
            'type_save' => self::typeSave($b),
            'list' => self::list((string) ($b['bill_id'] ?? '')),
            'upload' => self::upload($b),
            'update' => self::update($id, $b),
            'file' => self::file($id),
            'reveal' => self::reveal($id),
            'delete' => self::delete($id),
            default => self::raise('Unknown action'),
        });
    }

    /* ------------------------------------------------------------- crypto -- */
    private static function key(string $purpose): string
    {
        if (strlen(self::$secret) < 32) throw new HttpError(500, 'Server is not configured');
        return hash('sha256', 'crdc-bill-docs|' . $purpose . '|' . self::$secret, true);
    }

    private static function seal(string $plain, string $purpose): string
    {
        $iv = random_bytes(12);
        $tag = '';
        $ct = openssl_encrypt($plain, 'aes-256-gcm', self::key($purpose), OPENSSL_RAW_DATA, $iv, $tag);
        if ($ct === false) throw new HttpError(500, 'Could not encrypt the document');
        return $iv . $tag . $ct;
    }

    private static function open(string $raw, string $purpose): ?string
    {
        if (strlen($raw) < 29) return null;
        $pt = openssl_decrypt(substr($raw, 28), 'aes-256-gcm', self::key($purpose), OPENSSL_RAW_DATA, substr($raw, 0, 12), substr($raw, 12, 16));
        return $pt === false ? null : $pt;
    }

    /** "XXXXXX1234": only the last 4 characters. */
    public static function mask(?string $tail, bool $sensitive): ?string
    {
        if ($tail === null || $tail === '') return null;
        return $sensitive ? '••••••' . $tail : null;
    }

    /* -------------------------------------------------------------- types -- */
    private static function typeOut(array $t): array
    {
        return ['id' => $t['id'], 'name' => $t['name'], 'reference' => $t['reference'], 'sensitive' => (bool) (int) $t['is_sensitive'], 'allow_on_bill' => (bool) (int) $t['allow_on_bill'],
            'retention_days' => $t['retention_days'] === null ? null : (int) $t['retention_days'], 'active' => (bool) (int) $t['active'], 'sort' => (int) $t['sort']];
    }

    private static function types(): array
    {
        Ctx::requireUser();
        if (!Ctx::isAdmin() && !Ctx::can('billing.documents') && !Ctx::can('billing.view')) self::raise('You do not have permission to view document types', 403);
        return ['types' => array_map([self::class, 'typeOut'], Db::all('SELECT * FROM document_types ORDER BY active DESC, sort, name')), 'can_edit' => Ctx::isAdmin()];
    }

    private static function typeSave(array $b): array
    {
        Ctx::requireUser();
        if (!Ctx::isAdmin()) self::raise('Only the administrator manages document types', 403);
        $name = mb_substr(trim((string) ($b['name'] ?? '')), 0, 80);
        if ($name === '') self::raise('Give the document type a name');
        $ret = $b['retention_days'] ?? null;
        $ret = $ret === null || $ret === '' ? null : (int) $ret;
        if ($ret !== null && ($ret < 1 || $ret > 3650)) self::raise('Keep files for 1 to 3650 days, or leave it empty to keep them');
        $row = ['name' => $name, 'reference' => in_array($b['reference'] ?? '', ['none', 'optional', 'required'], true) ? $b['reference'] : 'optional',
            'is_sensitive' => !empty($b['sensitive']) ? 1 : 0, 'allow_on_bill' => !empty($b['allow_on_bill']) ? 1 : 0, 'retention_days' => $ret,
            'active' => !isset($b['active']) || $b['active'] ? 1 : 0, 'sort' => (int) ($b['sort'] ?? 50), 'updated_by' => Ctx::uid()];
        $id = (string) ($b['id'] ?? '');
        try {
            if ($id !== '') {
                $old = Db::one('SELECT * FROM document_types WHERE id = ?', [$id]);
                if (!$old) self::raise('Document type not found', 404);
                Db::updateRow('document_types', 'id', $id, $row);
                Activity::log(['action' => 'document_type.edit', 'section' => 'billing', 'entity' => 'document_types', 'entity_id' => $id, 'old' => self::typeOut($old), 'new' => $row]);
            } else {
                $id = Db::uuid();
                Db::insertRow('document_types', $row + ['id' => $id]);
                Activity::log(['action' => 'document_type.add', 'section' => 'billing', 'entity' => 'document_types', 'entity_id' => $id, 'new' => $row]);
            }
        } catch (\PDOException $e) {
            if (str_contains($e->getMessage(), 'Duplicate')) self::raise('A document type with that name already exists');
            throw $e;
        }
        return self::types();
    }

    /* ---------------------------------------------------------- documents -- */
    private static function type(string $id): array
    {
        $t = Db::isUuid($id) ? Db::one('SELECT * FROM document_types WHERE id = ?', [$id]) : null;
        if (!$t) self::raise('Choose the document type');
        return $t;
    }

    private static function bill(string $id): array
    {
        $b = Db::isUuid($id) ? Db::one('SELECT id, number, status FROM bills WHERE id = ?', [$id]) : null;
        if (!$b) self::raise('Bill not found', 404);
        return $b;
    }

    private static function docOut(array $d): array
    {
        $t = Db::one('SELECT * FROM document_types WHERE id = ?', [$d['type_id']]) ?? ['name' => '?', 'is_sensitive' => 1, 'allow_on_bill' => 0, 'reference' => 'optional'];
        $file = $d['file'] ? (json_decode((string) $d['file'], true) ?: null) : null;
        $sens = (bool) (int) $t['is_sensitive'];
        $ref = null;
        if ($d['reference_enc'] && !$sens) $ref = self::open((string) base64_decode((string) $d['reference_enc']), 'ref');
        $who = $d['reviewed_by'] ? Db::value('SELECT COALESCE(p.full_name, u.email) FROM users u LEFT JOIN profiles p ON p.id = u.id WHERE u.id = ?', [$d['reviewed_by']]) : null;
        return ['id' => $d['id'], 'bill_id' => $d['bill_id'], 'type_id' => $d['type_id'], 'type' => $t['name'], 'sensitive' => $sens, 'allow_on_bill' => (bool) (int) $t['allow_on_bill'],
            'has_reference' => (bool) $d['reference_enc'], 'reference' => $ref, 'reference_masked' => self::mask($d['reference_tail'], $sens),
            'file' => $file ? ['name' => $file['name'], 'size' => (int) $file['size'], 'type' => $file['type']] : null, 'file_deleted_at' => $d['file_deleted_at'] ? Db::isoOut((string) $d['file_deleted_at']) : null,
            'extracted' => $d['extracted'] ? (json_decode((string) $d['extracted'], true) ?: null) : null, 'reviewed_by' => $who, 'reviewed_at' => $d['reviewed_at'] ? Db::isoOut((string) $d['reviewed_at']) : null,
            'show_on_bill' => (bool) (int) $d['show_on_bill'], 'delete_after' => $d['delete_after'], 'created_at' => Db::isoOut((string) $d['created_at']), 'updated_at' => Db::isoOut((string) $d['updated_at'])];
    }

    private static function list(string $billId): array
    {
        self::need();
        self::bill($billId);
        return ['documents' => array_map([self::class, 'docOut'], Db::all('SELECT * FROM bill_documents WHERE bill_id = ? ORDER BY created_at', [$billId]))];
    }

    /** Reviewed details: only the known fields, trimmed. */
    private static function extracted(mixed $e): ?array
    {
        if (!is_array($e)) return null;
        $out = [];
        foreach (self::FIELDS as $k => $max) {
            $v = mb_substr(trim((string) ($e[$k] ?? '')), 0, $max);
            if ($v !== '') $out[$k] = $v;
        }
        return $out ?: null;
    }

    /** {name, type, data (base64)} → the stored, encrypted file. */
    private static function storeFile(string $billId, array $f): array
    {
        if (self::$dir === '') throw new HttpError(500, 'File storage is not set up');
        $type = (string) ($f['type'] ?? '');
        if (!isset(self::TYPES[$type])) self::raise('Upload a PDF, JPG, PNG or WebP file');
        $data = base64_decode((string) ($f['data'] ?? ''), true);
        if ($data === false || $data === '') self::raise('The file could not be read');
        if (strlen($data) > self::MAX) self::raise('The file is larger than 10 MB');
        // The bytes must be what the type says (a renamed file is refused).
        $magic = ['pdf' => "%PDF", 'jpg' => "\xFF\xD8\xFF", 'png' => "\x89PNG", 'webp' => 'RIFF'][self::TYPES[$type]];
        if (!str_starts_with($data, $magic)) self::raise('The file content does not match its type');
        $rel = 'billdocs/' . $billId . '/' . Db::uuid() . '.enc';
        $path = self::$dir . '/private/' . $rel;
        if (!is_dir(dirname($path)) && !@mkdir(dirname($path), 0770, true)) throw new HttpError(500, 'Could not save the file');
        if (file_put_contents($path, self::seal($data, 'file'), LOCK_EX) === false) throw new HttpError(500, 'Could not save the file');
        return ['path' => $rel, 'name' => mb_substr(basename((string) ($f['name'] ?? 'document')), 0, 200), 'size' => strlen($data), 'type' => $type, 'sha256' => hash('sha256', $data)];
    }

    /** For other private finance files (Finance.php): an encrypted copy in private/<folder>/. */
    public static function saveFile(string $folder, array $f): array
    {
        if (!preg_match('#^[a-z]+/[0-9a-f-]{36}$#', $folder)) throw new HttpError(500, 'Bad folder');
        $r = self::storeFile('x', $f);
        $rel = $folder . '/' . basename($r['path']);
        $to = self::$dir . '/private/' . $rel;
        if (!is_dir(dirname($to)) && !@mkdir(dirname($to), 0770, true)) throw new HttpError(500, 'Could not save the file');
        if (!@rename(self::$dir . '/private/' . $r['path'], $to)) throw new HttpError(500, 'Could not save the file');
        @rmdir(dirname(self::$dir . '/private/' . $r['path']));
        return ['path' => $rel] + $r;
    }

    /** The decrypted bytes of a file saved by saveFile(), or null. */
    public static function readFile(array $f): ?string
    {
        $p = (string) ($f['path'] ?? '');
        if ($p === '' || str_contains($p, '..')) return null;
        $raw = @file_get_contents(self::$dir . '/private/' . $p);
        return $raw === false ? null : self::open($raw, 'file');
    }

    public static function dropFile(array $f): void
    {
        self::removeFile(json_encode($f));
    }

    private static function removeFile(?string $json): void
    {
        $f = $json ? json_decode($json, true) : null;
        if (is_array($f) && !empty($f['path']) && !str_contains((string) $f['path'], '..')) @unlink(self::$dir . '/private/' . $f['path']);
    }

    private static function reference(array $t, mixed $v): array
    {
        $v = preg_replace('/\s+/', '', mb_substr(trim((string) ($v ?? '')), 0, 60)) ?? '';
        if ($t['reference'] === 'none') return [null, null];
        if ($v === '') {
            if ($t['reference'] === 'required') self::raise('Enter the document ID / number for “' . $t['name'] . '”');
            return [null, null];
        }
        return [base64_encode(self::seal($v, 'ref')), mb_substr($v, -4)];
    }

    private static function upload(array $b): array
    {
        self::need();
        $bill = self::bill((string) ($b['bill_id'] ?? ''));
        $t = self::type((string) ($b['type_id'] ?? ''));
        if (!(int) $t['active']) self::raise('This document type is no longer used');
        if (!is_array($b['file'] ?? null)) self::raise('Choose the file');
        if ((int) Db::value('SELECT COUNT(*) FROM bill_documents WHERE bill_id = ?', [$bill['id']]) >= 20) self::raise('A bill can keep at most 20 documents');
        [$enc, $tail] = self::reference($t, $b['reference'] ?? null);
        $file = self::storeFile($bill['id'], $b['file']);
        $ex = self::extracted($b['extracted'] ?? null);
        $id = Db::uuid();
        Db::insertRow('bill_documents', ['id' => $id, 'bill_id' => $bill['id'], 'type_id' => $t['id'], 'reference_enc' => $enc, 'reference_tail' => $tail, 'file' => $file,
            'extracted' => $ex, 'reviewed_by' => $ex ? Ctx::uid() : null, 'reviewed_at' => $ex ? Db::now() : null,
            'show_on_bill' => !empty($b['show_on_bill']) && (int) $t['allow_on_bill'] ? 1 : 0,
            'delete_after' => $t['retention_days'] !== null ? gmdate('Y-m-d', time() + 86400 * (int) $t['retention_days']) : null,
            'created_by' => Ctx::uid(), 'updated_by' => Ctx::uid()]);
        Activity::log(['action' => 'bill_document.upload', 'section' => 'billing', 'entity' => 'bills', 'entity_id' => $bill['id'],
            'new' => ['type' => $t['name'], 'file' => $file['name'], 'size' => $file['size'], 'reference' => $tail ? '…' . $tail : null, 'reviewed' => (bool) $ex]]);
        return ['document' => self::docOut(Db::one('SELECT * FROM bill_documents WHERE id = ?', [$id]))];
    }

    private static function load(string $id): array
    {
        $d = Db::isUuid($id) ? Db::one('SELECT * FROM bill_documents WHERE id = ?', [$id]) : null;
        if (!$d) self::raise('Document not found', 404);
        return $d;
    }

    private static function update(string $id, array $b): array
    {
        self::need();
        $d = self::load($id);
        $t = self::type((string) ($b['type_id'] ?? $d['type_id']));
        $set = ['type_id' => $t['id'], 'updated_by' => Ctx::uid()];
        $what = [];
        if (array_key_exists('reference', $b)) { [$set['reference_enc'], $set['reference_tail']] = self::reference($t, $b['reference']); $what[] = 'reference'; }
        elseif ($t['reference'] === 'required' && !$d['reference_enc']) self::raise('Enter the document ID / number for “' . $t['name'] . '”');
        if (array_key_exists('extracted', $b)) { $set['extracted'] = self::extracted($b['extracted']); $set['reviewed_by'] = Ctx::uid(); $set['reviewed_at'] = Db::now(); $what[] = 'details'; }
        if (array_key_exists('show_on_bill', $b)) $set['show_on_bill'] = !empty($b['show_on_bill']) && (int) $t['allow_on_bill'] ? 1 : 0;
        if (is_array($b['file'] ?? null)) {
            $set['file'] = self::storeFile($d['bill_id'], $b['file']);
            $set['file_deleted_at'] = null;
            $set['delete_after'] = $t['retention_days'] !== null ? gmdate('Y-m-d', time() + 86400 * (int) $t['retention_days']) : null;
            $what[] = 'file';
        }
        Db::updateRow('bill_documents', 'id', $id, $set);
        if (isset($set['file'])) self::removeFile($d['file']);   // the old file goes once the new one is saved
        Activity::log(['action' => isset($set['file']) ? 'bill_document.replace' : 'bill_document.edit', 'section' => 'billing', 'entity' => 'bills', 'entity_id' => $d['bill_id'],
            'new' => ['document' => $id, 'type' => $t['name'], 'changed' => $what]]);
        return ['document' => self::docOut(Db::one('SELECT * FROM bill_documents WHERE id = ?', [$id]))];
    }

    private static function file(string $id): array
    {
        self::need();
        $d = self::load($id);
        $f = $d['file'] ? json_decode((string) $d['file'], true) : null;
        if (!$f || $d['file_deleted_at']) self::raise('The file was deleted (retention period ended)', 410);
        $raw = @file_get_contents(self::$dir . '/private/' . $f['path']);
        $plain = $raw === false ? null : self::open($raw, 'file');
        if ($plain === null) self::raise('The file could not be opened', 500);
        Activity::log(['action' => 'bill_document.view', 'section' => 'billing', 'entity' => 'bills', 'entity_id' => $d['bill_id'], 'new' => ['document' => $id, 'file' => $f['name']]]);
        return ['name' => $f['name'], 'type' => $f['type'], 'data' => base64_encode($plain)];
    }

    /** The full reference number of a sensitive document, on purpose. Logged. */
    private static function reveal(string $id): array
    {
        self::need();
        $d = self::load($id);
        if (!$d['reference_enc']) self::raise('This document has no reference number');
        $v = self::open((string) base64_decode((string) $d['reference_enc']), 'ref');
        if ($v === null) self::raise('The reference could not be read', 500);
        Activity::log(['action' => 'bill_document.reveal', 'section' => 'billing', 'entity' => 'bills', 'entity_id' => $d['bill_id'], 'new' => ['document' => $id]]);
        return ['reference' => $v];
    }

    private static function delete(string $id): array
    {
        self::need();
        $d = self::load($id);
        Db::run('DELETE FROM bill_documents WHERE id = ?', [$id]);
        self::removeFile($d['file']);
        Activity::log(['action' => 'bill_document.delete', 'section' => 'billing', 'entity' => 'bills', 'entity_id' => $d['bill_id'], 'old' => ['document' => $id, 'reference' => $d['reference_tail'] ? '…' . $d['reference_tail'] : null]]);
        return ['ok' => true];
    }

    /**
     * What a bill prints from its documents: only those marked "show on the bill", of a type allowed on bills,
     * sensitive numbers masked. Bills.php freezes this list when the bill is issued.
     */
    public static function forBill(string $billId): array
    {
        $out = [];
        foreach (Db::all('SELECT d.*, t.name, t.is_sensitive, t.allow_on_bill FROM bill_documents d JOIN document_types t ON t.id = d.type_id WHERE d.bill_id = ? AND d.show_on_bill = 1 AND t.allow_on_bill = 1 ORDER BY d.created_at', [$billId]) as $d) {
            if (!$d['reference_enc']) continue;
            $v = (int) $d['is_sensitive'] ? self::mask($d['reference_tail'], true) : self::open((string) base64_decode((string) $d['reference_enc']), 'ref');
            if ($v) $out[] = ['label' => $d['name'], 'value' => $v];
        }
        return $out;
    }

    /** cron.php: files past their retention date are deleted; the record (type, masked number, who) stays. */
    public static function purge(): int
    {
        $n = 0;
        foreach (Db::all('SELECT id, bill_id, file FROM bill_documents WHERE delete_after IS NOT NULL AND delete_after < UTC_DATE() AND file_deleted_at IS NULL') as $d) {
            self::removeFile($d['file']);
            Db::run('UPDATE bill_documents SET file_deleted_at = UTC_TIMESTAMP(6), extracted = NULL WHERE id = ?', [$d['id']]);
            Activity::log(['action' => 'bill_document.retention_delete', 'section' => 'billing', 'entity' => 'bills', 'entity_id' => $d['bill_id'], 'new' => ['document' => $d['id']]]);
            $n++;
        }
        return $n;
    }
}
