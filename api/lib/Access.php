<?php
// FILE #1027 · API: staff permissions, one action at a time (role-based access control) · see docs/FILE-MAP.md
declare(strict_types=1);

namespace Crdc;

/**
 * What each employee or collaborator may do, checked by the server on every request.
 *
 *  - The administrator (profiles.role = 'admin') may do everything.
 *  - Everyone else has only the actions an administrator ticked for them, stored in
 *    profiles.permissions as "category.action" tokens, e.g. "content.view,content.create".
 *  - Some things are never given to anyone but the administrator, whatever is ticked:
 *    roles & permissions, passwords and Face ID of other people, and bank / payment details.
 *
 * Policy.php uses can() for the row rules; the checks below look at WHICH columns a write
 * changes (publishing, prices, bank details...), because one row can need several permissions.
 */
final class Access
{
    /**
     * category => [label, description, [action => label], group].
     * The admin screens are built from this list. Nothing here ever publishes: employees and collaborators
     * save drafts and submit them; only the administrator approves and publishes (Review.php).
     */
    public const CATALOG = [
        'content' => ['Content & Posts', 'Journal, concepts, gallery, publications, exhibitions, timeline, encyclopedia, library, FAQs and interviews.', [
            'view' => 'View content, including drafts',
            'create' => 'Create new content (as a draft for approval)',
            'edit_own' => 'Edit content they created (as a draft for approval)',
            'edit_all' => 'Edit all content, including other people’s (as a draft for approval)',
            'delete' => 'Ask to delete content they may edit (the administrator approves)',
            'categories' => 'Manage categories and tags',
            'media' => 'Manage images and media',
        ], 'Work'],
        'research' => ['Research', 'Research projects, experiments and findings.', [
            'view' => 'View research, including drafts',
            'create' => 'Create research articles (as a draft for approval)',
            'edit_own' => 'Edit research articles they created (as a draft for approval)',
            'edit_all' => 'Edit all research articles (as a draft for approval)',
            'delete' => 'Ask to delete research they may edit (the administrator approves)',
            'settings' => 'Manage research categories and settings',
        ], 'Work'],
        'bookings' => ['Bookings', 'Consultation bookings made by clients.', [
            'view' => 'View bookings',
            'reschedule' => 'Reschedule bookings to a new time',
            'edit' => 'Edit bookings (meeting link, notes, completed / no-show)',
            'approve' => 'Approve or reject bookings',
            'cancel' => 'Cancel bookings',
            'settings' => 'Manage booking-related settings (notice, buffers, limits)',
        ], 'Work'],
        'calendar' => ['Calendar', 'Monthly calendar, blocked dates, holidays and working hours.', [
            'view' => 'View calendar',
            'add' => 'Add events (blocked dates, holidays, extra hours)',
            'edit' => 'Edit events',
            'delete' => 'Delete events',
            'settings' => 'Manage calendar settings (weekly working hours)',
        ], 'Work'],
        'requests' => ['Requests & Quotes', 'Commission, material and collaboration requests and their quotations.', [
            'view' => 'View requests',
            'quote_create' => 'Create quotes',
            'quote_edit' => 'Edit quotes',
            'quote_approve' => 'Approve quotes (send to the client, withdraw, request payment)',
            'status' => 'Update request status, stage and progress notes',
            'receipts' => 'Confirm or reject payment receipts from clients',
            'delete' => 'Delete requests',
        ], 'Work'],
        'artworks' => ['Artworks', 'Artworks shown and sold on the website.', [
            'view' => 'View artworks, including drafts',
            'create' => 'Add new artworks (as a draft for approval)',
            'edit' => 'Edit artworks: title, text, category, series (as a draft for approval)',
            'details' => 'Edit artwork details, images and prices (as a draft for approval)',
            'delete' => 'Ask to delete artworks (the administrator approves)',
        ], 'Work'],
        'orders' => ['Orders', 'Artwork orders paid on the website.', [
            'view' => 'View orders',
            'status' => 'Update order status (processing, shipped, delivered)',
            'delivery' => 'Manage delivery information (address, courier, tracking)',
            'process' => 'Process order-related updates (notes and emails to the client)',
            'cancel' => 'Cancel orders',
        ], 'Work'],
        'pricing' => ['Services & Pricing', 'Consultation services, their categories and prices.', [
            'view' => 'View services and prices',
            'manage' => 'Edit services, categories and prices (as a draft for approval)',
        ], 'Work'],
        'courses' => ['Courses', 'Courses and registrations.', [
            'view' => 'View courses and registrations',
            'manage' => 'Edit courses (as a draft for approval) and update registrations',
        ], 'Work'],
        'customers' => ['Customers', 'Client accounts and newsletter subscribers.', [
            'view' => 'View customers and newsletter subscribers',
        ], 'Work'],
        'analytics' => ['Analytics', 'Visits and totals on the dashboard.', [
            'view' => 'View analytics',
        ], 'Work'],
        // ------------------------------------------- website management, one card per Settings section --
        'web_site' => ['Site & Contact', 'Site name, description, public email, phone and address.', [
            'view' => 'View', 'edit' => 'Edit (as a draft for approval)'], 'Website management'],
        'web_theme' => ['Colours & Logo', 'Theme colours and the logo.', [
            'view' => 'View', 'edit' => 'Edit colours (as a draft for approval)', 'media' => 'Change the logo and images'], 'Website management'],
        'web_nav' => ['Navigation', 'The main menu.', [
            'view' => 'View', 'edit' => 'Edit (as a draft for approval)'], 'Website management'],
        'web_footer' => ['Footer', 'Footer text and links.', [
            'view' => 'View', 'edit' => 'Edit (as a draft for approval)'], 'Website management'],
        'web_home' => ['Homepage', 'Homepage text, slideshow and featured sections.', [
            'view' => 'View', 'edit' => 'Edit text (as a draft for approval)', 'media' => 'Change images'], 'Website management'],
        'web_about' => ['About', 'The About page.', [
            'view' => 'View', 'edit' => 'Edit text (as a draft for approval)', 'media' => 'Change images'], 'Website management'],
        'web_story' => ['Founding Story', 'The Founding story page.', [
            'view' => 'View', 'edit' => 'Edit text (as a draft for approval)', 'media' => 'Change images'], 'Website management'],
        'web_founder' => ['Founder', 'The Founder page.', [
            'view' => 'View', 'edit' => 'Edit text (as a draft for approval)', 'media' => 'Change images and files'], 'Website management'],
        'web_fellowship' => ['Fellowship Page', 'The Fellowship page.', [
            'view' => 'View', 'edit' => 'Edit text (as a draft for approval)', 'media' => 'Change images'], 'Website management'],
        'web_privacy' => ['Privacy & Terms', 'The privacy policy and terms.', [
            'view' => 'View', 'edit' => 'Edit (as a draft for approval)'], 'Website management'],
        'web_support' => ['Support Contacts (on Bills)', 'Support phone and emails printed on quotations, receipts and invoices.', [
            'view' => 'View', 'edit' => 'Edit (as a draft for approval)'], 'Website management'],
        'web_bills' => ['Bills: Letterhead, GST, PAN & Bank Account', 'Letterhead, GST and PAN on bills. The bank account, UPI and signature stay administrator-only.', [
            'view' => 'View letterhead, GST and PAN', 'edit' => 'Edit letterhead, GST and PAN (as a draft for approval)'], 'Website management'],
        'web_import' => ['Import Starter Content', 'Copy the starter website text and archive into the database.', [
            'run' => 'Prepare an import for the administrator to approve'], 'Website management'],
    ];

