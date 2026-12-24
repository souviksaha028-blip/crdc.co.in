# Administration guide

The dashboard is at **`/admin/login.html`**. It has its own sign-in page, separate from customer accounts, and is hidden from search engines. Only accounts with a staff role can open it.

## First administrator

1. Register normally at `/customer/register.html` with the address you will use to run the site, and confirm the email.
2. In Supabase open **SQL Editor** and run (with your address):

   ```sql
   update public.profiles set role = 'admin' where email = 'you@example.com';
   ```

3. Sign in at `/admin/login.html`.

From then on, give other people roles from **Admin → Customers** (open a person and change *Role*). Only administrators can change roles, and nobody can raise their own role from the browser: the database rejects it.

## Roles

| Role | Can use |
| --- | --- |
| **admin** | Everything, including Settings and roles |
| **manager** | Bookings, calendar, requests and quotations, artworks and orders, pricing, courses, customers, analytics |
| **editor** | Content (journal, research, gallery, archive…) and analytics |
| **staff** | Bookings, calendar, requests |
| **customer** | Their own account only, no dashboard |

Administrators can change what each role may do in **Settings → Roles & permissions**. The database enforces the same permissions, so hiding a menu item is never the only protection.

## Sections

**Dashboard.** Visitors, page views, bookings, orders, revenue, enquiries and new customers for the chosen period; popular pages, services and artworks; upcoming sessions, new requests and orders waiting to ship.

**Content** and **Research.** Every archive collection: journal, research projects, concepts, gallery, publications, exhibitions, timeline, material encyclopedia, research library, FAQs and interviews.
- *Status*: **Draft** (only visible here), **Scheduled** (goes public automatically at the chosen date and time), **Published**, **Archived**.
- The text editor supports headings, lists, quotes, links, uploaded images with captions and embedded YouTube, Vimeo or uploaded video. Pasted HTML is cleaned before it is shown.
- Research findings each carry a type: **Hypothesis**, **Experimental observation** or **Verified conclusion**. The public page groups and labels them so the three are never confused. A project with no verified conclusion says so.

**Pending approvals, drafts and history.** Work arrives with a Submission ID, the person, group, job order and the place it was made in. First press **Approve**; nothing on the website changes. Then choose **Save as draft** (kept in the drafts of the place it was made in, with a Draft Reference ID such as CRDC-DRF-0001) or **Publish on the website**. “Approve & publish now” does both at once. Page designs are found again in Design Studio, Saved designs; other work under “Approved drafts” on top of its own part of the administration. When work for a job order is published or saved as a draft, that person’s part of the job is done, and they see “Job done”. **Reopen the job** (on the draft, and in the job order) asks what still has to be done and gives the work back to them from the newest version of the draft; approving it again adds a version to the same draft. **Work history & drafts** lists every person with everything they did, and all approved drafts. In a **job order**, “Asked for and done” compares each line of the order with what was done, what was not done and what was changed without being asked for.

**Review page.** “Preview” only shows the work. “Save & submit for review” saves it, asks what was done for each instruction, and makes a review page with its own ID (CRDC-REV-00001) and link; you, the person who gave the job order and the person who did the work can open it, signed in. It shows the instructions against the work (completed, partly, not completed, additional, different), pictures of before and after (side by side, slider, differences), comments, and the decision: Approve, Request changes, Reject, Save as draft, Publish. What people report stays “not checked yet” until you confirm it. For work outside the website, people add photos of before and after themselves.

**Inside a job order** there are parts for work history, draft history, submission history, approval history, and statuses with withdrawals and deletion. “Request withdrawal” sends a reason to the giver and to you; one of you answers. “Delete this job order” (administrator) takes it away from everybody; find it under **Deleted job orders** and restore it there. “Delete draft” deletes one draft; “Delete history…” only takes chosen lines out of the list. Both can be undone.

**Who may approve:** in Job orders, “Who can give and check”, tick “Approve, send back or reject the work for the job orders they gave” for a person. Without it the approval is yours alone. Publishing is always yours.

**Bookings.** Filter upcoming, awaiting approval, refunds due, completed and cancelled sessions. Open a booking to approve it, add the video-meeting link, write notes, email the client, reschedule, or refund through Razorpay.

**Calendar.** The month view shows bookings and blocked days. Set:
- *Weekly working hours*, with several windows per day if needed (for example 10:00–13:00 and 15:00–19:00).
- *Blocked dates, holidays and custom hours*, for one day or a range. You are warned if bookings already exist on those days; they are not cancelled automatically.
- *Booking rules*: slot interval, buffer between sessions, daily breaks, maximum sessions per day, minimum notice, how far ahead people can book, how long an unpaid slot is held, cancellation and rescheduling windows, and whether cancellations are refunded automatically or wait for you.

All times are studio time (India, IST). Customers see times in their own time zone.

**Services & pricing.** Each consultancy service has: category, description, duration, online and/or in-person, price type (fixed, hourly, or **quote only**, which shows an enquiry form instead of payment), regular price, special price, discount, deposit percentage, and whether bookings need your approval. Categories are edited in the second tab.

**Requests & quotes.** Commissions, custom material requests, collaboration and fellowship applications, research submissions, artwork enquiries and general messages. Open one to read it and its attachments, set its status and keep internal notes.

To quote, add lines (label, category, quantity, rate), an optional discount, a deposit percentage and a validity date, then **Send quotation**. The customer is emailed and can accept or decline in their account, then pay the deposit and later the balance. The website never calculates prices for commissions or materials: every amount comes from a quotation you write. **Create a revised quotation** replaces an earlier one; **Withdraw** cancels a sent one.

**Artworks.** Title, year, medium, dimensions, description, images (drag to reorder), category, and price mode: **fixed price** (can be bought online), **price on request** or **contact** (enquiry form). Set availability to *available*, *reserved*, *sold* or *not for sale*. A paid order marks the work sold automatically.

**Orders.** Update status (paid → processing → shipped → delivered), add the carrier and tracking number, email the buyer, or refund.

**Courses.** Workshops and courses with fee, seats, dates and mode. Courses without dates collect expressions of interest; dated courses take payment; full courses go to a waiting list. Export registrations as CSV.

**Customers.** Search people, see their bookings, orders and requests, change roles, and export newsletter subscribers as CSV.

**Settings** (administrators only).
- *Site & contact*: name, tagline, email, phone, address, social links, GSTIN for invoices.
- *Colours & logo*, *Navigation*, *Footer*.
- Page texts: *Homepage*, *About*, *Founding story*, *Founder* (biography, statement, CV, achievements, research profile), *Fellowship page*, *Privacy & terms*.
- Each page has **Restore starter text** if you want to start again.
- *Roles & permissions*, *Import starter content*.

## Good practice

- Give each person their own account and the lowest role they need.
- Test new prices and services with Razorpay test keys first.
- When adding a holiday, check the warning for existing bookings and contact those clients.
- Download a database backup regularly (see [SETUP.md](SETUP.md#backups)).
