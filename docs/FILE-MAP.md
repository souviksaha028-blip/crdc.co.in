# CRDC website — FILE MAP (every file has a number)

Every file of the website has a **number**. Source files (HTML, CSS, JS…) also carry that number in their **first lines**, e.g. `<!-- FILE #102 · About CRDC · see docs/FILE-MAP.md -->`. On GitHub press `T` (or use search) and type the file name; or search the code for `FILE #102`.

> **Why the numbers are not in the file names:** a website links its pages by file name (`pages/about/about.html`, `css/style.css`…) and Google already knows these addresses. Renaming to `102-about.html` would break every link, the menu, and the address `crdc.co.in/pages/about/about.html`. So the number lives in this map and inside the file instead.

**Total: 249 files, 29.4 MB.** Biggest: the video #803 (8.7 MB) and the docs screenshot #946 (5.7 MB, not part of the live site).

## Quick guide — "I want to change…"

| I want to change… | Go to |
|---|---|
| Text, pictures, artworks, journal, prices, courses (normal content) | **Admin portal** → crdc.co.in/admin/login.html (no code needed) |
| Page title / description / big heading at top of a page (hero) | **#932** `tools/build_pages.py`, then run it |
| Home page layout | **#101** `index.html`, **#601** `js/pages/home.js`, **#403** `css/home.css` |
| Header menu or footer links | **#503** `js/components.js` (or Admin → Settings) |
| Colours, fonts, buttons, overall look | **#401** `css/style.css` |
| Mobile view problems | **#404** `css/responsive.css` |
| Supabase / Razorpay keys (public) | **#501** `js/config.js` |
| Starter texts (when database is empty) | **#507** `js/content.js` |
| A form (contact, commission…) | **#607** `js/pages/forms.js` |
| Booking steps | **#510** `js/booking.js` |
| Customer portal | 200s + **#514** `js/customer.js` + **#405** `css/customer.css` |
| Admin portal | 300s + 700s + **#406** `css/admin.css` |
| Email wording | **#913** `supabase/functions/_shared/email.ts` |
| Replace a photo / logo | 800s — upload new file with the **same name** (and the `-sm` version too) |

## Number ranges

| Range | What | Folder |
|---|---|---|
| 100–199 | Public website pages | (top folder) |
| 200–299 | Customer portal pages | `customer/` |
| 300–399 | Admin portal pages | `admin/` |
| 400–499 | Design (CSS) | `css/` |
| 500–599 | Shared JavaScript | `js/` |
| 600–699 | Public page code | `js/pages/` |
| 700–799 | Admin portal code | `js/admin/` |
| 800–899 | Pictures, logos, fonts, video | `assets/` |
| 900–929 | Backend (database, server functions) | `supabase/`, `database/` |
| 930–999 | Tools, guides, site files | `tools/`, `docs/`, top folder |
| 1000–1099 | Hostinger backend (PHP API) | `api/` |

## 1 · PUBLIC WEBSITE PAGES (100–199)