    /** Website management category => the site_settings key it edits. */
    public const WEB_KEYS = [
        'web_site' => 'site', 'web_theme' => 'theme', 'web_nav' => 'nav', 'web_footer' => 'footer', 'web_home' => 'page:home',
        'web_about' => 'page:about', 'web_story' => 'page:story', 'web_founder' => 'page:founder', 'web_fellowship' => 'page:fellowship',
        'web_privacy' => 'page:privacy', 'web_support' => 'support', 'web_bills' => 'tax',
    ];

    /** The category that guards a settings key (null: administrator only). */
    public static function settingCat(string $key): ?string
    {
        $c = array_search($key, self::WEB_KEYS, true);
        return $c === false ? null : $c;
    }

    /**
     * Preset levels on each category page: View only = the view actions; Limited = also the everyday
     * actions; Full = every action in the category. Full never includes administrator-only things,
     * because they are not in the catalog at all.
     */
    private const FULL_ONLY = ['content.edit_all', 'content.delete', 'content.categories', 'research.edit_all', 'research.delete', 'research.settings',
        'bookings.cancel', 'bookings.settings', 'calendar.delete', 'calendar.settings', 'requests.quote_approve', 'requests.receipts', 'requests.delete',
        'artworks.delete', 'orders.cancel'];

