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
        'content' => ['Content & Posts', 'Concepts, gallery, publications, exhibitions, timeline, encyclopedia, library, FAQs and interviews.', [
            'view' => 'View content, including drafts',
            'create' => 'Create new content (as a draft for approval)',
            'edit_own' => 'Edit content they created (as a draft for approval)',
            'edit_all' => 'Edit all content, including other people’s (as a draft for approval)',
            'delete' => 'Ask to delete content they may edit (the administrator approves)',
            'categories' => 'Manage categories and tags',
            'media' => 'Manage images and media',
        ], 'Work'],
        'journal' => ['Daily Journal', 'The public Daily Journal: what happens at CRDC each day, with writing, photographs and video.', [
            'view' => 'View journal entries, including drafts',
            'create' => 'Create new entries (as a draft)',
            'edit_own' => 'Edit entries they created (as a draft for approval)',
            'edit_all' => 'Edit all entries, including other people’s (as a draft for approval)',
            'upload_images' => 'Upload images to entries',
            'upload_videos' => 'Upload videos to entries',
            'delete_own' => 'Delete their own drafts and ask to remove their own entries',
            'categories' => 'Manage journal categories (as a draft for approval)',
            'submit' => 'Submit entries for administrator approval',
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
            'custom' => 'Create custom bookings with a private client payment link (sees the ones they made or are assigned)',
            'links' => 'Send, resend, extend, replace and cancel client booking links',
            'create' => 'Book sessions for a customer (paid in cash or free), including several dates and demo classes',
            'cash' => 'Confirm cash received for bookings paid in cash (records the payment and sends the invoice)',
        ], 'Work'],
        'calendar' => ['Booking Availability', 'The booking calendar: weekly working hours of the studio, of each service and of each consultant; holidays, blocked dates and time slots, and personal leave. The advance booking window, how dates are released and automatic consultant assignment stay with the administrator.', [
            'view' => 'View the booking calendar and availability',
            'add' => 'Add holidays, blocked dates or time slots, leave and extra hours',
            'edit' => 'Edit holidays, blocked dates, leave and extra hours',
            'delete' => 'Remove them (reopen the dates)',
            'settings' => 'Change weekly working hours and schedules (studio, services, consultants)',
        ], 'Work'],
        'consultants' => ['Consultant Assignment', 'Which consultant leads each booking. The client, the consultant and the administrator are told by email. Adding consultants and switching automatic assignment on or off stay with the administrator.', [
            'view' => 'View consultants, their services and who leads each booking',
            'assign' => 'Assign or change the consultant of a booking (the client is notified)',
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
        'paylinks' => ['Payment Links', 'Private payment links for quotations, commissions, custom material orders and other services. The client pays through Razorpay; a payment counts only once the server has verified it.', [
            'view' => 'View payment links and their payments',
            'create' => 'Create payment links (the client is not emailed until it is sent)',
            'send' => 'Send, resend, extend and cancel payment links',
            'approve' => 'Approve or reject paid requests (the client is told)',
        ], 'Work'],
        'artworks' => ['Artwork Management', 'Artworks, artwork categories and series, supporting photographs, status and prices.', [
            'view' => 'View artworks, categories and series, including drafts and hidden prices',
            'create' => 'Add new artworks (as a draft for approval)',
            'edit' => 'Edit artworks: title, artist, texts, story, category, series (as a draft for approval)',
            'details' => 'Edit artwork details and status: medium, dimensions, edition, provenance, Available / Sold Out… (as a draft for approval)',
            'images' => 'Upload, edit, reorder and caption supporting photographs (as a draft for approval)',
            'price' => 'Change prices, “Show price to public”, HSN and GST (as a draft for approval)',
            'taxonomy' => 'Add and edit artwork categories and series (as a draft for approval)',
            'delete' => 'Ask to delete artworks (the administrator approves)',
        ], 'Work'],
        'orders' => ['Orders', 'Artwork orders paid on the website.', [
            'view' => 'View orders',
            'status' => 'Update order status (processing, shipped, delivered)',
            'delivery' => 'Manage delivery information (address, courier, tracking)',
            'process' => 'Process order-related updates (notes and emails to the client)',
            'cancel' => 'Cancel orders',
        ], 'Work'],
        'billing' => ['GST & Invoice', 'Bills raised by hand, with a GST treatment, HSN/SAC code and rate on every line, the documents kept with them and the bill designs. Cancelling issued bills, the bill settings (GSTIN, state, bank) and importing HSN/SAC codes stay with the administrator.', [
            'view' => 'View bills and HSN/SAC codes',
            'create' => 'Prepare and edit draft bills',
            'issue' => 'Issue bills that charge no GST (a number is given and the bill is frozen)',
            'tax' => 'Approve HSN/SAC codes, GST treatments and rates, set them on services, artworks and courses, and issue GST tax invoices',
            'documents' => 'Upload, read and replace documents kept with bills (identity numbers stay masked unless shown on purpose, which is logged)',
            'design' => 'Design bill layouts and choose the default one',
        ], 'Work'],
        'finance' => ['Accounts & GST returns', 'Expenses and purchase bills with their documents, the sales register built from issued bills and invoices, input tax credit review, GSTR-2B matching, the GST summary (an estimate, not a filed return), income-tax records for the accountant and exports. Deleting records and recording a return as filed stay with the administrator. Nothing is ever sent to the GST portal from the website.', [
            'view' => 'See the financial overview, registers, GST summary and income-tax records',
            'manage' => 'Add, edit and import expenses, purchase bills, GSTR-2B files and income-tax records, with their documents',
            'approve' => 'Review input tax credit: mark a bill’s GST eligible or not eligible',
            'export' => 'Download the registers, GST summary, accountant report and the GSTR-1 file',
        ], 'Work'],
        'jobs' => ['Job Orders', 'Work given to staff, teachers, collaborators and students, with its last day and progress. Everybody sees and answers the job orders given to them without any permission. Giving and checking are separate: finished work is checked first by somebody with the check permission, and then goes to the administrator for the final approval. Whoever gives job orders can be allowed to approve the work for their own ones. Publishing stays with the administrator.', [
            'view' => 'See every job order, not only their own',
            'give_staff' => 'Give job orders to staff and employees',
            'give_teachers' => 'Give job orders to teachers',
            'give_collaborators' => 'Give job orders to collaborators',
            'give_students' => 'Give job orders to students',
            'change' => 'Change the job orders they gave, and ask somebody again',
            'cancel' => 'Cancel the job orders they gave',
            'approve' => 'Approve, send back or reject the work for the job orders they gave (never their own work; nothing goes on the website by it)',
            'check' => 'Check finished work: pass it to the administrator, ask for corrections, or reject it',
            'manage' => 'Change and cancel job orders that others gave',
        ], 'Work'],
        'reviews' => ['Reviews & Ratings', 'Reviews written by clients after a completed booking or course. Staff never write or change a client’s words or rating; the review settings and the “Highly rated” rule stay with the administrator.', [
            'view' => 'See every review, including those waiting for approval',
            'moderate' => 'Approve, hide or remove reviews and add CRDC’s public reply',
        ], 'Work'],
        'pricing' => ['Consultancy & Teaching Services', 'Consultancy services, children’s, student and hobby art classes: their categories, settings and prices, and the dates of group classes, workshops and courses.', [
            'view' => 'View services, prices and class dates',
            'manage' => 'Edit services, categories, settings and prices (as a draft for approval)',
            'sessions' => 'Schedule group classes, workshops and course sessions, and set their seats',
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
        'collaborators' => ['Collaboration Management', 'Collaborators (no login needed), their profession categories, profiles and story pages.', [
            'view' => 'View collaborators, including drafts',
            'create' => 'Add collaborators (as a draft for approval)',
            'edit' => 'Edit collaborator profiles and stories (as a draft for approval)',
            'media' => 'Add and edit photographs, videos and their work (as a draft for approval)',
            'professions' => 'Rename profession categories (merging stays with the administrator)',
            'delete' => 'Ask to delete collaborators (the administrator approves)',
        ], 'Work'],
        'students' => ['Student Community', 'Student accounts, their MY STUDIO work and the public student pages. How each student’s work goes live (approval, direct or restricted) and suspending accounts stay with the administrator.', [
            'view' => 'View students and their work, including drafts',
            'moderate' => 'Approve, request changes to or reject student work',
            'hide' => 'Hide, hold, archive and restore student work on the website',
            'delete' => 'Delete student work',
        ], 'Work'],
        'media' => ['Creative Editor & Media Library', 'The CRDC Creative Editor (images, video, writing) and the central Media Library. Original uploads are always kept unchanged.', [
            'image' => 'Use the image editor',
            'video' => 'Use the video editor',
            'writing' => 'Use the full writing editor (formatting, tables, colours, fonts, blocks)',
            'library' => 'Open the Media Library',
            'upload' => 'Upload images, videos and documents',
            'ai' => 'Use the AI Image Assistant (counts towards the monthly AI limit)',
            'edit_original' => 'Start new edits from another person’s original file',
            'edit_own' => 'Edit media they uploaded (saved as a new version)',
            'edit_all' => 'Edit all media (saved as a new version)',
            'delete' => 'Archive media that is not used on the website',
            'export' => 'Download edited media',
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
        'design' => ['Design Studio (homepage, Artwork, Gallery and Chitrankan Studio pages)', 'The layout and look of the homepage, the Artwork page, the Gallery page and the Chitrankan Studio page (Edit Page Design): section order, visibility, spacing, backgrounds, colours, fonts and new text, picture, video and content sections. Sections the administrator locks stay as they are; artwork and gallery records are never changed here.', [
            'view' => 'Open the Design Studio and preview the pages',
            'edit' => 'Rearrange and restyle sections, add and remove their own sections (as a draft for approval)',
            'media' => 'Change background pictures, pictures and videos',
            'ai' => 'Use the AI design assistant (counts towards the monthly AI limit)',
        ], 'Website management'],
        'fonts' => ['Fonts & Typography', 'The font library (uploaded WOFF2, WOFF, TTF and OTF fonts, each file checked) and the website typography: fonts, real weights, sizes, spacing and case for headings, body text, navigation, buttons, forms and single pages.', [
            'view' => 'See the fonts and the typography settings',
            'upload' => 'Upload new fonts and more weights of a font',
            'manage' => 'Rename, switch on or off and remove fonts (checks where each is used first)',
            'typography' => 'Change the website typography and its presets (as a draft for approval)',
        ], 'Website management'],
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
        if (isset(self::EXTRA_KEYS[$key])) return self::EXTRA_KEYS[$key][0];
        $c = array_search($key, self::WEB_KEYS, true);
        return $c === false ? null : $c;
    }

    /**
     * Preset levels on each category page: View only = the view actions; Limited = also the everyday
     * actions; Full = every action in the category. Full never includes administrator-only things,
     * because they are not in the catalog at all.
     */
    private const FULL_ONLY = ['content.edit_all', 'content.delete', 'content.categories', 'research.edit_all', 'research.delete', 'research.settings',
        'bookings.cancel', 'bookings.settings', 'bookings.links', 'journal.edit_all', 'journal.categories',
        'media.edit_original', 'media.edit_all', 'media.delete', 'calendar.delete', 'calendar.settings', 'requests.quote_approve', 'requests.receipts', 'requests.delete',
        'artworks.delete', 'artworks.price', 'artworks.taxonomy', 'collaborators.professions', 'collaborators.delete', 'students.delete', 'orders.cancel', 'billing.issue', 'billing.tax', 'billing.design', 'finance.approve', 'finance.export', 'reviews.moderate', 'fonts.manage', 'jobs.approve', 'jobs.check', 'jobs.manage'];

    public static function level(string $token): string
    {
        [$cat, $a] = explode('.', $token, 2) + [1 => ''];
        if ($a === 'view') return 'view';
        if (in_array($token, self::FULL_ONLY, true) || $a === 'media' || $a === 'upload_videos') return 'full';
        return 'limited';
    }

    /** Old permission names, and what each now means. Publishing is never given to staff any more. */
    private const PAGES_ALL = ['web_nav.*', 'web_footer.*', 'web_home.*', 'web_about.*', 'web_story.*', 'web_founder.*', 'web_fellowship.*', 'web_privacy.*'];
    private const LEGACY = [
        'content' => ['content.*', 'research.*', 'journal.*', 'media.image', 'media.video', 'media.writing', 'media.library', 'media.upload', 'media.edit_own'],
        'content:own' => ['content.create', 'content.edit_own', 'content.delete', 'content.media', 'research.create', 'research.edit_own', 'research.delete',
            'journal.create', 'journal.edit_own', 'journal.upload_images', 'journal.upload_videos', 'journal.delete_own', 'journal.submit',
            'media.image', 'media.video', 'media.writing', 'media.upload', 'media.edit_own'],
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

    /** Booking settings only the administrator changes. */
    public const BOOKING_ADMIN = ['max_advance_days', 'release_mode', 'release_weekday', 'release_monthday', 'release_until', 'calendar_months', 'auto_assign', 'timezone', 'approval_all', 'auto_complete_days'];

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
    /** Which kind of entry this is: Research projects and the Daily Journal are their own categories. */
    public static function entryCat(array $row): string
    {
        return match ($row['collection'] ?? '') { 'research' => 'research', 'journal' => 'journal', default => 'content' };
    }

    /** The action that manages categories and tags in an entry category. */
    public static function categoriesPerm(string $cat): string
    {
        return match ($cat) { 'research' => 'research.settings', 'journal' => 'journal.categories', default => 'content.categories' };
    }

    /** The action that asks to delete an entry. */
    public static function deletePerm(string $cat): string
    {
        return $cat === 'journal' ? 'journal.delete_own' : "$cat.delete";
    }

    /** May the caller set images (and videos) on an entry of this category? */
    public static function canEntryMedia(string $cat, bool $video = false): bool
    {
        if ($cat === 'journal') return Ctx::can($video ? 'journal.upload_videos' : 'journal.upload_images');
        if ($cat === 'research') return true;   // research documentation: guarded by create / edit
        return Ctx::can('content.media') || (!$video && MyGallery::access()['gallery']);   // artist collaborators: pictures of My Gallery in their own drafts
    }

    /** Settings keys outside Website management that a category edits, with the action needed. */
    public const EXTRA_KEYS = ['journal' => ['journal', 'categories'], 'design:home' => ['design', 'edit'], 'design:artworks' => ['design', 'edit'], 'design:gallery' => ['design', 'edit'], 'design:studio' => ['design', 'edit'], 'typography' => ['fonts', 'typography'], 'stats' => ['web_home', 'edit']];

    /** [category, action] that guards a settings key, or null (administrator only). */
    public static function settingGuard(string $key): ?array
    {
        if (isset(self::EXTRA_KEYS[$key])) return self::EXTRA_KEYS[$key];
        if (Design::isKey($key)) return ['design', 'edit'];   // every page's design (Design Studio)
        $c = self::settingCat($key);
        return $c === null ? null : [$c, 'edit'];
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
        'artworks' => ['price_mode' => 'on_request', 'currency' => 'INR', 'availability' => 'available', 'shipping_paise' => 0, 'coa' => true,
            'st_available' => true, 'st_sold_out' => false, 'st_part_of_larger' => false, 'st_enquiry_image' => false, 'st_enquiry_price' => false, 'show_price' => false],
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

    /** Media inside an entry's blocks (Daily Journal): [images, videos], each a sorted list of addresses. */
    public static function blockMedia(mixed $data): array
    {
        $img = [];
        $vid = [];
        foreach ((is_array($data) ? ($data['blocks'] ?? []) : []) as $b) {
            if (!is_array($b)) continue;
            $t = $b['type'] ?? '';
            if ($t === 'image' && !empty($b['src'])) $img[] = (string) $b['src'];
            if ($t === 'images') foreach ((array) ($b['items'] ?? []) as $it) if (!empty($it['src'])) $img[] = (string) $it['src'];
            if ($t === 'video') {
                if (!empty($b['src']) && empty($b['embed'])) $vid[] = (string) $b['src'];
                if (!empty($b['poster'])) $img[] = (string) $b['poster'];
            }
        }
        sort($img);
        sort($vid);
        return [$img, $vid];
    }

    /** New images or videos in an entry's blocks need the upload permissions. */
    private static function checkEntryMedia(string $c, array $old, array $new): void
    {
        [$oi, $ov] = self::blockMedia($old['data'] ?? null);
        [$ni, $nv] = self::blockMedia($new['data'] ?? null);
        if (array_diff($ni, $oi) && !self::canEntryMedia($c)) self::deny('You do not have permission to add images here');
        if (array_diff($nv, $ov) && !self::canEntryMedia($c, true)) self::deny('You do not have permission to add videos here');
    }
    /** Artwork columns and the action each needs; anything else on an artwork is 'artworks.edit'. */
    private static function artworkPerm(string $col): string
    {
        if (in_array($col, Artworks::PRICE, true)) return 'artworks.price';
        if (in_array($col, Artworks::IMAGES, true)) return 'artworks.images';
        if (in_array($col, Artworks::DETAILS, true)) return 'artworks.details';
        return 'artworks.edit';
    }

    private static function checkArtworkCols(array $cols, bool $new): void
    {
        $names = ['artworks.price' => 'prices', 'artworks.images' => 'photographs', 'artworks.details' => 'artwork details and status', 'artworks.edit' => 'artworks'];
        foreach ($cols as $c) {
            if (in_array($c, ['category', 'series'], true)) continue;   // follow category_id / series_id
            $p = self::artworkPerm($c);
            if ($new && $p === 'artworks.edit') continue;              // covered by artworks.create
            if (!Ctx::can($p)) self::deny('You do not have permission to change ' . $names[$p]);
        }
    }

    /** A new row from the data API: the per-action rules Policy::insert cannot see. */
    public static function checkInsert(string $table, array $row): void
    {
        if (Ctx::$service || Ctx::isAdmin()) return;
        if (isset(Hooks::TAX_COLS[$table]) && array_intersect(['tax_treatment', Hooks::TAX_COLS[$table], 'gst_rate'], self::filled($table, $row)) && !Tax::canTax()) {
            self::deny('Only an administrator who approves tax details can set GST treatments, HSN/SAC codes or rates');
        }
        switch ($table) {
            case 'entries':
                $c = self::entryCat($row);
                if (!Ctx::can("$c.create")) self::deny('You do not have permission to create ' . ($c === 'research' ? 'research' : ($c === 'journal' ? 'journal entries' : 'content')));
                if (($row['author_id'] ?? null) !== Ctx::uid() && !Ctx::can("$c.edit_all")) self::deny('New posts must be in your own name');
                if (in_array($row['status'] ?? 'draft', self::PUBLIC_STATUS, true)) self::deny('Only the administrator publishes. Submit it for approval.');
                if ($c !== 'research' && array_intersect(['cover', 'gallery'], self::filled($table, $row)) && !self::canEntryMedia($c)) self::deny('You do not have permission to add images here');
                self::checkEntryMedia($c, [], $row);
                break;
            case 'artworks':
                if (($row['status'] ?? 'draft') === 'published') self::deny('Only the administrator publishes. Submit it for approval.');
                self::checkArtworkCols(array_diff(self::filled($table, $row), ['status', 'st_available']), true);
                break;
            case 'collaborators':
                if (($row['status'] ?? 'draft') === 'published' || !empty($row['featured'])) self::deny('Only the administrator publishes or features. Submit it for approval.');
                if (!Ctx::can('collaborators.create')) self::deny('You do not have permission to add collaborators');
                if (array_intersect(Collaborators::SWITCHES, self::filled($table, $row))) self::deny('Only the administrator sets the artwork switches (sale, public, gallery, enquiries)');
                if (array_intersect(['photo', 'photos', 'videos', 'works'], self::filled($table, $row)) && !Ctx::can('collaborators.media')) self::deny('You do not have permission to add photographs or videos');
                break;
            case 'artwork_categories':
            case 'artwork_series':
                if (($row['status'] ?? 'draft') === 'published') self::deny('Only the administrator publishes. Submit it for approval.');
                if (!empty($row['founders'])) self::deny('Only the administrator chooses the Founders’ Artwork categories');
                if (!Ctx::can('artworks.taxonomy')) self::deny('You do not have permission to manage artwork categories and series');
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
        if (Ctx::$service) return;
        // Money on a booking changes only through a verified payment, “Confirm cash received” or a refund: for the administrator too.
        if ($table === 'bookings') {
            $m = self::changed($old, $new);
            if (array_intersect(['amount_paise', 'payment_method', 'booking_type', 'group_id', 'group_seq', 'cash_confirmed_by', 'cash_confirmed_at', 'cash_receipt', 'paid_paise'], $m)) self::deny('The price and payment of a booking cannot be changed here');
            if (in_array('payment_status', $m, true) && $new['payment_status'] !== 'refund_pending') self::deny('Payments are recorded by the payment itself, or with “Confirm cash received”');
        }
        if (Ctx::isAdmin()) return;
        $ch = self::changed($old, $new);
        if (!$ch) return;
        if (isset(Hooks::TAX_COLS[$table]) && array_intersect(['tax_treatment', Hooks::TAX_COLS[$table], 'gst_rate'], $ch) && !Tax::canTax()) {
            self::deny('Only an administrator who approves tax details can change GST treatments, HSN/SAC codes or rates');
        }
        $only = fn(array $allowed) => array_diff($ch, $allowed) === [];
        switch ($table) {
            case 'entries':
                $c = self::entryCat($old);
                if (self::entryCat($new) !== $c) self::deny('Content cannot be moved between Content and Research');
                if (array_intersect(['status', 'publish_at'], $ch)) self::deny('Only the administrator publishes or unpublishes. Submit it for approval.');
                if (!self::canEditEntry($old)) self::deny('You do not have permission to edit this');
                if (array_intersect(['category', 'tags'], $ch) && !Ctx::can(self::categoriesPerm($c))) self::deny('You do not have permission to manage categories and tags');
                if ($c !== 'research' && array_intersect(['cover', 'gallery'], $ch) && !self::canEntryMedia($c)) self::deny('You do not have permission to manage images and media');
                self::checkEntryMedia($c, $old, $new);
                if (in_array('author_id', $ch, true) && !Ctx::can("$c.edit_all")) self::deny('You can only edit your own posts');
                break;

            case 'artworks':
                if (array_intersect(['status', 'featured', 'sort'], $ch)) self::deny('Only the administrator publishes, features or reorders artworks. Submit it for approval.');
                self::checkArtworkCols($ch, false);
                break;
            case 'collaborators':
                if (array_intersect(['status', 'featured', 'sort'], $ch)) self::deny('Only the administrator publishes, features or reorders collaborators. Submit it for approval.');
                if (array_intersect(Collaborators::SWITCHES, $ch)) self::deny('Only the administrator sets the artwork switches (sale, public, gallery, enquiries)');
                if (array_intersect(['photo', 'photos', 'videos', 'works'], $ch) && !Ctx::can('collaborators.media')) self::deny('You do not have permission to change photographs or videos');
                if (array_diff($ch, ['photo', 'photos', 'videos', 'works', 'profession_id']) && !Ctx::can('collaborators.edit')) self::deny('You do not have permission to edit collaborators');
                break;
            case 'artwork_categories':
            case 'artwork_series':
                if (array_intersect(['status', 'sort', 'founders'], $ch)) self::deny('Only the administrator publishes, reorders or chooses the Founders’ Artwork categories. Submit it for approval.');
                if (!Ctx::can('artworks.taxonomy')) self::deny('You do not have permission to manage artwork categories and series');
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
                if (array_intersect(['consultant_id', 'assigned_at', 'assigned_by', 'session_id', 'series_id', 'seats', 'pay_option', 'participant'], $ch)) self::deny('Assign consultants from the booking’s Consultant panel, so the checks and emails happen');
                if (array_intersect(['meeting_link', 'admin_notes'], $ch) && !Ctx::can('bookings.edit')) self::deny('You do not have permission to edit bookings');
                if (in_array('payment_status', $ch, true)
                    && !($new['payment_status'] === 'refund_pending' && $old['payment_status'] === 'paid' && in_array($new['status'], ['cancelled', 'rejected'], true) && in_array('status', $ch, true))) {
                    self::deny('Only the administrator can change payment status');
                }
                if (array_intersect(['cancel_reason', 'cancelled_at'], $ch) && !Ctx::can('bookings.cancel') && !Ctx::can('bookings.approve')) self::deny('You do not have permission to cancel bookings');
                if (!$only(['status', 'meeting_link', 'admin_notes', 'payment_status', 'cancel_reason', 'cancelled_at'])) self::deny('Only the administrator can change these booking details');
                break;

            case 'booking_settings':
                // The advance booking window, the release rule, the visible calendar, the time zone and automatic assignment.
                if (array_intersect(self::BOOKING_ADMIN, $ch)) self::deny('Only the administrator can change the booking window, how dates are released, the time zone or automatic consultant assignment');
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
        // The private booking link's token is never read through the data API, not even by the administrator.
        if ($table === 'bookings' && in_array($col, ['link_token_hash', 'link_token_enc'], true)) return !Ctx::$service;
        if ($table === 'artworks') return Artworks::hiddenColumn($col);
        if (Ctx::$service || Ctx::isAdmin()) return false;
        if ($table === 'consultants' && in_array($col, ['email', 'phone', 'user_id', 'max_per_day', 'auto_assign'], true)) {
            return !Ctx::can('consultants.view') && !Ctx::can('consultants.assign') && !Ctx::can('bookings.view') && !Ctx::can('calendar.view');
        }
        return match ($table) {
            'quotes' => in_array($col, ['bank_details', 'payment_link', 'tax'], true),
            'requests' => $col === 'project' && !Ctx::can('requests.view'),   // the commission portal's private record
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
        if ($table === 'bookings' && !Ctx::$service) {
            if (array_key_exists('link_token_hash', $row)) $row['link_token_hash'] = null;
            if (array_key_exists('link_token_enc', $row)) $row['link_token_enc'] = null;
        }
        if ($table === 'artworks') return Artworks::redact($row);
        if ($table === 'collaborators') return Collaborators::redact($row);
        if (Ctx::$service || Ctx::isAdmin()) return $row;
        $owner = Ctx::uid() !== null && ($row['user_id'] ?? null) === Ctx::uid();
        switch ($table) {
            case 'requests':
                if (array_key_exists('project', $row) && !Ctx::can('requests.view')) $row['project'] = null;
                break;
            case 'quotes':
                if ($owner) break;   // the client sees where to pay on their own quotation
                if (array_key_exists('bank_details', $row)) $row['bank_details'] = null;
                if (array_key_exists('payment_link', $row)) $row['payment_link'] = null;
                if (isset($row['tax'])) $row['tax'] = self::stripBank($row['tax']);
                break;
            case 'invoices':
                if (!$owner && isset($row['tax'])) $row['tax'] = self::stripBank($row['tax']);
                break;
            case 'consultants':
                if (!Ctx::can('consultants.view') && !Ctx::can('consultants.assign') && !Ctx::can('bookings.view') && !Ctx::can('calendar.view')) {
                    foreach (['email', 'phone', 'user_id', 'max_per_day', 'auto_assign'] as $k) if (array_key_exists($k, $row)) $row[$k] = null;
                }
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

    public static function stripBank(mixed $v): mixed
    {
        if (!is_array($v)) return $v;
        foreach (self::BANK_KEYS as $k) unset($v[$k]);
        return $v ?: new \stdClass();
    }
}