What every visitor sees at crdc.co.in. Page body text/pictures come from the Admin portal (or js/content.js #507 in preview mode).

| # | File | What it is | Edit / notes | Size |
|---|---|---|---|---|
| **101** | [`index.html`](../index.html) | HOME page (crdc.co.in) | Hand-written. Code: js/pages/home.js (#601), style: css/home.css (#403) | 15.3 KB |
| **102** | [`pages/about/about.html`](../pages/about/about.html) | About CRDC | Code: js/pages/institution.js (#602). Hero text: tools/build_pages.py (#932) | 1.7 KB |
| **103** | [`pages/founding-story/founding-story.html`](../pages/founding-story/founding-story.html) | The Founding Story | Code: #602. Hero text: tools/build_pages.py (#932) | 1.6 KB |
| **104** | [`pages/founder/founder.html`](../pages/founder/founder.html) | Founder — Souvik Saha | Code: #602. Hero text: tools/build_pages.py (#932) | 1.6 KB |
| **105** | [`pages/timeline/timeline.html`](../pages/timeline/timeline.html) | Institutional Timeline | Code: #602. Hero text: tools/build_pages.py (#932) | 1.4 KB |
| **106** | [`pages/exhibitions/exhibitions.html`](../pages/exhibitions/exhibitions.html) | Exhibition Archive | Code: #602. Hero text: tools/build_pages.py (#932) | 1.4 KB |
| **107** | [`pages/publications/publications.html`](../pages/publications/publications.html) | Publications | Code: #602. Hero text: tools/build_pages.py (#932) | 1.4 KB |
| **108** | [`pages/faq/faq.html`](../pages/faq/faq.html) | FAQ | Code: #602. Hero text: tools/build_pages.py (#932) | 1.4 KB |
| **109** | [`pages/privacy/privacy.html`](../pages/privacy/privacy.html) | Privacy & Terms | Code: #602. Hero text: tools/build_pages.py (#932) | 1.4 KB |
| **110** | [`pages/concepts/concepts.html`](../pages/concepts/concepts.html) | Concepts & Philosophy (list) | Code: js/pages/archive.js (#603). Hero text: tools/build_pages.py (#932) | 1.5 KB |
| **111** | [`pages/concept/concept.html`](../pages/concept/concept.html) | One concept (detail page) | Code: #603. Hero text: tools/build_pages.py (#932) | 1.0 KB |
| **112** | [`pages/research/research.html`](../pages/research/research.html) | Research & Material Laboratory (list) | Code: #603. Hero text: tools/build_pages.py (#932) | 1.7 KB |
| **113** | [`pages/research-project/research-project.html`](../pages/research-project/research-project.html) | One research project (detail page) | Code: #603. Hero text: tools/build_pages.py (#932) | 1.1 KB |
| **114** | [`pages/journal/journal.html`](../pages/journal/journal.html) | Journal (blog list) | Code: #603. Hero text: tools/build_pages.py (#932) | 1.5 KB |
| **115** | [`pages/post/post.html`](../pages/post/post.html) | One journal post (detail page) | Code: #603. Hero text: tools/build_pages.py (#932) | 1.0 KB |
| **116** | [`pages/gallery/gallery.html`](../pages/gallery/gallery.html) | Gallery | Code: #603. Hero text: tools/build_pages.py (#932) | 1.4 KB |
| **117** | [`pages/encyclopedia/encyclopedia.html`](../pages/encyclopedia/encyclopedia.html) | Material Encyclopedia | Code: #603. Hero text: tools/build_pages.py (#932) | 1.5 KB |
| **118** | [`pages/library/library.html`](../pages/library/library.html) | Research Library | Code: #603. Hero text: tools/build_pages.py (#932) | 1.4 KB |
| **119** | [`pages/interviews/interviews.html`](../pages/interviews/interviews.html) | Artist Interviews | Code: #603. Hero text: tools/build_pages.py (#932) | 1.5 KB |
| **120** | [`pages/consultancy/consultancy.html`](../pages/consultancy/consultancy.html) | Consultancy (service categories) | Code: js/pages/consultancy.js (#604). Hero text: tools/build_pages.py (#932) | 1.7 KB |
| **121** | [`pages/service/service.html`](../pages/service/service.html) | One consultation service (detail page) | Code: #604. Hero text: tools/build_pages.py (#932) | 1.0 KB |
| **122** | [`pages/booking/booking.html`](../pages/booking/booking.html) | Book a Consultation (booking flow) | Code: js/booking.js (#510). Hero text: tools/build_pages.py (#932) | 1.5 KB |
| **123** | [`pages/payment-process/payment-process.html`](../pages/payment-process/payment-process.html) | How booking & payment work (info page) | Static text inside this file. Linked from footer | 5.5 KB |
| **124** | [`pages/artworks/artworks.html`](../pages/artworks/artworks.html) | Artworks shop (list) | Code: js/pages/shop.js (#605). Hero text: tools/build_pages.py (#932) | 1.5 KB |
| **125** | [`pages/artwork/artwork.html`](../pages/artwork/artwork.html) | One artwork (detail page) | Code: #605. Hero text: tools/build_pages.py (#932) | 1.0 KB |
| **126** | [`pages/artwork-details/artwork-details.html`](../pages/artwork-details/artwork-details.html) | Old address → redirects to artwork/artwork.html | Do not edit | 803 B |
| **127** | [`pages/cart/cart.html`](../pages/cart/cart.html) | Shopping cart | Code: #605. Hero text: tools/build_pages.py (#932) | 1.2 KB |
| **128** | [`pages/checkout/checkout.html`](../pages/checkout/checkout.html) | Checkout | Code: #605 + js/payment.js (#511). Hero text: tools/build_pages.py (#932) | 1.3 KB |
| **129** | [`pages/education/education.html`](../pages/education/education.html) | Education & Workshops | Code: js/pages/education.js (#606). Hero text: tools/build_pages.py (#932) | 1.6 KB |
| **130** | [`pages/contact/contact.html`](../pages/contact/contact.html) | Contact form | Code: js/pages/forms.js (#607). Hero text: tools/build_pages.py (#932) | 1.4 KB |
| **131** | [`pages/collaborations/collaborations.html`](../pages/collaborations/collaborations.html) | Collaborations form | Code: #607. Hero text: tools/build_pages.py (#932) | 1.6 KB |
| **132** | [`pages/fellowship/fellowship.html`](../pages/fellowship/fellowship.html) | Research Fellowship / Open Submissions form | Code: #607. Hero text: tools/build_pages.py (#932) | 1.5 KB |
| **133** | [`pages/commissions/commissions.html`](../pages/commissions/commissions.html) | Commissioned Artworks form | Code: #607. Hero text: tools/build_pages.py (#932) | 1.7 KB |
| **134** | [`pages/materials/materials.html`](../pages/materials/materials.html) | Custom Material Development form | Code: #607. Hero text: tools/build_pages.py (#932) | 1.7 KB |
| **135** | [`404/404.html`](../404/404.html) | Page not found (error page) | Generated by #932 | 1.4 KB |
| **136** | [`pages/client-booking/client-booking.html`](../pages/client-booking/client-booking.html) | Your booking: the client reviews, confirms & pays a custom booking from a private link (never indexed) | Code: js/pages/clientbooking.js (#532) | 1.3 KB |
| **137** | [`pages/collaborators/collaborators.html`](../pages/collaborators/collaborators.html) | Our Collaborators: everyone, filtered by profession and status | Code: js/pages/collaborators.js (#608) | 1.6 KB |
| **138** | [`pages/collaborator/collaborator.html`](../pages/collaborator/collaborator.html) | One collaborator: profile and the story of the work together | Code: #608 | 1.2 KB |
| **139** | [`pages/students/students.html`](../pages/students/students.html) | Student Collaboration: published student work with filters | Code: js/pages/students.js (#609) | 1.7 KB |
| **140** | [`pages/student-work/student-work.html`](../pages/student-work/student-work.html) | One student work | Code: #609 | 1.1 KB |
| **141** | [`pages/student/student.html`](../pages/student/student.html) | One student and their published work | Code: #609 | 1.1 KB |
| **142** | [`pages/guardian/guardian.html`](../pages/guardian/guardian.html) | Parent or guardian approves a student account (private, noindex) | Code: #609 | 1.3 KB |
| **143** | [`pages/topic/topic.html`](../pages/topic/topic.html) | Category page for headings made in Site structure; Custom Material List | Code: #610 | 1.3 KB |
| **144** | [`pages/conservation/conservation.html`](../pages/conservation/conservation.html) | Conservation and Restoration request form | Code: #607 | 1.3 KB |
| **145** | [`pages/pay/pay.html`](../pages/pay/pay.html) | Pay CRDC from a private payment link | Code: #613 | 1.2 KB |
| **146** | [`collaborator/login.html`](../collaborator/login.html) | Collaborator sign in (decorative page, same secure sign-in) | Code: js/auth.js (#512) | 1.2 KB |
| **147** | [`pages/search/search.html`](../pages/search/search.html) | Search the website: results by kind, filters, empty and error states | Code: #543 | 1.7 KB |
| **148** | [`pages/chitrankan-studio/chitrankan-studio.html`](../pages/chitrankan-studio/chitrankan-studio.html) | Chitrankan Studio page (shell; generated by tools/build_pages.py) | #614 #412 | 2 KB |
| **149** | [`pages/page/page.html`](../pages/page/page.html) | A page created in the Design Studio (page.html?p=<address>) | #615 #1065 | 1 KB |
| **150** | [`collaborator/reset.html`](../collaborator/reset.html) | Artist collaborators: forgot password, in their own window | Code: js/auth.js (#512) · #146 #1068 | 1.4 KB |

## 2 · CUSTOMER PORTAL (200–299) — folder customer/

Customer's own account: crdc.co.in/customer/… All use js/customer.js (#514) or js/auth.js (#512), style css/customer.css (#405).

| # | File | What it is | Edit / notes | Size |
|---|---|---|---|---|
| **201** | [`customer/login.html`](../customer/login.html) | Customer sign in | Code: js/auth.js (#512) | 1.2 KB |
| **202** | [`customer/register.html`](../customer/register.html) | Create an account | Code: #512 | 1.2 KB |
| **203** | [`customer/reset.html`](../customer/reset.html) | Reset password | Code: #512 | 1.2 KB |
| **204** | [`customer/dashboard.html`](../customer/dashboard.html) | My account (customer home) | Code: js/customer.js (#514) | 1.1 KB |
| **205** | [`customer/bookings.html`](../customer/bookings.html) | My bookings (reschedule / cancel) | Code: #514 | 1.1 KB |
| **206** | [`customer/orders.html`](../customer/orders.html) | My artwork orders & tracking | Code: #514 + js/fulfil.js (#517) | 1.1 KB |
| **207** | [`customer/requests.html`](../customer/requests.html) | My requests & quotes | Code: #514 | 1.2 KB |
| **208** | [`customer/quotation.html`](../customer/quotation.html) | One quotation (view / pay) | Code: #514 + #511 | 1.2 KB |
| **209** | [`customer/invoice.html`](../customer/invoice.html) | Printable invoice / bill | Code: #514 + js/hsn.js (#518) | 1.1 KB |
| **210** | [`customer/profile.html`](../customer/profile.html) | My profile | Code: #514 | 1.1 KB |
| **211** | [`customer/studio.html`](../customer/studio.html) | MY STUDIO, old address: opens the collaborators' dashboard (#349) | Code: js/studio.js (#533) | 1.2 KB |
| **212** | [`customer/collaborate.html`](../customer/collaborate.html) | Collaborate with CRDC: applications for Student and Artist Collaboration | Code: #514 #563 | 1.4 KB |
| **213** | [`customer/jobs.html`](../customer/jobs.html) | Job orders given to a student collaborator, in the collaborators' menu | Code: #514 #557 #566 · #414 #1071 | 1.3 KB |
| **214** | [`customer/messages.html`](../customer/messages.html) | Messages of a student | Code: #514 #558 · #415 #1069 | 1.3 KB |
| **215** | [`customer/review.html`](../customer/review.html) | Review page of a student’s submitted work | Code: #514 #560 · #417 #1074 | 1.4 KB |
| **216** | [`customer/gallery.html`](../customer/gallery.html) | My Gallery of a student collaborator, in the collaborators' menu | Code: #514 #562 #566 · #418 #1076 | 1.2 KB |
| **217** | [`customer/interviews.html`](../customer/interviews.html) | My interviews of an applicant or student | Code: #514 #564 · #420 #1078 | 1.2 KB |

## 3 · ADMIN PORTAL (300–399) — folder admin/

Staff only: crdc.co.in/admin/… Each page's code is in js/admin/ (700s), style css/admin.css (#406).

| # | File | What it is | Edit / notes | Size |
|---|---|---|---|---|
| **301** | [`admin/login.html`](../admin/login.html) | Staff sign in | Code: js/auth.js (#512) | 1.1 KB |
| **302** | [`admin/dashboard.html`](../admin/dashboard.html) | Dashboard & analytics | Code: js/admin/dashboard.js (#703) | 1.1 KB |
| **303** | [`admin/content.html`](../admin/content.html) | Content (journal, gallery, publications, timeline…) | Code: js/admin/content.js (#704) | 1.1 KB |
| **304** | [`admin/research.html`](../admin/research.html) | Research entries | Code: #704 | 1.1 KB |
| **305** | [`admin/bookings.html`](../admin/bookings.html) | Bookings (approve, links, refunds) | Code: js/admin/bookings.js (#705) | 1.1 KB |
| **306** | [`admin/calendar.html`](../admin/calendar.html) | Booking Availability: window, hours, holidays, leave | Code: js/admin/calendar.js (#706) | 1.1 KB |
| **307** | [`admin/requests.html`](../admin/requests.html) | Requests & quotations | Code: js/admin/requests.js (#707) | 1.1 KB |
| **308** | [`admin/artworks.html`](../admin/artworks.html) | Artworks catalogue (shop) | Code: js/admin/artworks.js (#708) | 1.1 KB |
| **309** | [`admin/orders.html`](../admin/orders.html) | Artwork orders, shipping, invoices | Code: js/admin/orders.js (#709) | 1.1 KB |
| **310** | [`admin/pricing.html`](../admin/pricing.html) | Consultancy & Teaching Services | Code: js/admin/pricing.js (#710) | 1.1 KB |
| **311** | [`admin/courses.html`](../admin/courses.html) | Courses & workshop registrations | Code: js/admin/courses.js (#711) | 1.1 KB |
| **312** | [`admin/customers.html`](../admin/customers.html) | Customers & staff roles | Code: js/admin/customers.js (#712) | 1.1 KB |
| **313** | [`admin/settings.html`](../admin/settings.html) | Settings (site text, colours, logo, menu, contact) | Code: js/admin/settings.js (#713) | 1.1 KB |
| **314** | [`admin/account.html`](../admin/account.html) | My account: own password and what I can do (staff) | Code: js/admin/account.js (#715) | 1.2 KB |
| **315** | [`admin/approvals.html`](../admin/approvals.html) | Pending approvals: review staff work, approve, then save as a draft or publish, request changes, reject (administrator only) | Code: js/admin/approvals.js (#718) | 1.2 KB |
| **316** | [`admin/activity.html`](../admin/activity.html) | Activity log & audit history, per-person history (administrator only) | Code: js/admin/activity.js (#719) | 1.2 KB |
| **317** | [`admin/media.html`](../admin/media.html) | Media Library: originals, edited versions, usage, archive | Code: js/admin/media.js (#721) | 1.2 KB |
| **318** | [`admin/journal.html`](../admin/journal.html) | Daily Journal: entries list and block editor | Code: js/admin/journal.js (#720) | 1.2 KB |
| **319** | [`admin/custom-booking.html`](../admin/custom-booking.html) | Custom bookings: configure, price, client links | Code: js/admin/custombooking.js (#728) | 1.2 KB |
| **320** | [`admin/collaborators.html`](../admin/collaborators.html) | Collaboration Management: collaborators and profession categories | Code: js/admin/collaborators.js (#730) | 1.2 KB |
| **321** | [`admin/students.html`](../admin/students.html) | Student Community admin page | Code: js/admin/students.js (#731) | 1.2 KB |
| **322** | [`admin/bills.html`](../admin/bills.html) | GST & Invoice admin page | Code: js/admin/bills.js (#732) | 1.2 KB |
| **323** | [`admin/design.html`](../admin/design.html) | Design Studio admin page (homepage; ?page=artworks or gallery = Edit Page Design) | Code: js/admin/design.js (#733) | 1.2 KB |
| **324** | [`admin/consultants.html`](../admin/consultants.html) | Consultants admin page | Code: js/admin/consultants.js (#735) | 1.2 KB |
| **325** | [`admin/structure.html`](../admin/structure.html) | Site structure admin page | Code: js/admin/structure.js (#736) | 1.2 KB |
| **326** | [`admin/gallery.html`](../admin/gallery.html) | Gallery admin page | Code: js/admin/gallery.js (#737) | 1.2 KB |
| **327** | [`admin/classes.html`](../admin/classes.html) | My classes admin page (teachers confirm completed classes) | Code: js/admin/classes.js (#738) | 1.2 KB |
| **328** | [`admin/emails.html`](../admin/emails.html) | Email log admin page | Code: js/admin/emails.js (#739) | 1.1 KB |
| **329** | [`admin/paylinks.html`](../admin/paylinks.html) | Payment links admin page | Code: js/admin/paylinks.js (#740) | 1.2 KB |
| **330** | [`admin/people.html`](../admin/people.html) | Staff directory admin page | Code: js/admin/people.js (#741) | 1.1 KB |
| **331** | [`admin/collab-requests.html`](../admin/collab-requests.html) | Collaboration requests admin page | Code: js/admin/collabrequests.js (#742) | 1.2 KB |
| **332** | [`admin/reviews.html`](../admin/reviews.html) | Reviews & ratings admin page | Code: js/admin/reviews.js (#746) | 1 KB |
| **333** | [`admin/fonts.html`](../admin/fonts.html) | Fonts & typography admin page | Code: js/admin/fonts.js (#747) | 1 KB |
| **334** | [`admin/search.html`](../admin/search.html) | Search the administration: every record this person may see | Code: #749 | 1.2 KB |
| **335** | [`admin/administrator.html`](../admin/administrator.html) | Administrator sign-in window (separate from staff) | #411 #544 | 1.3 KB |
| **336** | [`admin/advance.html`](../admin/advance.html) | Advance admin page (homepage pop-up posts and timing) | Code: js/admin/advance.js (#751) | 1.2 KB |
| **337** | [`admin/accounts.html`](../admin/accounts.html) | Accounts & GST returns admin page | #752 #1062 | 1 KB |
| **338** | [`admin/reset.html`](../admin/reset.html) | Staff: forgot password, in the staff window | Code: #512 · #301 #1068 | 1.3 KB |
| **339** | [`admin/administrator-reset.html`](../admin/administrator-reset.html) | Administrator: forgot password, in the administrator window | Code: #512 · #335 #1068 | 1.3 KB |
| **340** | [`admin/messages.html`](../admin/messages.html) | Messages: the administrator with one person or a group | Code: #759 · #1069 | 1.1 KB |
| **341** | [`admin/jobs.html`](../admin/jobs.html) | Job orders: list, one job, giving a job | Code: #557 · #414 #1071 | 1.2 KB |
| **342** | [`admin/work.html`](../admin/work.html) | Work history & drafts: who did what, approved drafts with their references | Code: #761 · #559 #416 #1073 | 1.3 KB |
| **343** | [`admin/review.html`](../admin/review.html) | Review page of one submitted version (address with a key after #) | Code: #560 · #417 #1074 | 1.3 KB |
| **344** | [`admin/my-gallery.html`](../admin/my-gallery.html) | My Gallery of an artist collaborator | Code: #562 · #418 #1076 | 1.2 KB |
| **345** | [`admin/gallery-access.html`](../admin/gallery-access.html) | My Gallery access: who has the gallery and the image editor (administrator) | Code: #763 · #418 #1076 | 1.2 KB |
| **346** | [`admin/interviews.html`](../admin/interviews.html) | My interviews of interviewers and the administrator | Code: #564 #565 · #420 #1078 | 1.2 KB |
| **347** | [`collaborator/student.html`](../collaborator/student.html) | Student collaborator sign in (User ID or email address) | Code: js/auth.js (#512) | 1.4 KB |
| **348** | [`collaborator/setup.html`](../collaborator/setup.html) | Collaborators choose their first password (link of the welcome email) | Code: js/auth.js (#512) · #1081 | 1.4 KB |
| **349** | [`collaborator/dashboard.html`](../collaborator/dashboard.html) | Collaborators' dashboard for students and artists | Code: #566 #533 · #419 #1081 | 1.3 KB |

## 4 · DESIGN / STYLE — CSS (400–499) — folder css/

Colours, fonts, spacing, layout.

| # | File | What it is | Edit / notes | Size |
|---|---|---|---|---|
| **401** | [`css/style.css`](../css/style.css) | MAIN design: colours, fonts, header, menu, footer, buttons, cards | Used by every page | 70.6 KB |
| **402** | [`css/pages.css`](../css/pages.css) | Inner pages (all pages except home) |  | 15.2 KB |
| **403** | [`css/home.css`](../css/home.css) | Home page only | Used by #101 | 1.7 KB |
| **404** | [`css/responsive.css`](../css/responsive.css) | Mobile / tablet sizes and printing | Used by every page | 2.7 KB |
| **405** | [`css/customer.css`](../css/customer.css) | Sign-in screens, customer portal, printed invoices | 200s | 11.1 KB |
| **406** | [`css/admin.css`](../css/admin.css) | Admin portal | 300s | 86.7 KB |
| **407** | [`css/editor.css`](../css/editor.css) | CRDC Creative Editor (image, video, writing), Layers panel, canvas resize mode, touch layout (upload box moved to #410) | Loaded on demand by #727 | 24.3 KB |
| **408** | [`css/design.css`](../css/design.css) | Homepage Design Studio: backgrounds, custom sections, preview marks | index.html, #733 | 2.9 KB |
| **409** | [`css/studentcard.css`](../css/studentcard.css) | Student post homepage card, design editor, homepage slideshow | #611 | 4.9 KB |
| **410** | [`css/uploads.css`](../css/uploads.css) | Uploads box (name, %, done, failed + Retry/Cancel) and the Media Library chooser | Loaded on demand by #536 | 6.3 KB |
| **411** | [`css/login.css`](../css/login.css) | Sign-in pages: visitors & students (wine wall, founder's sketch), artist collaborators (rust wall, glass card), staff/admin (painting); Arrange bar | Linked by the sign-in pages | 20.8 KB |
| **411** | [`css/billlayout.css`](../css/billlayout.css) | Bills drawn with a bill design: A4 page, positioned elements, stamp, print | Loaded on demand by #537 | 4.2 KB |
| **412** | [`css/studio.css`](../css/studio.css) | Chitrankan Studio page: mosaic, process rail, video grid, masonry, staggered grid | #614 | 4 KB |
| **414** | [`css/jobs.css`](../css/jobs.css) | Job orders | #341 #213 | 6.2 KB |
| **415** | [`css/messages.css`](../css/messages.css) | Messages | #340 #214 | 9.2 KB |
| **416** | [`css/worktrace.css`](../css/worktrace.css) | Tracing work: group activity, asked against done, histories, approved drafts | #559 | 5.6 KB |
| **417** | [`css/workreview.css`](../css/workreview.css) | Review page, before/after pictures, questions before work is sent | #560 | 6.3 KB |
| **418** | [`css/mygallery.css`](../css/mygallery.css) | My Gallery and its access page | #562 #763 | 3.2 KB |
| **419** | [`css/collab.css`](../css/collab.css) | Collaboration applications: the forms and the review window | #563 #742 | 11.8 KB |
| **420** | [`css/interview.css`](../css/interview.css) | Interviews and the interview room | #564 #565 | 15.4 KB |

## 5 · JAVASCRIPT — SHARED / CORE (500–599) — folder js/

Logic used by many pages.

| # | File | What it is | Edit / notes | Size |
|---|---|---|---|---|
| **501** | [`js/config.js`](../js/config.js) | SETTINGS: Supabase URL & key, Razorpay key, currency, time zone | Public keys only — never put secret keys here | 1.9 KB |
| **502** | [`js/main.js`](../js/main.js) | Starts every page; decides which code file a page loads |  | 5 KB |
| **503** | [`js/components.js`](../js/components.js) | HEADER, MENU, FOOTER (links, footer text), pop-ups, helpers | Change menu/footer here | 28 KB |
| **504** | [`js/database.js`](../js/database.js) | All reading/writing of data (Supabase); visitor/customer uploads go through #536 with progress and Retry |  | 24.3 KB |
| **505** | [`js/session.js`](../js/session.js) | Login session helpers |  | 4.1 KB |
| **506** | [`js/fileopen.js`](../js/fileopen.js) | Opens private files (receipts, references) |  | 1.1 KB |
| **507** | [`js/content.js`](../js/content.js) | STARTER CONTENT: texts of services, artworks, research, journal… | Used when no database data; also source for supabase/seed.sql | 62.3 KB |
| **508** | [`js/formkit.js`](../js/formkit.js) | Shared form builder for enquiry forms |  | 6.8 KB |
| **509** | [`js/captcha.js`](../js/captcha.js) | Bot protection on forms (Cloudflare Turnstile) |  | 2.5 KB |
| **510** | [`js/booking.js`](../js/booking.js) | Booking flow (service → date → time → pay) | Page #122 | 20.7 KB |
| **511** | [`js/payment.js`](../js/payment.js) | Razorpay payment checkout |  | 4.0 KB |
| **512** | [`js/auth.js`](../js/auth.js) | Sign in / register / reset password | Pages #201–203, #301 | 48.6 KB |
| **513** | [`js/vendor-qr.js`](../js/vendor-qr.js) | QR-code generator (3rd-party, do not edit) |  | 10.6 KB |
| **514** | [`js/customer.js`](../js/customer.js) | Customer portal logic | Pages #204–210 | 56.8 KB |
| **515** | [`js/vendor/supabase.js`](../js/vendor/supabase.js) | Supabase library (3rd-party, do not edit) |  | 217.6 KB |
| **516** | [`js/vendor/purify.es.mjs`](../js/vendor/purify.es.mjs) | DOMPurify safety library (3rd-party, do not edit) |  | 87.0 KB |
| **517** | [`js/fulfil.js`](../js/fulfil.js) | Commission & artwork order progress (customer + admin) |  | 4.1 KB |
| **518** | [`js/hsn.js`](../js/hsn.js) | HSN/SAC codes, GST and printed bill |  | 27.7 KB |
| **519** | [`js/vendor/LICENSE-supabase.txt`](../js/vendor/LICENSE-supabase.txt) | Licence of #515 |  | 1.0 KB |
| **520** | [`js/vendor/LICENSE-dompurify.txt`](../js/vendor/LICENSE-dompurify.txt) | Licence of #516 |  | 11.1 KB |
| **521** | [`js/vendor/tesseract/`](../js/vendor/tesseract/) | Tesseract.js 7.0.0 OCR, self-hosted (library, worker, WebAssembly core, English data; 3rd-party, do not edit) | Used by #538 | 15 MB |
| **561** | [`js/vendor/pdfjs/`](../js/vendor/pdfjs/) | PDF.js 6.5.438 PDF reader, self-hosted (library, worker, picture decoders, fonts; 3rd-party, do not edit) | Used by #538 | 3.6 MB |
| **561b** | [`js/vendor/daily/`](../js/vendor/daily/) | daily-js 0.96.0 video calls, self-hosted (3rd-party, do not edit) | Used by #565 | 270 KB |
| **531** | [`js/journal-view.js`](../js/journal-view.js) | Daily Journal on the website: blocks, diary cards, entry layout | Used by journal, entry and home pages, #720 | 6.1 KB |
| **532** | [`js/pages/clientbooking.js`](../js/pages/clientbooking.js) | Client booking page: confirm & pay, request changes, contact, add to calendar | #136; preview in #728 | 16.0 KB |
| **533** | [`js/studio.js`](../js/studio.js) | MY STUDIO: enrolment, work editor, preview, history, public profile | #211 | 32.8 KB |
| **534** | [`js/bills.js`](../js/bills.js) | Draws a manual bill (GST tax invoice or non-GST bill) for screen and print | #732, customer/invoice.html?bill= | 2.0 KB |
| **535** | [`js/design.js`](../js/design.js) | Draws the saved homepage, Artwork page and Gallery page designs (order, hide, colours, backgrounds, heading wording, custom sections, feeds) | #601, #605, #733 | 22.2 KB |
| **536** | [`js/uploads.js`](../js/uploads.js) | One upload engine for the whole site: real progress %, Uploads box, error shown, Retry/Cancel on failure | #504, #727 | 6.8 KB |
| **537** | [`js/billlayout.js`](../js/billlayout.js) | A bill drawn with a bill design: positioned elements on A4, payment QR, pushes elements down when lines overflow | #534, #743, #744 | 15 KB |
| **538** | [`js/ocr.js`](../js/ocr.js) | Reads text from an uploaded PDF, photo or scan in the browser (PDF.js, Tesseract) and proposes fields for a person to check | #521, #561, #744 | 15.8 KB |
| **539** | [`js/taxpick.js`](../js/taxpick.js) | GST treatment, approved HSN/SAC code and rate pickers; code search, GST portal links, unverified Claude suggestions, code review form | #1053 | 15 KB |
| **540** | [`js/reviews.js`](../js/reviews.js) | Stars, rating summaries, public review lists and the client review form (approved reviews only) | #1056 | 6 KB |
| **541** | [`js/typography.js`](../js/typography.js) | Website typography: built-in and uploaded fonts, real weights only, roles, pages, devices, cached CSS, preview | #1057 #747 | 13 KB |
| **542** | [`js/canvas.js`](../js/canvas.js) | Free-layout homepage sections: elements, per-device CSS (computer, tablet, phone column), slideshows | #535 #748 | 14 KB |
| **543** | [`js/search.js`](../js/search.js) | Global search: header search with results as you type, the results pages, filters, loading/empty/error states | #1058 #147 #749 | 15 KB |
| **544** | [`js/idle.js`](../js/idle.js) | Sign-out after inactivity: warning, Stay signed in, ends when the browser closes, Remember me cookie | #1059 | 8 KB |
| **545** | [`js/showcase.js`](../js/showcase.js) | Homepage slideshow of hand-picked student and artist collaborators' work (fade or slide, timing, swipe) | #601 #750 #1043 | 4 KB |
| **546** | [`js/advance.js`](../js/advance.js) | Advance pop-ups on the homepage: timing, per-visit limit, repeat rules, accessible card | #601 #751 #1060 | 6 KB |
| **547** | [`js/pageedit.js`](../js/pageedit.js) | Edit directly on the page (Design Studio preview): choose, drag, resize, double-click to rewrite, lock, guides, the blocks around an item; tells the studio | #535 #733 | 29 KB |
| **548** | [`js/address.js`](../js/address.js) | Address forms: Indian PIN code look-up, choose on a map, current location (with permission), consent for saving the map location | #549 #1202 #1061 | 14 KB |
| **549** | [`js/vendor/leaflet/`](../js/vendor/leaflet/) | Leaflet 1.9.4 map library, self-hosted (BSD-2; 3rd-party, do not edit); OpenStreetMap tiles | Used by #548 | 170 KB |
| **550** | [`js/pages/artwork-redirect.js`](../js/pages/artwork-redirect.js) | Old artwork-details address → artwork.html (external file so no inline script is needed) | #126 | 1 KB |
| **551** | [`js/sitepages.js`](../js/sitepages.js) | Every public page for the Design Studio's page panel (design ids, groups); in step with Design::SITE_PAGES | #733 #535 | 4 KB |
| **552** | [`js/blocks.js`](../js/blocks.js) | Design Studio blocks on the page: background layers, main picture under a slideshow, borders, shadows, flex and grid, added content, embeds from four allowed sites | #535 #754 | 30 KB |
| **553** | [`js/screens.js`](../js/screens.js) | Design Studio screens: what computers, tablets, phones and added width ranges have of their own, what they follow, where things are hidden, sizes that follow the screen | #535 #552 #733 | 8 KB |
| **554** | [`js/draftpreview.js`](../js/draftpreview.js) | Preview Website: this tab shows the designer's own unpublished drafts, with a bar to go back or close; visitors never see them | #535 #615 #1066 | 4 KB |
| **555** | [`js/numbox.js`](../js/numbox.js) | A number to type beside every slider (less, number, more): Design Studio, Fonts, Creative Editor, Video Editor | #733 #753 | 5 KB |
| **556** | [`js/compareframe.js`](../js/compareframe.js) | Before and after: a website page drawn with a submitted (or earlier) item, only inside the review page | #758 #503 | 3.9 KB |
| **557** | [`js/jobs.js`](../js/jobs.js) | Job orders: list, one job with its progress, giving a job (administration and student account) | #341 #213 · #1071 | 58.5 KB |
| **558** | [`js/messages.js`](../js/messages.js) | Messages: conversations, groups, students and artist collaborators with each other, requests, photos, files, emoji | #759 #214 · #1069 | 35.4 KB |
| **559** | [`js/worktrace.js`](../js/worktrace.js) | Tracing work: statuses, references, group activity, versions, history of a person, approved drafts | #557 #718 #761 #701 · #1073 | 41.4 KB |
| **560** | [`js/workreview.js`](../js/workreview.js) | Review page: instructions against the work, before/after pictures (side by side, slider, differences), comments, decision | #343 #215 #557 #701 · #1074 | 32.4 KB |
| **562** | [`js/mygallery.js`](../js/mygallery.js) | My Gallery: upload, versions, image editor, choosing pictures for a work | #1076 #723 | 15.8 KB |
| **563** | [`js/collabapply.js`](../js/collabapply.js) | Collaborate with CRDC: student and artist application forms, live eligibility, own applications | #212 #514 · #1077 | 19 KB |
| **564** | [`js/interviews.js`](../js/interviews.js) | My interviews: list, one interview with the application, private assessment | #217 #346 · #1078 | 10.5 KB |
| **565** | [`js/interviewroom.js`](../js/interviewroom.js) | Interview room: camera test, waiting room, video, portfolio presentation, chat, notes, recording | #564 #1079 | 46 KB |
| **566** | [`js/collabportal.js`](../js/collabportal.js) | Collaborators' dashboard: studio, posts by status, approvals, notifications, profile, guidelines | #349 #533 · #1081 | 11 KB |

## 6 · JAVASCRIPT — PUBLIC PAGE CODE (600–699) — folder js/pages/

One file per group of public pages.

| # | File | What it is | Edit / notes | Size |
|---|---|---|---|---|
| **601** | [`js/pages/home.js`](../js/pages/home.js) | Home page | #101 | 8.8 KB |
| **602** | [`js/pages/institution.js`](../js/pages/institution.js) | About, Founding Story, Founder, Timeline, Exhibitions, Publications, FAQ, Privacy | #102–109 | 12.7 KB |
| **603** | [`js/pages/archive.js`](../js/pages/archive.js) | Concepts, Research, Journal, Posts, Gallery, Encyclopedia, Library, Interviews | #110–119 | 19.9 KB |
| **604** | [`js/pages/consultancy.js`](../js/pages/consultancy.js) | Consultancy & service pages | #120–121 | 8.6 KB |
| **605** | [`js/pages/shop.js`](../js/pages/shop.js) | Artworks shop, artwork page, cart, checkout | #124–128 | 15.7 KB |
| **606** | [`js/pages/education.js`](../js/pages/education.js) | Education & workshops | #129 | 4.5 KB |
| **607** | [`js/pages/forms.js`](../js/pages/forms.js) | Contact, Collaborations, Fellowship, Commissions, Materials forms | #130–134 | 19.0 KB |
| **608** | [`js/pages/collaborators.js`](../js/pages/collaborators.js) | Our Collaborators list, profile & story page; card used on the homepage | #137, #138, homepage | 8.9 KB |
| **609** | [`js/pages/students.js`](../js/pages/students.js) | Student list, work, student and guardian pages | #139-#142 | 11.7 KB |
| **610** | [`js/pages/topic.js`](../js/pages/topic.js) | Category pages and the Custom Material List | #143 | 6 KB |
| **611** | [`js/studentcard.js`](../js/studentcard.js) | Student post homepage card: renderer, design editor (18+ / admin / template), 3-second slideshow | #409, #533, #731, #601 | 13 KB |
| **612** | [`js/workflow.js`](../js/workflow.js) | Booking workflow record: approval, teacher completion, client confirmation | #1046 | 2.5 KB |
| **613** | [`js/pages/pay.js`](../js/pages/pay.js) | Pay page: view a payment link, pay through Razorpay, server verification | #1049 #511 | 8.0 KB |
| **614** | [`js/pages/studio.js`](../js/pages/studio.js) | Chitrankan Studio page: sections from the supplied studio photographs (assets/images/studio/) and silent clips (assets/media/studio/, play only on screen), editable in Design Studio (design:studio) | #148 #412 | 7 KB |
| **615** | [`js/pages/custompage.js`](../js/pages/custompage.js) | Created page: heading from its record, sections from its design (design:page:<address>) | #149 #1065 | 2 KB |

## 7 · JAVASCRIPT — ADMIN PORTAL CODE (700–799) — folder js/admin/

| # | File | What it is | Edit / notes | Size |
|---|---|---|---|---|
| **701** | [`js/admin/shell.js`](../js/admin/shell.js) | Admin frame: login check, left menu, permissions | All 300s | 20.6 KB |
| **702** | [`js/admin/ui.js`](../js/admin/ui.js) | Admin form/editor toolkit; every upload field offers Upload new file / Choose from Media Library |  | 20.8 KB |
| **703** | [`js/admin/dashboard.js`](../js/admin/dashboard.js) | Dashboard | #302 | 9.7 KB |
| **704** | [`js/admin/content.js`](../js/admin/content.js) | Content + Research editor | #303, #304 | 25.1 KB |
| **705** | [`js/admin/bookings.js`](../js/admin/bookings.js) | Bookings | #305 | 7.6 KB |
| **706** | [`js/admin/calendar.js`](../js/admin/calendar.js) | Booking Availability: advance window and release, month view, studio/service/consultant hours, holidays, blocked dates and slots, leave, booking rules | #306 | 10.2 KB |
| **707** | [`js/admin/requests.js`](../js/admin/requests.js) | Requests & quotations | #307 | 27.7 KB |
| **708** | [`js/admin/artworks.js`](../js/admin/artworks.js) | Artworks | #308 | 3.8 KB |
| **709** | [`js/admin/orders.js`](../js/admin/orders.js) | Orders | #309 | 4.7 KB |
| **710** | [`js/admin/pricing.js`](../js/admin/pricing.js) | Consultancy & Teaching Services: categories, services (appointment/class/course, seats, ages, consultant, window, payment choice, policies), classes & sessions | #310 | 5.5 KB |
| **711** | [`js/admin/courses.js`](../js/admin/courses.js) | Courses | #311 | 3.9 KB |
| **712** | [`js/admin/customers.js`](../js/admin/customers.js) | Customers & staff | #312 | 5.4 KB |
| **713** | [`js/admin/settings.js`](../js/admin/settings.js) | Settings | #313 | 19.9 KB |
| **714** | [`js/admin/crud.js`](../js/admin/crud.js) | Generic list + edit panel (helper) |  | 3.2 KB |
| **715** | [`js/admin/account.js`](../js/admin/account.js) | My account | #314 | 4.0 KB |
| **716** | [`js/admin/roles.js`](../js/admin/roles.js) | Roles & permissions: team, add person, per-category toggles (administrator only) | Used by #713 | 14.6 KB |
| **717** | [`js/admin/review.js`](../js/admin/review.js) | Drafts, submit for approval, change view (diff) and version history, shared by editors | Used by the admin editors | 21.7 KB |
| **718** | [`js/admin/approvals.js`](../js/admin/approvals.js) | Pending approvals: list, before and after, changes made without approval, bulk approve, recover deleted content | Used by #315 | 14.1 KB |
| **719** | [`js/admin/activity.js`](../js/admin/activity.js) | Activity log filters, table, per-person history, CSV download | Used by #316 | 16.8 KB |
| **720** | [`js/admin/journal.js`](../js/admin/journal.js) | Daily Journal list and block editor (text, images, galleries, videos, quotes, links) | #318 | 32.7 KB |
| **721** | [`js/admin/media.js`](../js/admin/media.js) | Media Library: search, filters, versions, usage, replace, archive, delete warnings | #317 | 18.6 KB |
| **722** | [`js/editor/imagepipe.js`](../js/editor/imagepipe.js) | Creative Editor: renders an image from its untouched original and an edit recipe (picture layer, image/clip layers, merged groups, per-layer colour, invert, blur brush strokes and masks, canvas, cut/mask/replace; still renders old clone/carve/retouch recipes) | Used by #724 | 53 KB |
| **723** | [`js/editor/editor.js`](../js/editor/editor.js) | Creative Editor window: Edit Image / Edit Video / Edit Writing tabs, right-side Layers panel slot, Apply & save, queue, autosave | Opened by #727 | 8.3 KB |
| **724** | [`js/editor/image.js`](../js/editor/image.js) | Image editor: crop, rotate, adjust, filters, background, text & shapes, Layers panel (rename, reorder, hide, opacity, mask, invert, merge down, duplicate, delete), blur brush, mask brush, resize/stretch handles, touch and pen gestures, drag-to-resize canvas, select & cut, AI Image Assistant, compare | #723 | 115.4 KB |
| **725** | [`js/editor/video.js`](../js/editor/video.js) | Video editor: trim, crop, colour, speed, sound, title, cover, display mode, render | #723 | 22.4 KB |
| **726** | [`js/editor/writing.js`](../js/editor/writing.js) | Writing editor: toolbar, styles, tables, media, full-screen writing workspace | Admin rich text fields | 14.1 KB |
| **727** | [`js/editor/media.js`](../js/editor/media.js) | Staff uploads: Upload new / Choose from Media Library (search, filters, previews, reuse without re-upload), real %, Retry; saves originals and edited versions | Every admin upload, #536 | 22 KB |
| **728** | [`js/admin/custombooking.js`](../js/admin/custombooking.js) | Custom bookings: client, session, price & advance, private link actions, payments | #319 | 30.0 KB |
| **729** | [`js/editor/videoplay.js`](../js/editor/videoplay.js) | Plays videos with their edit recipe and display mode on the website | Journal pages, approvals | 5.3 KB |
| **730** | [`js/admin/collaborators.js`](../js/admin/collaborators.js) | Collaboration Management: profiles, story, photographs, rename & merge categories | #320 | 11.0 KB |
| **731** | [`js/admin/students.js`](../js/admin/students.js) | Student Community: review work, moderate, students, modes, suspend | #321 | 20.5 KB |
| **732** | [`js/admin/bills.js`](../js/admin/bills.js) | GST & Invoice: bills (type first, draft, issue, cancel, copy), HSN/SAC codes, CSV import | #322 | 33.2 KB |
| **733** | [`js/admin/design.js`](../js/admin/design.js) | Design Studio of every page: section and element panels in ten groups, preview in any width with own settings per screen, copy/paste, templates, autosaved drafts, AI assistant, publish, versions | #323 #753 #754 #755 #552 #553 #1066 | 133 KB |
| **734** | [`js/admin/colorpicker.js`](../js/admin/colorpicker.js) | Full colour picker (HSB square, HEX/RGB/HSL, opacity, palettes, recent colours) | #733 | 11.5 KB |
| **735** | [`js/admin/consultants.js`](../js/admin/consultants.js) | Consultants: profile, services they lead, staff account, daily limit, automatic assignment | #324 | 4.6 KB |
| **736** | [`js/admin/structure.js`](../js/admin/structure.js) | Site structure: main headings, subheadings, menu, publish, reorder | #325 | 8 KB |
| **737** | [`js/admin/gallery.js`](../js/admin/gallery.js) | Gallery manager: feature, hide, captions, order of collected pictures | #326 #1043 | 6 KB |
| **738** | [`js/admin/classes.js`](../js/admin/classes.js) | My classes: a teacher's assigned bookings, Class completed | #327 #1046 #612 | 4.9 KB |
| **739** | [`js/admin/emails.js`](../js/admin/emails.js) | Email log: every email sent, failed or skipped | #328 #1050 | 5.0 KB |
| **740** | [`js/admin/paylinks.js`](../js/admin/paylinks.js) | Payment links: create, send, track, approve, refund | #329 #1049 | 13.6 KB |
| **741** | [`js/admin/people.js`](../js/admin/people.js) | Staff directory: real counts, sections per person, change history | #330 #1051 | 6.6 KB |
| **742** | [`js/admin/collabrequests.js`](../js/admin/collabrequests.js) | Review of student and artist applications: search, documents, eligibility, interview, final approval | #331 #1077 | 23.4 KB |
| **743** | [`js/admin/billdesigner.js`](../js/admin/billdesigner.js) | GST & Invoice: bill designer (move/resize/style elements, required fields, save, default, print preview) | #1055, #537 | 15 KB |
| **744** | [`js/admin/billdocs.js`](../js/admin/billdocs.js) | GST & Invoice: documents kept with a bill (upload, OCR review, masked numbers) and document types | #1054, #538 | 15 KB |
| **745** | [`js/admin/partyfill.js`](../js/admin/partyfill.js) | Fill business or customer details from a GST certificate / PAN as PDF or photo (read in the browser, checked by a person) | #538; used by #322 settings and bills | 6 KB |
| **746** | [`js/admin/reviews.js`](../js/admin/reviews.js) | Reviews & ratings: approve, hide, remove, reply; review settings and the Highly rated rule | #332 #1056 | 8 KB |
| **747** | [`js/admin/fonts.js`](../js/admin/fonts.js) | Fonts & typography: font library, checked uploads, usage checks, typography with live preview, presets, publish | #333 #1057 #541 | 37 KB |
| **748** | [`js/admin/canvas.js`](../js/admin/canvas.js) | Free-layout editor: drag and resize (mouse, pen, finger, two-finger pinch), snap, align, layers, text, media, link tree, devices, undo | #733 #542 | 46 KB |
| **749** | [`js/admin/search.js`](../js/admin/search.js) | Admin search results page (admin screens plus permitted records) | #334 #543 #1058 | 0.5 KB |
| **750** | [`js/admin/showcase.js`](../js/admin/showcase.js) | Gallery → Homepage slideshows: pick, order, timing, transition, preview, publish | #326 #545 #1043 | 6 KB |
| **751** | [`js/admin/advance.js`](../js/admin/advance.js) | Advance: pop-up posts (add, edit, order, dates, publish, preview) and their timing | #336 #546 #1060 | 6 KB |
| **752** | [`js/admin/accounts.js`](../js/admin/accounts.js) | Accounts & GST returns: overview, expenses and purchase bills (documents, ITC review, CSV import), GSTR-2B upload and matching, sales register, GST summary and GSTR-1 file, income-tax records, exports, log | #337 #1062 | 47 KB |
| **753** | [`js/admin/designfields.js`](../js/admin/designfields.js) | Design Studio form fields and the ten folding groups of its panels | #733 #754 | 6 KB |
| **754** | [`js/admin/blocks.js`](../js/admin/blocks.js) | Design Studio panel: background layers, borders, arrangement, added content (add, edit, copy, order, remove) | #733 #753 #552 | 26 KB |
| **755** | [`js/admin/blockkit.js`](../js/admin/blockkit.js) | Design Studio: copy, cut, paste and templates of blocks and sections, copying a look, a copy of the page's own blocks | #733 #754 #1066 | 16 KB |
| **756** | [`js/admin/designlibrary.js`](../js/admin/designlibrary.js) | Design Studio: Saved designs, one library of page drafts, templates and published versions with real previews; use a design on a chosen page | #733 #535 #554 #1067 | 24 KB |
| **757** | [`js/admin/staffpassword.js`](../js/admin/staffpassword.js) | Staff passwords: show the given one, give a new one, approve or decline changes | #741 #716 #1068 | 7.7 KB |
| **758** | [`js/admin/compare.js`](../js/admin/compare.js) | Before and after: the real page twice, side by side, what changed marked | #718 #556 | 24.7 KB |
| **759** | [`js/admin/messages.js`](../js/admin/messages.js) | Messages in the administration (opens #558 with the staff tools) | #340 #558 | 0.4 KB |
| **760** | [`js/admin/accountdelete.js`](../js/admin/accountdelete.js) | Delete account: what goes, what stays, asks for the word DELETE | #716 #712 #731 #1070 | 2.5 KB |
| **761** | [`js/admin/work.js`](../js/admin/work.js) | Work history & drafts (people, approved drafts, own history) | #342 #559 | 5.4 KB |
| **762** | [`js/admin/pageshot.js`](../js/admin/pageshot.js) | Makes the kept pictures of a page before and after a change | #560 #758 | 12.5 KB |
| **763** | [`js/admin/galleryaccess.js`](../js/admin/galleryaccess.js) | My Gallery access: switches for groups and people | #345 | 4.1 KB |
| **764** | [`js/admin/collabpanels.js`](../js/admin/collabpanels.js) | Collaboration requests: planning interviews, assessments, accounts, settings | #742 · #1078 #1081 | 22 KB |

## 8 · PICTURES, LOGOS, FONTS, VIDEO (800–899) — folder assets/

To replace a picture: upload a new file with the SAME name and folder. Most photos have a big and a small (-sm) version — replace both.

| # | File | What it is | Edit / notes | Size |
|---|---|---|---|---|
| **801** | [`assets/logo/crdc-mark-gold.svg`](../assets/logo/crdc-mark-gold.svg) | Logo |  | 232 B |
| **802** | [`assets/logo/crdc-mark-ivory.svg`](../assets/logo/crdc-mark-ivory.svg) | Logo |  | 232 B |
| **803** | [`assets/logo/crdc-mark-midnight.svg`](../assets/logo/crdc-mark-midnight.svg) | Logo |  | 232 B |
| **804** | [`assets/logo/crdc-seal-gold.svg`](../assets/logo/crdc-seal-gold.svg) | Logo |  | 7.8 KB |
| **805** | [`assets/logo/crdc-seal-ivory.svg`](../assets/logo/crdc-seal-ivory.svg) | Logo |  | 7.8 KB |
| **806** | [`assets/logo/crdc-seal-midnight.svg`](../assets/logo/crdc-seal-midnight.svg) | Logo |  | 7.8 KB |
| **807** | [`assets/logo/crdc-wordmark-gold.svg`](../assets/logo/crdc-wordmark-gold.svg) | Logo |  | 4.1 KB |
| **808** | [`assets/logo/crdc-wordmark-ivory.svg`](../assets/logo/crdc-wordmark-ivory.svg) | Logo |  | 4.1 KB |
| **809** | [`assets/logo/crdc-wordmark-midnight.svg`](../assets/logo/crdc-wordmark-midnight.svg) | Logo |  | 4.1 KB |
| **810** | [`assets/logo/crdc-wordmark-split.svg`](../assets/logo/crdc-wordmark-split.svg) | Logo |  | 3.1 KB |
| **811** | [`assets/logo/favicon.svg`](../assets/logo/favicon.svg) | Logo |  | 253 B |
| **812** | [`assets/fonts/OFL-cormorant-garamond.txt`](../assets/fonts/OFL-cormorant-garamond.txt) | Font |  | 4.4 KB |
| **813** | [`assets/fonts/OFL-hanken-grotesk.txt`](../assets/fonts/OFL-hanken-grotesk.txt) | Font |  | 4.4 KB |
| **814** | [`assets/fonts/cormorant-garamond-latin-400-italic.woff2`](../assets/fonts/cormorant-garamond-latin-400-italic.woff2) | Font |  | 23.1 KB |
| **815** | [`assets/fonts/cormorant-garamond-latin-400-normal.woff2`](../assets/fonts/cormorant-garamond-latin-400-normal.woff2) | Font |  | 22.3 KB |
| **816** | [`assets/fonts/cormorant-garamond-latin-500-italic.woff2`](../assets/fonts/cormorant-garamond-latin-500-italic.woff2) | Font |  | 23.4 KB |
| **817** | [`assets/fonts/cormorant-garamond-latin-500-normal.woff2`](../assets/fonts/cormorant-garamond-latin-500-normal.woff2) | Font |  | 22.8 KB |
| **818** | [`assets/fonts/cormorant-garamond-latin-600-italic.woff2`](../assets/fonts/cormorant-garamond-latin-600-italic.woff2) | Font |  | 23.2 KB |
| **819** | [`assets/fonts/cormorant-garamond-latin-600-normal.woff2`](../assets/fonts/cormorant-garamond-latin-600-normal.woff2) | Font |  | 22.8 KB |
| **820** | [`assets/fonts/crdc-matra.ttf`](../assets/fonts/crdc-matra.ttf) | Font |  | 8.1 KB |
| **821** | [`assets/fonts/crdc-matra.woff2`](../assets/fonts/crdc-matra.woff2) | Font |  | 3.8 KB |
| **822** | [`assets/fonts/hanken-grotesk-latin-300-normal.woff2`](../assets/fonts/hanken-grotesk-latin-300-normal.woff2) | Font |  | 14.2 KB |
| **823** | [`assets/fonts/hanken-grotesk-latin-400-normal.woff2`](../assets/fonts/hanken-grotesk-latin-400-normal.woff2) | Font |  | 13.1 KB |
| **824** | [`assets/fonts/hanken-grotesk-latin-500-normal.woff2`](../assets/fonts/hanken-grotesk-latin-500-normal.woff2) | Font |  | 13.5 KB |
| **825** | [`assets/fonts/hanken-grotesk-latin-600-normal.woff2`](../assets/fonts/hanken-grotesk-latin-600-normal.woff2) | Font |  | 13.5 KB |
| **826** | [`assets/videos/absorption-research-poster.jpg`](../assets/videos/absorption-research-poster.jpg) | Video |  | 87.0 KB |
| **827** | [`assets/videos/absorption-research.mp4`](../assets/videos/absorption-research.mp4) | Video |  | 8.7 MB |
| **828** | [`assets/images/works/elegance-of-decking-i-sm.jpg`](../assets/images/works/elegance-of-decking-i-sm.jpg) | Artwork photo | small version (-sm) for phones/lists | 33.4 KB |
| **829** | [`assets/images/works/elegance-of-decking-i.jpg`](../assets/images/works/elegance-of-decking-i.jpg) | Artwork photo |  | 152.9 KB |
| **830** | [`assets/images/works/elegance-of-decking-ii-sm.jpg`](../assets/images/works/elegance-of-decking-ii-sm.jpg) | Artwork photo | small version (-sm) for phones/lists | 40.0 KB |
| **831** | [`assets/images/works/elegance-of-decking-ii.jpg`](../assets/images/works/elegance-of-decking-ii.jpg) | Artwork photo |  | 152.6 KB |
| **832** | [`assets/images/works/gram-bangla-sm.jpg`](../assets/images/works/gram-bangla-sm.jpg) | Artwork photo | small version (-sm) for phones/lists | 79.9 KB |
| **833** | [`assets/images/works/gram-bangla.jpg`](../assets/images/works/gram-bangla.jpg) | Artwork photo |  | 373.6 KB |
| **834** | [`assets/images/works/green-after-rain-sm.jpg`](../assets/images/works/green-after-rain-sm.jpg) | Artwork photo | small version (-sm) for phones/lists | 53.2 KB |
| **835** | [`assets/images/works/green-after-rain.jpg`](../assets/images/works/green-after-rain.jpg) | Artwork photo |  | 390.2 KB |
| **836** | [`assets/images/works/leaf-map-on-lal-mati-sm.jpg`](../assets/images/works/leaf-map-on-lal-mati-sm.jpg) | Artwork photo | small version (-sm) for phones/lists | 44.2 KB |
| **837** | [`assets/images/works/leaf-map-on-lal-mati.jpg`](../assets/images/works/leaf-map-on-lal-mati.jpg) | Artwork photo |  | 193.5 KB |
| **838** | [`assets/images/works/marble-column-sm.jpg`](../assets/images/works/marble-column-sm.jpg) | Artwork photo | small version (-sm) for phones/lists | 31.8 KB |
| **839** | [`assets/images/works/marble-column.jpg`](../assets/images/works/marble-column.jpg) | Artwork photo |  | 183.8 KB |
| **840** | [`assets/images/works/marble-relief-framed-sm.jpg`](../assets/images/works/marble-relief-framed-sm.jpg) | Artwork photo | small version (-sm) for phones/lists | 69.4 KB |
| **841** | [`assets/images/works/marble-relief-framed.jpg`](../assets/images/works/marble-relief-framed.jpg) | Artwork photo |  | 435.1 KB |
| **842** | [`assets/images/works/marble-relief-unframed-sm.jpg`](../assets/images/works/marble-relief-unframed-sm.jpg) | Artwork photo | small version (-sm) for phones/lists | 83.3 KB |
| **843** | [`assets/images/works/marble-relief-unframed.jpg`](../assets/images/works/marble-relief-unframed.jpg) | Artwork photo |  | 523.1 KB |
| **844** | [`assets/images/works/recreation-sm.jpg`](../assets/images/works/recreation-sm.jpg) | Artwork photo | small version (-sm) for phones/lists | 39.2 KB |
| **845** | [`assets/images/works/recreation.jpg`](../assets/images/works/recreation.jpg) | Artwork photo |  | 137.9 KB |
| **846** | [`assets/images/works/ruin-sm.jpg`](../assets/images/works/ruin-sm.jpg) | Artwork photo | small version (-sm) for phones/lists | 35.4 KB |
| **847** | [`assets/images/works/ruin.jpg`](../assets/images/works/ruin.jpg) | Artwork photo |  | 72.0 KB |
| **848** | [`assets/images/works/strata-of-becoming-sm.jpg`](../assets/images/works/strata-of-becoming-sm.jpg) | Artwork photo | small version (-sm) for phones/lists | 48.0 KB |
| **849** | [`assets/images/works/strata-of-becoming.jpg`](../assets/images/works/strata-of-becoming.jpg) | Artwork photo |  | 203.1 KB |
| **850** | [`assets/images/works/towards-falls-hope-sm.jpg`](../assets/images/works/towards-falls-hope-sm.jpg) | Artwork photo | small version (-sm) for phones/lists | 83.5 KB |
| **851** | [`assets/images/works/towards-falls-hope.jpg`](../assets/images/works/towards-falls-hope.jpg) | Artwork photo |  | 270.6 KB |
| **852** | [`assets/images/works/under-the-fossil-sm.jpg`](../assets/images/works/under-the-fossil-sm.jpg) | Artwork photo | small version (-sm) for phones/lists | 47.5 KB |
| **853** | [`assets/images/works/under-the-fossil.jpg`](../assets/images/works/under-the-fossil.jpg) | Artwork photo |  | 165.2 KB |
| **854** | [`assets/images/works/untitled-2024-sm.jpg`](../assets/images/works/untitled-2024-sm.jpg) | Artwork photo | small version (-sm) for phones/lists | 35.3 KB |
| **855** | [`assets/images/works/untitled-2024.jpg`](../assets/images/works/untitled-2024.jpg) | Artwork photo |  | 117.2 KB |
| **856** | [`assets/images/works/untitled-framed-2024-sm.jpg`](../assets/images/works/untitled-framed-2024-sm.jpg) | Artwork photo | small version (-sm) for phones/lists | 47.9 KB |
| **857** | [`assets/images/works/untitled-framed-2024.jpg`](../assets/images/works/untitled-framed-2024.jpg) | Artwork photo |  | 211.5 KB |
| **858** | [`assets/images/process/marble-closeup-bloom-sm.jpg`](../assets/images/process/marble-closeup-bloom-sm.jpg) | Process close-up photo | small version (-sm) for phones/lists | 63.0 KB |
| **859** | [`assets/images/process/marble-closeup-bloom.jpg`](../assets/images/process/marble-closeup-bloom.jpg) | Process close-up photo |  | 233.5 KB |
| **860** | [`assets/images/process/marble-closeup-layers-sm.jpg`](../assets/images/process/marble-closeup-layers-sm.jpg) | Process close-up photo | small version (-sm) for phones/lists | 50.4 KB |
| **861** | [`assets/images/process/marble-closeup-layers.jpg`](../assets/images/process/marble-closeup-layers.jpg) | Process close-up photo |  | 248.1 KB |
| **862** | [`assets/images/process/marble-closeup-strata-sm.jpg`](../assets/images/process/marble-closeup-strata-sm.jpg) | Process close-up photo | small version (-sm) for phones/lists | 73.6 KB |
| **863** | [`assets/images/process/marble-closeup-strata.jpg`](../assets/images/process/marble-closeup-strata.jpg) | Process close-up photo |  | 336.4 KB |
| **864** | [`assets/images/process/marble-closeup-turquoise-sm.jpg`](../assets/images/process/marble-closeup-turquoise-sm.jpg) | Process close-up photo | small version (-sm) for phones/lists | 76.5 KB |
| **865** | [`assets/images/process/marble-closeup-turquoise.jpg`](../assets/images/process/marble-closeup-turquoise.jpg) | Process close-up photo |  | 408.2 KB |
| **866** | [`assets/images/process/relief-closeup-erosion-sm.jpg`](../assets/images/process/relief-closeup-erosion-sm.jpg) | Process close-up photo | small version (-sm) for phones/lists | 80.5 KB |
| **867** | [`assets/images/process/relief-closeup-erosion.jpg`](../assets/images/process/relief-closeup-erosion.jpg) | Process close-up photo |  | 447.1 KB |
| **868** | [`assets/images/process/relief-closeup-horizontal-sm.jpg`](../assets/images/process/relief-closeup-horizontal-sm.jpg) | Process close-up photo | small version (-sm) for phones/lists | 78.9 KB |
| **869** | [`assets/images/process/relief-closeup-horizontal.jpg`](../assets/images/process/relief-closeup-horizontal.jpg) | Process close-up photo |  | 423.9 KB |
| **870** | [`assets/images/process/relief-closeup-vertical-sm.jpg`](../assets/images/process/relief-closeup-vertical-sm.jpg) | Process close-up photo | small version (-sm) for phones/lists | 78.8 KB |
| **871** | [`assets/images/process/relief-closeup-vertical.jpg`](../assets/images/process/relief-closeup-vertical.jpg) | Process close-up photo |  | 426.2 KB |
| **872** | [`assets/images/research/discs-apparatus-sm.jpg`](../assets/images/research/discs-apparatus-sm.jpg) | Research photo | small version (-sm) for phones/lists | 51.0 KB |
| **873** | [`assets/images/research/discs-apparatus.jpg`](../assets/images/research/discs-apparatus.jpg) | Research photo |  | 142.1 KB |
| **874** | [`assets/images/research/discs-painted-sm.jpg`](../assets/images/research/discs-painted-sm.jpg) | Research photo | small version (-sm) for phones/lists | 22.6 KB |
| **875** | [`assets/images/research/discs-painted.jpg`](../assets/images/research/discs-painted.jpg) | Research photo |  | 51.9 KB |
| **876** | [`assets/images/research/discs-spinning-sm.jpg`](../assets/images/research/discs-spinning-sm.jpg) | Research photo | small version (-sm) for phones/lists | 18.1 KB |
| **877** | [`assets/images/research/discs-spinning.jpg`](../assets/images/research/discs-spinning.jpg) | Research photo |  | 38.4 KB |
| **878** | [`assets/images/research/newton-disc-subtraction-sm.jpg`](../assets/images/research/newton-disc-subtraction-sm.jpg) | Research photo | small version (-sm) for phones/lists | 43.0 KB |
| **879** | [`assets/images/research/newton-disc-subtraction.jpg`](../assets/images/research/newton-disc-subtraction.jpg) | Research photo |  | 134.2 KB |
| **880** | [`assets/images/research/optical-pattern-i-sm.jpg`](../assets/images/research/optical-pattern-i-sm.jpg) | Research photo | small version (-sm) for phones/lists | 54.2 KB |
| **881** | [`assets/images/research/optical-pattern-i.jpg`](../assets/images/research/optical-pattern-i.jpg) | Research photo |  | 137.7 KB |
| **882** | [`assets/images/research/optical-pattern-ii-sm.jpg`](../assets/images/research/optical-pattern-ii-sm.jpg) | Research photo | small version (-sm) for phones/lists | 102.7 KB |
| **883** | [`assets/images/research/optical-pattern-ii.jpg`](../assets/images/research/optical-pattern-ii.jpg) | Research photo |  | 479.8 KB |
| **884** | [`assets/images/ui/marble-medallion-sm.jpg`](../assets/images/ui/marble-medallion-sm.jpg) | Decorative photo | small version (-sm) for phones/lists | 105.3 KB |
| **885** | [`assets/images/ui/marble-medallion.jpg`](../assets/images/ui/marble-medallion.jpg) | Decorative photo |  | 336.4 KB |
| **886** | [`assets/images/ui/relief-drawing-sm.jpg`](../assets/images/ui/relief-drawing-sm.jpg) | Decorative photo | small version (-sm) for phones/lists | 23.0 KB |
| **887** | [`assets/images/ui/relief-drawing.jpg`](../assets/images/ui/relief-drawing.jpg) | Decorative photo |  | 88.3 KB |
| **888** | [`assets/images/ui/thankyou-sketch-sm.jpg`](../assets/images/ui/thankyou-sketch-sm.jpg) | Decorative photo | small version (-sm) for phones/lists | 22.7 KB |
| **889** | [`assets/images/ui/thankyou-sketch.jpg`](../assets/images/ui/thankyou-sketch.jpg) | Decorative photo |  | 79.2 KB |

## 9 · BACKEND — DATABASE & SERVER (900–929) — folder supabase/

Runs on Supabase, not on the website host. Change only if you know SQL/Deno.

| # | File | What it is | Edit / notes | Size |
|---|---|---|---|---|
| **901** | [`supabase/schema.sql`](../supabase/schema.sql) | Database tables, security rules, booking slots | Run in Supabase SQL editor | 82.4 KB |
| **902** | [`supabase/seed.sql`](../supabase/seed.sql) | Starter content for the database (generated) | Made by tools/build_seed.mjs (#934) — do not edit | 135.8 KB |
| **903** | [`supabase/config.toml`](../supabase/config.toml) | Supabase function settings |  | 523 B |
| **904** | [`supabase/functions/payments-create/index.ts`](../supabase/functions/payments-create/index.ts) | Server: create payment |  | 6.1 KB |
| **905** | [`supabase/functions/payments-verify/index.ts`](../supabase/functions/payments-verify/index.ts) | Server: verify payment |  | 2.0 KB |
| **906** | [`supabase/functions/razorpay-webhook/index.ts`](../supabase/functions/razorpay-webhook/index.ts) | Server: Razorpay webhook |  | 2.1 KB |
| **907** | [`supabase/functions/booking-cancel/index.ts`](../supabase/functions/booking-cancel/index.ts) | Server: cancel booking (+refund) |  | 2.1 KB |
| **908** | [`supabase/functions/admin-refund/index.ts`](../supabase/functions/admin-refund/index.ts) | Server: staff refunds |  | 2.0 KB |
| **909** | [`supabase/functions/notify/index.ts`](../supabase/functions/notify/index.ts) | Server: email notifications |  | 6.4 KB |
| **910** | [`supabase/functions/submit-form/index.ts`](../supabase/functions/submit-form/index.ts) | Server: public form submit (with captcha) |  | 3.7 KB |
| **911** | [`supabase/functions/_shared/util.ts`](../supabase/functions/_shared/util.ts) | Server helper: common |  | 3.9 KB |
| **912** | [`supabase/functions/_shared/razorpay.ts`](../supabase/functions/_shared/razorpay.ts) | Server helper: Razorpay |  | 2.3 KB |
| **913** | [`supabase/functions/_shared/email.ts`](../supabase/functions/_shared/email.ts) | Server helper: email (Resend) — email wording |  | 2.7 KB |
| **914** | [`supabase/functions/_shared/confirm.ts`](../supabase/functions/_shared/confirm.ts) | Server helper: confirmation emails |  | 6.3 KB |
| **915** | [`supabase/functions/tests/razorpay_test.ts`](../supabase/functions/tests/razorpay_test.ts) | Test |  | 1.8 KB |
| **916** | [`supabase/tests/run.sh`](../supabase/tests/run.sh) | Database test runner |  | 1.2 KB |
| **917** | [`supabase/tests/00_stub_supabase.sql`](../supabase/tests/00_stub_supabase.sql) | Test setup |  | 1.0 KB |
| **918** | [`supabase/tests/10_tests.sql`](../supabase/tests/10_tests.sql) | Database tests |  | 32.5 KB |
| **919** | [`database/mysql/schema.sql`](../database/mysql/schema.sql) | Hostinger database tables (MySQL / MariaDB) |  | 33.8 KB |
| **920** | [`database/migrate/supabase_to_mysql.py`](../database/migrate/supabase_to_mysql.py) | Copy Supabase data into the Hostinger database |  | 12.4 KB |
| **921** | [`database/tests/run.sh`](../database/tests/run.sh) | MySQL schema and data-copy test runner |  | 3.2 KB |
| **922** | [`database/tests/fixtures.sql`](../database/tests/fixtures.sql) | Test data for the MySQL copy test |  | 3.1 KB |
| **924** | [`database/mysql/seed.sql`](../database/mysql/seed.sql) | Starter content for a fresh MySQL test database (no customer data) | Made from supabase/seed.sql | 88.7 KB |
| **923** | [`database/README.md`](../database/README.md) | Hostinger database guide |  | 2.0 KB |
| **925** | [`database/mysql/passkeys.sql`](../database/mysql/passkeys.sql) | Table for Face ID / passkey sign-in | Applied by api/setup.php | 1.3 KB |
| **926** | [`database/mysql/workflow.sql`](../database/mysql/workflow.sql) | Tables for drafts/approvals (content_revisions) and version history (content_versions) | Applied by api/setup.php | 3.2 KB |
| **927** | [`database/mysql/studio.sql`](../database/mysql/studio.sql) | Tables for the Media Library (media_assets) and video processing (media_jobs) | Applied by api/setup.php | 3.9 KB |
| **928** | [`database/mysql/artworks.sql`](../database/mysql/artworks.sql) | Tables for artwork categories and series (Artwork Management) | Applied by api/setup.php | 2.5 KB |
| **929** | [`database/mysql/collaborators.sql`](../database/mysql/collaborators.sql) | Tables for collaborators and their profession categories | Applied by api/setup.php | 3.5 KB |
| **930** | [`database/mysql/students.sql`](../database/mysql/students.sql) | Tables for student profiles, codes, posts and post history | Applied by api/setup.php | 6.5 KB |
| **935** | [`database/mysql/billing.sql`](../database/mysql/billing.sql) | Tables for HSN/SAC codes, code imports and manual bills | Applied by api/setup.php | 5.0 KB |
| **936** | [`database/mysql/tax_codes_seed.sql`](../database/mysql/tax_codes_seed.sql) | Starter HSN/SAC codes (from js/hsn.js), loaded once when the table is empty | Applied by api/setup.php | 11.0 KB |
| **937** | [`database/mysql/ai.sql`](../database/mysql/ai.sql) | AI Image Assistant usage log (ai_jobs: who asked what, result, monthly count) | Applied by api/setup.php | 1.6 KB |
| **938** | [`database/mysql/consult.sql`](../database/mysql/consult.sql) | Consultants, their services, group classes/courses (class_series) and their sessions | Applied by api/setup.php | 5.2 KB |
| **939** | [`database/mysql/teaching_seed.php`](../database/mysql/teaching_seed.php) | Starter teaching categories and services (children, students, hobby), added hidden once | Used by api/setup.php | 3.3 KB |
| **940** | [`database/mysql/structure.sql`](../database/mysql/structure.sql) | Site structure table (site_categories) | api/setup.php | 2.6 KB |
| **941** | [`database/mysql/structure_seed.php`](../database/mysql/structure_seed.php) | Starting site structure: four folders and other headings | api/setup.php | 3 KB |
| **942** | [`database/mysql/gallery.sql`](../database/mysql/gallery.sql) | Gallery choices table (gallery_items): captions, hidden, featured, order | api/setup.php | 1 KB |
| **943** | [`database/mysql/cities.sql`](../database/mysql/cities.sql) | Cities for in-person sessions and the services offered in each | #1045 | 2.0 KB |
| **944** | [`database/mysql/paylinks.sql`](../database/mysql/paylinks.sql) | Payment links and the email log | #1049 #1050 | 4.6 KB |
| **968** | [`database/mysql/accounts.sql`](../database/mysql/accounts.sql) | Collaboration requests table | #1051 | 1.6 KB |
| **969** | [`database/mysql/taxdocs.sql`](../database/mysql/taxdocs.sql) | GST treatments, document types, bill documents, bill designs, saved bill customers | #1053–#1055 | 6 KB |
| **970** | [`database/mysql/reviews.sql`](../database/mysql/reviews.sql) | Client reviews (one per completed booking or ended course place) | #1056 | 2 KB |
| **971** | [`database/mysql/fonts.sql`](../database/mysql/fonts.sql) | Uploaded fonts and their files (one real weight and style each) | #1057 | 3 KB |
| **972** | [`database/mysql/advance.sql`](../database/mysql/advance.sql) | Advance homepage pop-up posts (title, text, picture, link, priority, dates) | #1060 | 1.5 KB |
| **973** | [`database/mysql/finance.sql`](../database/mysql/finance.sql) | Accounts & GST returns: expenses, GSTR-2B lines, income-tax records, return status | #1062 | 7 KB |
| **974** | [`database/mysql/pages.sql`](../database/mysql/pages.sql) | Pages created in the Design Studio: site_pages (draft, published, deleted) | #1065 | 1 KB |
| **975** | [`database/mysql/designtools.sql`](../database/mysql/designtools.sql) | Design Studio: each person's working drafts (autosave), saved block templates, and Saved Designs (whole pages) | #1066 #1067 | 4 KB |
| **976** | [`database/mysql/staffpasswords.sql`](../database/mysql/staffpasswords.sql) | Staff passwords the administrator gave (encrypted) and changes waiting for approval | #1068 | 1.4 KB |
| **977** | [`database/mysql/teamchat.sql`](../database/mysql/teamchat.sql) | Messages: conversations, who is in a group, messages, suspended people | #1069 | 4.6 KB |
| **978** | [`database/mysql/jobs.sql`](../database/mysql/jobs.sql) | Job orders, the people who do them, their notes | #1071 | 4.8 KB |
| **979** | [`database/mysql/worktrace.sql`](../database/mysql/worktrace.sql) | Reference IDs of people, submitted versions, approved drafts and their versions, lines of a job order | #1073 | 7.2 KB |
| **980** | [`database/mysql/jobreview.sql`](../database/mysql/jobreview.sql) | Comparison lines, review comments, pictures, withdrawal requests, status log, history taken out of view | #1074 #1075 | 6.5 KB |
| **981** | [`database/mysql/mygallery.sql`](../database/mysql/mygallery.sql) | My Gallery: private pictures and who may use it | #1076 | 2.1 KB |
| **982** | [`database/mysql/applications.sql`](../database/mysql/applications.sql) | Documents and history of collaboration applications | #1077 | 3 KB |
| **983** | [`database/mysql/interviews.sql`](../database/mysql/interviews.sql) | Interviews, interviewers, assessments, the room and its messages | #1078 #1079 | 7 KB |
| **984** | [`database/mysql/collabaccounts.sql`](../database/mysql/collabaccounts.sql) | Accounts of student and artist collaborators with their User IDs | #1081 | 2.2 KB |

## 10 · TOOLS, GUIDES, SITE FILES (930–999)

| # | File | What it is | Edit / notes | Size |
|---|---|---|---|---|
| **931** | [`tools/build_font.py`](../tools/build_font.py) | Builds the CRDC Matra font |  | 12.8 KB |
| **932** | [`tools/build_pages.py`](../tools/build_pages.py) | PAGE TITLES, descriptions, hero text of all pages → regenerates HTML | Run: python3 tools/build_pages.py | 15.6 KB |
| **933** | [`tools/build_logo.py`](../tools/build_logo.py) | Builds logo SVGs |  | 2.7 KB |
| **934** | [`tools/build_seed.mjs`](../tools/build_seed.mjs) | Makes supabase/seed.sql from js/content.js |  | 1.4 KB |
| **1201** | [`tools/build_pins.py`](../tools/build_pins.py) | Builds the India Post PIN code directory files (#1202) from the indiapins package | Run: python3 tools/build_pins.py pins.json.bz2 | 6 KB |
| **1202** | [`assets/data/pin/`](../assets/data/pin/) | India Post PIN code directory (data.gov.in, GODL-India, Feb 2026): 405 PIN files, 479 map squares, about.json | Built by #1201, used by #548 | 12 MB |
| **941** | [`docs/SETUP.md`](SETUP.md) | Guide: Supabase setup |  | 8.6 KB |
| **942** | [`docs/ADMIN.md`](ADMIN.md) | Guide: using the Admin portal |  | 5.8 KB |
| **943** | [`docs/PAYMENTS.md`](PAYMENTS.md) | Guide: Razorpay payments |  | 4.5 KB |
| **944** | [`docs/DEPLOY.md`](DEPLOY.md) | Guide: going live (GitHub Pages / Hostinger) |  | 3.4 KB |
| **945** | [`docs/CONFIGURATION-STATUS.md`](CONFIGURATION-STATUS.md) | What is still to configure |  | 4.4 KB |
| **946** | [`docs/preview/home-opening.png`](preview/home-opening.png) | Screenshot (for docs only) |  | 5.7 MB |
| **947** | [`docs/preview/home-full.jpg`](preview/home-full.jpg) | Screenshot (for docs only) |  | 784.2 KB |
| **961** | [`.htaccess`](../.htaccess) | Apache server settings (not used by GitHub Pages) (404 page, cache, security) |  | 4.9 KB |
| **962** | [`robots/robots.txt`](../robots/robots.txt) | Search-engine rules (generated by #932) |  | 140 B |
| **963** | [`sitemap/sitemap.xml`](../sitemap/sitemap.xml) | Sitemap for Google (generated by #932) |  | 14.5 KB |
| **964** | [`sitemap/sitemap.txt`](../sitemap/sitemap.txt) | Sitemap, plain list |  | 4.6 KB |
| **965** | [`.github/workflows/static.yml`](../.github/workflows/static.yml) | GitHub Pages auto-publish |  | 1.2 KB |
| **966** | [`docs/README.md`](README.md) | Project overview |  | 5.3 KB |
| **967** | [`docs/FILE-MAP.md`](FILE-MAP.md) | THIS MAP |  | — |

## 11 · HOSTINGER BACKEND — PHP API (1000–1099) — folder api/

Runs on Hostinger beside the pages and replaces Supabase. Secrets are never in these files: they are read from a config file outside public_html.

| # | File | What it is | Edit / notes | Size |
|---|---|---|---|---|
| **1000** | [`api/index.php`](../api/index.php) | API front door: every /api/... request starts here | Answers the same requests as Supabase | 6.7 KB |
| **1001** | [`api/config.sample.php`](../api/config.sample.php) | API settings template (no real secrets) | Copy OUTSIDE public_html as crdc-config.php | 4.7 KB |
| **1002** | [`api/lib/Http.php`](../api/lib/Http.php) | API helper: requests, answers, errors, CORS |  | 4.8 KB |
| **1003** | [`api/lib/Db.php`](../api/lib/Db.php) | API helper: MySQL connection, types, times (UTC), codes |  | 12.3 KB |
| **1004** | [`api/lib/Jwt.php`](../api/lib/Jwt.php) | API helper: signed sign-in tokens |  | 1.5 KB |
| **1005** | [`api/lib/Auth.php`](../api/lib/Auth.php) | API: sign in, sign up, sessions, password reset |  | 33.2 KB |
| **1006** | [`api/lib/Policy.php`](../api/lib/Policy.php) | API: who may see/change each table (the old RLS rules) | Change with care: this is the security | 9.6 KB |
| **1007** | [`api/lib/Hooks.php`](../api/lib/Hooks.php) | API: automatic steps on save (codes, notifications, quote maths) |  | 12.0 KB |
| **1008** | [`api/lib/Rest.php`](../api/lib/Rest.php) | API: table reads and writes (filters, sorting, paging) |  | 23.1 KB |
| **1009** | [`api/lib/Rpc.php`](../api/lib/Rpc.php) | API: database functions (slots, cancel, reschedule, stats) |  | 6.9 KB |
| **1010** | [`api/lib/Booking.php`](../api/lib/Booking.php) | API: availability (window, release, schedules, exceptions, consultants), booking calendar, slots, class seats, payment holds (no double booking) |  | 19.5 KB |
| **1011** | [`api/lib/Payments.php`](../api/lib/Payments.php) | API: payment confirmation, invoices, automatic refunds |  | 14.4 KB |
| **1012** | [`api/lib/Quotes.php`](../api/lib/Quotes.php) | API: quotation and GST calculation |  | 6.5 KB |
| **1013** | [`api/lib/Razorpay.php`](../api/lib/Razorpay.php) | API helper: Razorpay |  | 2.8 KB |
| **1014** | [`api/lib/Mail.php`](../api/lib/Mail.php) | API helper: emails (Resend or Hostinger mailbox), bot check |  | 7.8 KB |
| **1015** | [`api/lib/Storage.php`](../api/lib/Storage.php) | API: file uploads and downloads | Files live outside public_html | 23.2 KB |
| **1016** | [`api/lib/Functions.php`](../api/lib/Functions.php) | API: the 7 server functions (payments, refunds, cancel, emails, forms) |  | 31.4 KB |
| **1017** | [`api/cron.php`](../api/cron.php) | API housekeeping (releases expired holds) | Hostinger cron job, every 5 minutes | 2.4 KB |
| **1018** | [`api/.htaccess`](../api/.htaccess) | API web server rules |  | 614 B |
| **1019** | [`api/tests/run.sh`](../api/tests/run.sh) | API test runner (MariaDB + MySQL) | Run: bash api/tests/run.sh | 5 KB |
| **1020** | [`api/tests/server.php`](../api/tests/server.php) | API test server with fake Razorpay |  | 9.6 KB |
| **1021** | [`api/tests/e2e.mjs`](../api/tests/e2e.mjs) | API end-to-end test using the site's own Supabase library |  | 404.2 KB |
| **1022** | [`api/setup.php`](../api/setup.php) | API one-time setup on Hostinger (settings file, tables, self-check) | Command line / cron only | 79.2 KB |
| **1023** | [`api/private/.htaccess`](../api/private/.htaccess) | Blocks the uploaded settings file until setup moves it |  | 131 B |
| **1024** | [`api/check.php`](../api/check.php) | API health check on the server (never prints secrets) | Command line / cron only | 2.5 KB |
| **1025** | [`api/make-admin.php`](../api/make-admin.php) | Give an account a staff role | Command line / cron only | 1.3 KB |
| **1027** | [`api/lib/Access.php`](../api/lib/Access.php) | API: permission list and per-action checks; hides bank and payment details from staff |  | 46.9 KB |
| **1028** | [`api/lib/Staff.php`](../api/lib/Staff.php) | API: add/edit/deactivate staff, my-access, change own password | Administrator only (except own account) | 20.7 KB |
| **1029** | [`api/lib/Activity.php`](../api/lib/Activity.php) | API: activity log (logins, visits, changes, denied attempts); staff cannot change it |  | 12.5 KB |
| **1030** | [`api/lib/Review.php`](../api/lib/Review.php) | API: drafts, approval workflow, publishing, version history and restore | Only administrators publish | 60.6 KB |
| **1031** | [`api/lib/CustomBooking.php`](../api/lib/CustomBooking.php) | API: custom bookings and private client links (view, change request, pay, verify) | functions/v1/custom-booking, booking-link | 47.7 KB |
| **1032** | [`api/lib/Media.php`](../api/lib/Media.php) | API: Media Library, usage checks, replace, server video processing (ffmpeg via cron) | functions/v1/media | 29.6 KB |
| **1033** | [`api/lib/Artworks.php`](../api/lib/Artworks.php) | API: Artwork Management rules (categories & series, status flags, hidden prices, photographs) | Used by Hooks, Access, Review | 11.6 KB |
| **1034** | [`api/backup.php`](../api/backup.php) | Database backup before an upgrade (plain PHP dump outside public_html) | Command line / cron only | 2.5 KB |
| **1035** | [`api/lib/Collaborators.php`](../api/lib/Collaborators.php) | API: collaborators, automatic profession categories, rename & merge | functions/v1/professions | 11.7 KB |
| **1036** | [`api/lib/Students.php`](../api/lib/Students.php) | API: student enrolment, guardian consent, posts, moderation | functions/v1/students | 66.5 KB |
| **1037** | [`api/lib/Bills.php`](../api/lib/Bills.php) | API: GST & Invoice (bills, totals, numbering, cancel, HSN/SAC codes, imports) | functions/v1/bills | 31.6 KB |
| **1038** | [`api/lib/Ai.php`](../api/lib/Ai.php) | API: AI Image Assistant (image edit through the server-side key, preview file, discard, monthly limit, history) | functions/v1/ai | 15.4 KB |
| **1039** | [`api/lib/Design.php`](../api/lib/Design.php) | API: Homepage Design Studio (safe design format, staff locks, AI design assistant via Claude) | functions/v1/design | 32.5 KB |
| **1040** | [`api/lib/Consult.php`](../api/lib/Consult.php) | API: consultant assignment (checks, emails, log), class and course scheduling | functions/v1/consult | 26.1 KB |
| **1041** | [`api/lib/Structure.php`](../api/lib/Structure.php) | API: site structure (functions/v1/structure) | #940 #941 | 14 KB |
| **1042** | [`api/lib/Stats.php`](../api/lib/Stats.php) | API: homepage statistics counted from the database (functions/v1/stats) + administrator adjustments | site_settings stats | 5.7 KB |
| **1043** | [`api/lib/Gallery.php`](../api/lib/Gallery.php) | API: gallery collected from published content (functions/v1/gallery) | #942 | 20 KB |
| **1044** | [`api/lib/Commission.php`](../api/lib/Commission.php) | API: commission portal: private project record, history, portfolio draft (functions/v1/commission) | requests.project | 10 KB |
| **1045** | [`api/lib/Cities.php`](../api/lib/Cities.php) | API: cities for in-person sessions (functions/v1/cities) | #943 | 8.2 KB |
| **1046** | [`api/lib/Completion.php`](../api/lib/Completion.php) | API: approval and class-completion workflow, 30-day auto-complete (functions/v1/completion) | #612 #738 | 15 KB |
| **1047** | [`api/lib/Pdf.php`](../api/lib/Pdf.php) | API: small PDF writer (A4, Helvetica) for invoices | #1048 | 6.9 KB |
| **1048** | [`api/lib/Invoice.php`](../api/lib/Invoice.php) | API: invoice PDF download and email attachment (functions/v1/invoice) | #1047 #1011 | 14 KB |
| **1049** | [`api/lib/PayLinks.php`](../api/lib/PayLinks.php) | API: payment links (functions/v1/paylinks staff, pay-link public) | #944 #1013 | 31.7 KB |
| **1050** | [`api/lib/Notify.php`](../api/lib/Notify.php) | API: in-app plus email notices, email log (functions/v1/email-log) | #1014 #944 | 10.1 KB |
| **1051** | [`api/lib/Accounts.php`](../api/lib/Accounts.php) | API: registration details, verified email and linking invited bookings | #968 #1014 | 6.7 KB |
| **1052** | [`api/lib/Bookings.php`](../api/lib/Bookings.php) | API: Book a Teacher choices, staff bookings for customers (cash or free), confirming cash received, booking emails (functions/v1/bookings) | #1010 #1011 | 11 KB |
| **1053** | [`api/lib/Tax.php`](../api/lib/Tax.php) | API: GST treatments, approved HSN/SAC codes, per-line or per-group GST, frozen tax details, unverified code suggestions | #969 | 24 KB |
| **1054** | [`api/lib/BillDocs.php`](../api/lib/BillDocs.php) | API: documents kept with bills (functions/v1/billdocs): encrypted files and numbers, masking, retention | #969 | 19 KB |
| **1055** | [`api/lib/BillTemplates.php`](../api/lib/BillTemplates.php) | API: bill designs (functions/v1/billtemplates): required invoice fields, default design | #969 | 11 KB |
| **1056** | [`api/lib/Reviews.php`](../api/lib/Reviews.php) | API: client reviews, moderation, ratings from approved reviews, highlight rule (functions/v1/reviews) | #970 #540 #746 | 16 KB |
| **1057** | [`api/lib/Fonts.php`](../api/lib/Fonts.php) | API: font uploads (checked from the file itself), usage checks, the public font list, the typography format (functions/v1/fonts) | #971 #541 #747 | 29 KB |
| **1058** | [`api/lib/Search.php`](../api/lib/Search.php) | API: global search, each group gated by permission, Policy rules reused, safe fields only (functions/v1/search) | #543 | 26 KB |
| **1059** | [`api/lib/Sessions.php`](../api/lib/Sessions.php) | API: inactivity sign-out on the server, sign-in slideshow and Arrange layout cleaning (login_slides, login_layout) | #544 #411 | 9.2 KB |
| **1060** | [`api/lib/Advance.php`](../api/lib/Advance.php) | API: Advance pop-up posts cleaned (text, safe pictures and links) and timing settings (site_settings advance) | #546 #751 | 4.5 KB |
| **1061** | [`api/lib/Address.php`](../api/lib/Address.php) | API: postal addresses cleaned (known fields, Indian PIN code check, map location only with consent) | #548 | 2.8 KB |
| **1062** | [`api/lib/Finance.php`](../api/lib/Finance.php) | API: Accounts & GST returns (functions/v1/finance): expenses, ITC review, GSTR-2B matching, sales register from issued documents, GST summary (estimate), GSTR-1 file, accountant exports, log | #973 #752 #1054 | 76 KB |
| **1063** | [`api/lib/Security.php`](../api/lib/Security.php) | API: security event log (failed sign-ins masked, lock-outs with admin alert, password/passkey changes, blocked page content reports via functions/v1/csp-report) | #1029 #1005 | 7 KB |
| **1064** | [`api/restore-check.php`](../api/restore-check.php) | Backup restore test (command line only): loads the newest backup into a scratch database, compares every table with live (rows + checksum), then empties the scratch database | #1034 | 6 KB |
| **1065** | [`api/lib/Pages.php`](../api/lib/Pages.php) | API: pages created in the Design Studio (functions/v1/pages: create, rename, publish, duplicate, delete, restore) | #974 #551 | 9 KB |
| **1066** | [`api/lib/Studio.php`](../api/lib/Studio.php) | API: Design Studio working drafts and block templates (functions/v1/studio) | #975 #733 #755 #1067 | 11 KB |
| **1067** | [`api/lib/DesignLibrary.php`](../api/lib/DesignLibrary.php) | API: Saved Designs (page drafts, page templates, published versions): list, open, save, copy, rename, delete, restore, use on a page | #975 #756 #1066 | 28 KB |
| **1068** | [`api/lib/StaffPasswords.php`](../api/lib/StaffPasswords.php) | API: staff passwords given by the administrator, changes that need approval, reset links per window (functions/v1/team-reset) | #976 #757 #1028 #512 | 13.1 KB |
| **1069** | [`api/lib/TeamChat.php`](../api/lib/TeamChat.php) | API: messages between the administrator, staff, artist collaborators and students (functions/v1/team-chat) | #977 #558 | 38.6 KB |
| **1070** | [`api/lib/AccountDelete.php`](../api/lib/AccountDelete.php) | API: the administrator deletes an account; records stay (functions/v1/account-delete) | #760 | 9.2 KB |
| **1071** | [`api/lib/Jobs.php`](../api/lib/Jobs.php) | API: job orders (functions/v1/jobs) and their reminders | #978 #557 #1017 | 52.2 KB |
| **1072** | [`api/maillog.php`](../api/maillog.php) | Newest lines of the email log: why an email did not arrive (addresses shortened) | Command line / cron only | 2.4 KB |
| **1073** | [`api/lib/Trace.php`](../api/lib/Trace.php) | API: tracing work (functions/v1/trace): references, versions, approved drafts, histories, asked against done | #979 #559 | 53.5 KB |
| **1074** | [`api/lib/WorkReview.php`](../api/lib/WorkReview.php) | API: review pages (who may open and decide, comparison, comments, pictures) | #980 #560 | 22.9 KB |
| **1075** | [`api/lib/JobRecord.php`](../api/lib/JobRecord.php) | API: record of a job order (work, drafts, submissions, approvals, statuses), withdrawal, delete and restore, delete history | #980 #557 | 28.2 KB |
| **1076** | [`api/lib/MyGallery.php`](../api/lib/MyGallery.php) | API: My Gallery (own pictures, versions, copies for work, switches of the administrator) | #981 #562 | 15.9 KB |
| **1077** | [`api/lib/Applications.php`](../api/lib/Applications.php) | API: applications for Student and Artist Collaboration: eligibility, documents, stages, history (functions/v1/collab-requests) | #982 #563 #742 | 54 KB |
| **1078** | [`api/lib/Interviews.php`](../api/lib/Interviews.php) | API: planning interviews, who sees what, assessments, reminders (functions/v1/collab-interviews) | #983 #564 #764 | 31.5 KB |
| **1079** | [`api/lib/InterviewRoom.php`](../api/lib/InterviewRoom.php) | API: the interview room: waiting room, presentation, chat, recording with consent | #983 #565 #1080 | 24.1 KB |
| **1080** | [`api/lib/Daily.php`](../api/lib/Daily.php) | API: Daily video rooms, entry passes and recordings (key only on the server) | #1079 | 4.1 KB |
| **1081** | [`api/lib/Collab.php`](../api/lib/Collab.php) | API: collaborator accounts, User IDs, welcome email, password link, suspension (functions/v1/collab-accounts) | #984 #566 #764 | 23.4 KB |

## Uploading changes to GitHub

1. Open github.com/souviksaha028-blip/crdc.co.in → go to the folder → click the file → pencil icon ✏️ → edit → **Commit changes**.
2. To replace a picture: open its folder (e.g. `assets/images/works/`) → **Add file → Upload files** → drop the new file with the same name → **Commit**.
3. GitHub Pages publishes automatically (#965) within a few minutes.