    public static function level(string $token): string
    {
        [$cat, $a] = explode('.', $token, 2) + [1 => ''];
        if ($a === 'view') return 'view';
        if (in_array($token, self::FULL_ONLY, true) || $a === 'media') return 'full';
        return 'limited';
    }

    /** Old permission names, and what each now means. Publishing is never given to staff any more. */
    private const PAGES_ALL = ['web_nav.*', 'web_footer.*', 'web_home.*', 'web_about.*', 'web_story.*', 'web_founder.*', 'web_fellowship.*', 'web_privacy.*'];
    private const LEGACY = [
        'content' => ['content.*', 'research.*'],
        'content:own' => ['content.create', 'content.edit_own', 'content.delete', 'content.media', 'research.create', 'research.edit_own', 'research.delete'],
        'bookings' => ['bookings.*', 'calendar.*'],
        'requests' => ['requests.*'],
        'shop' => ['artworks.*', 'orders.*'],
        'pricing' => ['pricing.*'],
        'education' => ['courses.*'],
        'customers' => ['customers.*'],
        'analytics' => ['analytics.*'],
        'settings' => ['web_site.*', 'web_theme.*', 'web_support.*', ...self::PAGES_ALL],
        'website.edit' => ['web_site.*', 'web_theme.*', 'web_support.*', ...self::PAGES_ALL],
        'content.pages' => self::PAGES_ALL,
        'artworks.publish' => [], 'content.publish' => [], 'content.unpublish' => [], 'research.publish' => [],
    ];

    /** Bank and payment fields inside the bill settings ('tax') and bill snapshots. Administrator only. */
    public const BANK_KEYS = ['upi', 'account_name', 'bank_name', 'account_no', 'ifsc', 'branch', 'signature'];

    /** Every permission token, e.g. "content.view". */
    public static function all(): array
    {
        $out = [];
        foreach (self::CATALOG as $cat => [, , $actions]) foreach (array_keys($actions) as $a) $out[] = "$cat.$a";
        return $out;
    }

    /** Keep only known tokens (old section names are expanded), sorted in catalog order. */
    public static function clean(mixed $list): array
    {
        $want = [];
        foreach (is_array($list) ? $list : [] as $tok) {
            $tok = trim((string) $tok);
            foreach (self::LEGACY[$tok] ?? [$tok] as $t) {
                if (str_ends_with($t, '.*')) {
                    $cat = substr($t, 0, -2);
                    foreach (array_keys(self::CATALOG[$cat][2] ?? []) as $a) $want["$cat.$a"] = true;
                } else {
                    $want[$t] = true;
                }
            }
        }
        return array_values(array_filter(self::all(), fn($t) => isset($want[$t])));
    }

    /** profiles.permissions text -> tokens. */
    public static function parse(?string $stored): array
    {
        return self::clean(array_filter(array_map('trim', explode(',', (string) $stored))));
    }

    /** Default permissions for the old role names, used only for people saved before per-person permissions. */
    public static function roleDefaults(string $role): array
    {
        $sections = array_column(Db::all('SELECT perm FROM role_permissions WHERE role = ?', [$role]), 'perm');
        return self::clean($sections);
    }

    // ================================================================ rows ==
    /** Which kind of entry this is: Research projects are their own category. */
    public static function entryCat(array $row): string
    {
        return ($row['collection'] ?? '') === 'research' ? 'research' : 'content';
    }

    /** May the caller edit this entry (own or all)? */
    public static function canEditEntry(array $row): bool
    {
        $c = self::entryCat($row);
        if (Ctx::can("$c.edit_all")) return true;
        return Ctx::can("$c.edit_own") && Ctx::uid() !== null && ($row['author_id'] ?? null) === Ctx::uid();
    }

    private static function deny(string $msg): never
    {
        throw new HttpError(403, $msg, '42501');
    }

    /** Columns that differ between two versions of a row (ignoring bookkeeping columns). */
    private static function changed(array $old, array $new): array
    {
        $out = [];
        foreach (Store::diff($old, $new) as $k => $v) {
            if (in_array($k, ['updated_at', 'created_at'], true)) continue;
            $out[] = $k;
        }
        return $out;
    }

    /** Column defaults a new row may repeat without needing a permission (the database would set them anyway). */
    private const DEFAULTS = [
        'artworks' => ['price_mode' => 'on_request', 'currency' => 'INR', 'availability' => 'available', 'shipping_paise' => 0, 'coa' => true],
    ];

    /** For a new row: the columns given a real value (not empty, not the default). */
    private static function filled(string $table, array $row): array
    {
        $blank = Hooks::defaults($table, []) + (self::DEFAULTS[$table] ?? []);
        $out = [];
        foreach ($row as $k => $v) {
            if ($v === null || $v === '' || $v === [] || in_array($k, ['id', 'created_at', 'updated_at'], true)) continue;
            if (array_key_exists($k, $blank) && Store::diff([$k => $blank[$k]], [$k => $v]) === []) continue;
            $out[] = $k;
        }
        return $out;
    }

    private const PUBLIC_STATUS = ['published', 'scheduled'];
    private const ARTWORK_DETAILS = ['images', 'price_paise', 'price_mode', 'currency', 'shipping_paise', 'shipping_info', 'availability', 'reserved_until',
        'hsn', 'gst_rate', 'medium', 'dimensions', 'material', 'edition', 'coa', 'year'];

    /** A new row from the data API: the per-action rules Policy::insert cannot see. */
    public static function checkInsert(string $table, array $row): void
    {
        if (Ctx::$service || Ctx::isAdmin()) return;
        switch ($table) {
            case 'entries':
                $c = self::entryCat($row);
                if (!Ctx::can("$c.create")) self::deny('You do not have permission to create ' . ($c === 'research' ? 'research' : 'content'));
                if (($row['author_id'] ?? null) !== Ctx::uid() && !Ctx::can("$c.edit_all")) self::deny('New posts must be in your own name');
                if (in_array($row['status'] ?? 'draft', self::PUBLIC_STATUS, true)) self::deny('Only the administrator publishes. Submit it for approval.');
                if ($c === 'content' && array_intersect(['cover', 'gallery'], self::filled($table, $row)) && !Ctx::can('content.media')) self::deny('You do not have permission to manage images and media');
                break;
            case 'artworks':
                if (($row['status'] ?? 'draft') === 'published') self::deny('Only the administrator publishes. Submit it for approval.');
                if (array_intersect(self::ARTWORK_DETAILS, self::filled($table, $row)) && !Ctx::can('artworks.details')) self::deny('You do not have permission to set artwork details, images or prices');
                break;
            case 'quotes':
                if (array_intersect(['bank_details', 'payment_link'], self::filled($table, $row))) self::deny('Only the administrator can set bank or payment details');
                if (!in_array($row['status'] ?? 'draft', ['draft'], true) && !Ctx::can('requests.quote_approve')) self::deny('New quotes start as drafts');
                break;
        }
    }

    /** A changed row from the data API: each changed column needs its own permission. */
    public static function checkUpdate(string $table, array $old, array $new): void
    {
        if (Ctx::$service || Ctx::isAdmin()) return;
        $ch = self::changed($old, $new);
        if (!$ch) return;
        $only = fn(array $allowed) => array_diff($ch, $allowed) === [];
        switch ($table) {
            case 'entries':
                $c = self::entryCat($old);
                if (self::entryCat($new) !== $c) self::deny('Content cannot be moved between Content and Research');
                if (array_intersect(['status', 'publish_at'], $ch)) self::deny('Only the administrator publishes or unpublishes. Submit it for approval.');
                if (!self::canEditEntry($old)) self::deny('You do not have permission to edit this');
                if (array_intersect(['category', 'tags'], $ch) && !Ctx::can($c === 'research' ? 'research.settings' : 'content.categories')) self::deny('You do not have permission to manage categories and tags');
                if ($c === 'content' && array_intersect(['cover', 'gallery'], $ch) && !Ctx::can('content.media')) self::deny('You do not have permission to manage images and media');
                if (in_array('author_id', $ch, true) && !Ctx::can("$c.edit_all")) self::deny('You can only edit your own posts');
                break;

            case 'artworks':
                if (array_intersect(['status', 'featured', 'sort'], $ch)) self::deny('Only the administrator publishes, features or reorders artworks. Submit it for approval.');
                if (array_intersect(self::ARTWORK_DETAILS, $ch) && !Ctx::can('artworks.details')) self::deny('You do not have permission to change artwork details, images or prices');
                if (array_diff($ch, self::ARTWORK_DETAILS) && !Ctx::can('artworks.edit')) self::deny('You do not have permission to edit artworks');
                break;

            case 'bookings':
                if (in_array('status', $ch, true)) {
                    $to = $new['status'];
                    $need = match (true) {
                        $to === 'cancelled' => 'bookings.cancel',
                        in_array($to, ['confirmed', 'rejected'], true) && $old['status'] === 'pending_approval' => 'bookings.approve',
                        in_array($to, ['completed', 'no_show', 'confirmed', 'pending_approval'], true) => 'bookings.edit',
                        default => null,
                    };
                    if ($need === null || !Ctx::can($need)) self::deny('You do not have permission to change this booking to ' . str_replace('_', ' ', $to));
                }
                if (array_intersect(['meeting_link', 'admin_notes'], $ch) && !Ctx::can('bookings.edit')) self::deny('You do not have permission to edit bookings');
                if (in_array('payment_status', $ch, true)
                    && !($new['payment_status'] === 'refund_pending' && $old['payment_status'] === 'paid' && in_array($new['status'], ['cancelled', 'rejected'], true) && in_array('status', $ch, true))) {
                    self::deny('Only the administrator can change payment status');
                }
                if (array_intersect(['cancel_reason', 'cancelled_at'], $ch) && !Ctx::can('bookings.cancel') && !Ctx::can('bookings.approve')) self::deny('You do not have permission to cancel bookings');
                if (!$only(['status', 'meeting_link', 'admin_notes', 'payment_status', 'cancel_reason', 'cancelled_at'])) self::deny('Only the administrator can change these booking details');
                break;

            case 'orders':
                if (in_array('status', $ch, true)) {
                    $need = match ($new['status']) {
                        'cancelled' => 'orders.cancel',
                        'processing', 'shipped', 'delivered', 'paid' => 'orders.status',
                        default => null,   // refunded: through the administrator's refund button only
                    };
                    if ($need === null || !Ctx::can($need)) self::deny('You do not have permission to change this order to ' . $new['status']);
                }
                if (array_intersect(['tracking', 'shipping_address'], $ch) && !Ctx::can('orders.delivery')) self::deny('You do not have permission to manage delivery information');
                if (in_array('notes', $ch, true) && !Ctx::can('orders.process')) self::deny('You do not have permission to process order updates');
                if (!$only(['status', 'tracking', 'shipping_address', 'notes'])) self::deny('Only the administrator can change order amounts and items');
                break;

            case 'requests':
                if (!$only(['status', 'stage', 'admin_notes', 'stage_changed_at'])) self::deny('Only the administrator can change what the client sent');
                if (!Ctx::can('requests.status')) self::deny('You do not have permission to update requests');
                break;

            case 'quotes':
                if (array_intersect(['bank_details', 'payment_link'], $ch)) self::deny('Only the administrator can change bank or payment details');
                $approve = ['status', 'sent_at', 'payment_part', 'payment_note', 'payment_requested_at'];
                if (array_intersect($approve, $ch) && !Ctx::can('requests.quote_approve')) self::deny('You do not have permission to approve quotes or request payment');
                if (in_array('status', $ch, true) && !in_array($new['status'], ['draft', 'sent', 'cancelled'], true)) self::deny('Only the administrator can mark a quote ' . $new['status']);
                // Totals, tax and the bill snapshot are recalculated by the server; the rest is the quote itself.
                if (array_diff($ch, $approve, ['subtotal_paise', 'total_paise', 'tax_paise', 'round_off_paise', 'tax']) && !Ctx::can('requests.quote_edit')) self::deny('You do not have permission to edit quotes');
                break;

            case 'profiles':
                // Own profile: name, phone, address... Never the staff columns (Hooks also refuses them).
                if (array_intersect(['role', 'permissions', 'designation', 'staff_type', 'is_active', 'password_change_required', 'email'], $ch)) {
                    self::deny('Only an administrator can change staff details');
                }
                break;
        }
    }

    // ========================================================= redaction ==
    /** Columns nobody but the administrator (and the row's owner, for their own bills) may filter on or read. */
    public static function hidden(string $table, string $col): bool
    {
        if (Ctx::$service || Ctx::isAdmin()) return false;
        return match ($table) {
            'quotes' => in_array($col, ['bank_details', 'payment_link', 'tax'], true),
            'invoices' => $col === 'tax',
            'site_settings' => $col === 'value',
            'payments' => $col === 'raw',
            'profiles' => in_array($col, ['permissions', 'password_change_required'], true),
            default => false,
        };
    }

    /** Remove bank and payment details from a row the caller may otherwise see. */
    public static function redact(string $table, array $row): array
    {
        if (Ctx::$service || Ctx::isAdmin()) return $row;
        $owner = Ctx::uid() !== null && ($row['user_id'] ?? null) === Ctx::uid();
        switch ($table) {
            case 'quotes':
                if ($owner) break;   // the client sees where to pay on their own quotation
                if (array_key_exists('bank_details', $row)) $row['bank_details'] = null;
                if (array_key_exists('payment_link', $row)) $row['payment_link'] = null;
                if (isset($row['tax'])) $row['tax'] = self::stripBank($row['tax']);
                break;
            case 'invoices':
                if (!$owner && isset($row['tax'])) $row['tax'] = self::stripBank($row['tax']);
                break;
            case 'payments':
                if (!$owner && array_key_exists('raw', $row)) $row['raw'] = null;
                break;
            case 'site_settings':
                if (($row['key'] ?? null) === 'tax' && isset($row['value'])) $row['value'] = self::stripBank($row['value']);
                if (($row['key'] ?? null) === 'payment_details' && isset($row['value'])) {
                    $v = is_array($row['value']) ? $row['value'] : [];
                    $row['value'] = ['note' => $v['note'] ?? ''];   // the general payment note printed on bills
                }
                break;
            case 'profiles':
                if (($row['id'] ?? null) !== Ctx::uid()) {
                    if (array_key_exists('permissions', $row)) $row['permissions'] = null;
                    if (array_key_exists('password_change_required', $row)) $row['password_change_required'] = null;
                }
                break;
        }
        return $row;
    }

    private static function stripBank(mixed $v): mixed
    {
        if (!is_array($v)) return $v;
        foreach (self::BANK_KEYS as $k) unset($v[$k]);
        return $v ?: new \stdClass();
    }
}
