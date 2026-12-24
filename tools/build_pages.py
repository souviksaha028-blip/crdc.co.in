#!/usr/bin/env python3
# FILE #932 · PAGE TITLES, descriptions, hero text of all pages → regenerates HTML · see docs/FILE-MAP.md
"""
Generate the HTML shell of every CRDC page (except index.html, which is
hand-written). Each shell carries its own <title>, description and a static
hero so pages are readable and indexable before JavaScript runs; the page
module (js/pages/*.js etc.) renders the live content into [data-view].

Run from the repository root:  python3 tools/build_pages.py
Edit the PAGES table below, never the generated .html files by hand.
"""
from html import escape
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# Public address used in sitemap/sitemap.xml and robots/robots.txt. Change if the domain differs.
SITE = "https://crdc.co.in"


def page_path(file):
    """Each public page has its own folder: pages/<name>/<name>.html (see url() in js/components.js)."""
    return f"pages/{file[:-5]}/{file}"


# (file, page id, title, description, hero)
# hero: None -> module renders the whole page; or dict(eyebrow, title, lede, image, crumbs)
PUBLIC = [
    ("about.html", "about", "About CRDC", "History, vision, mission and philosophy of CRDC, an artist-founded institution for art, material research and conservation.",
     dict(eyebrow="The institution", title="A studio, a laboratory and an archive.", lede="CRDC is an artist-founded institution dedicated to visual art, material research, conservation and education.", image="assets/images/process/marble-closeup-strata.jpg")),
    ("founding-story.html", "founding-story", "The Founding Story", "How CRDC began: the dream of the late Subhas Saha, the first lessons at Chitrankan, and an artist's return to it.",
     dict(eyebrow="The founding story", title="A dream, continued.", lede="Every institution begins somewhere smaller than itself.", image="assets/images/ui/relief-drawing.jpg")),
    ("founder.html", "founder", "Souvik Saha — Founder", "Souvik Saha: artist, researcher and founder of CRDC. Statement, biography, research profile, CV and achievements.",
     dict(eyebrow="Founder", title="Souvik Saha", lede="Artist, researcher and founder of CRDC.", image="assets/images/process/relief-closeup-vertical.jpg")),
    ("timeline.html", "timeline", "Institutional Timeline", "The chronology of CRDC and its founder.",
     dict(eyebrow="Institutional timeline", title="The record, year by year.", lede="A permanent chronology — from a childhood art school to an institution.")),
    ("exhibitions.html", "exhibitions", "Exhibition Archive", "Exhibitions, workshops and shows featuring CRDC and Souvik Saha.",
     dict(eyebrow="Exhibition archive", title="Where the work has been seen.", lede="Group exhibitions, annual shows, workshops and camps.")),
    ("publications.html", "publications", "Publications", "Catalogues, papers and essays published by CRDC.",
     dict(eyebrow="Publications", title="Catalogues, papers and essays.", lede="Research is published openly — hypotheses and observations are clearly distinguished from verified conclusions.")),
    ("faq.html", "faq", "Frequently Asked Questions", "Practical answers about consultations, bookings, payments, artworks and commissions.",
     dict(eyebrow="FAQs", title="Practical answers.", lede="If your question is not here, write to us.")),
    ("privacy.html", "privacy", "Privacy & Terms", "How CRDC handles personal data, payments, cancellations and refunds.",
     dict(eyebrow="Policies", title="Privacy & terms.", lede="Plain-language policies for visitors, clients and collectors.")),
    ("contact.html", "contact", "Contact", "Contact CRDC for enquiries, visits, consultancy and collaborations.",
     dict(eyebrow="Contact", title="Write to us.", lede="Enquiries, visits, press and partnerships. For consultations, please use the booking page.")),
    ("collaborations.html", "collaborations", "Collaborations", "Collaborate with CRDC: artists, researchers, universities, museums, conservators and cultural organisations.",
     dict(eyebrow="Collaborations", title="Research is never a solitary material.", lede="Research, exhibit, publish and teach with CRDC.", image="assets/images/process/marble-closeup-layers.jpg")),
    ("fellowship.html", "fellowship", "Research Fellowship & Open Submissions", "The CRDC research fellowship and open research submissions.",
     dict(eyebrow="Research fellowship", title="Open research, openly reviewed.", lede="Apply for the fellowship or submit research for publication in the CRDC archive.")),
    ("commissions.html", "commissions", "Commissioned Artworks", "Commission a painting, portrait, marble relief, sculpture or installation from CRDC.",
     dict(eyebrow="Commissions", title="A work made for a place, a person, a memory.", lede="Every commission begins with a conversation. Pricing is set personally after your project is understood — never automatically.", image="assets/images/works/marble-relief-framed.jpg")),
    ("conservation.html", "conservation", "Conservation and Restoration", "Ask CRDC to assess, conserve or restore a painting, work on paper, sculpture or marble.",
     dict(eyebrow="Conservation and restoration", title="Care for the work, so it can keep its history.", lede="Assessment, cleaning, consolidation and repair of paintings, works on paper, sculpture and stone. Every treatment is proposed and quoted personally.", image="assets/images/process/marble-closeup-bloom.jpg")),
    ("materials.html", "materials", "Custom Material Development", "Custom pigments, dyes, surface treatments and marble colouring developed by the CRDC laboratory.",
     dict(eyebrow="Custom materials", title="Materials made for your work.", lede="Pigments, dyes, grounds and surface treatments developed and tested in the CRDC laboratory, quoted individually.", image="assets/images/process/marble-closeup-turquoise.jpg")),
    ("concepts.html", "concepts", "Concepts & Philosophy", "The philosophical archive of CRDC: perception, decay, light and shadow, absorption, memory.",
     dict(eyebrow="Concepts & philosophy", title="Eight questions we keep returning to.", lede="A philosophical archive that grows with the research.")),
    ("concept.html", "concept", "Concept", "A concept from the CRDC philosophical archive.", None),
    ("research.html", "research", "Research & Material Laboratory", "Research projects of the CRDC material laboratory: absorbed colour, marble, pigments, decay, light and shadow.",
     dict(eyebrow="Research & material laboratory", title="Colour is what a surface refuses.", lede="Projects, experiments and findings — with hypotheses, observations and verified conclusions always kept apart.", image="assets/images/research/discs-apparatus.jpg")),
    ("research-project.html", "research-project", "Research Project", "A research project from the CRDC material laboratory.", None),
    ("journal.html", "journal", "Daily Journal", "The CRDC Daily Journal: a visual diary of studio days, experiments, research, travel and institutional news, kept permanently.",
     dict(eyebrow="Daily Journal", title="A daily record, kept as history.", lede="Photographs, films and notes from the studio and the laboratory, day by day.")),
    ("post.html", "post", "Daily Journal", "An entry from the CRDC Daily Journal.", None),
    ("client-booking.html", "client-booking", "Your booking", "Your personal CRDC booking: review the details, confirm and pay securely.", None),
    ("chitrankan-studio.html", "chitrankan-studio", "Chitrankan Studio", "Chitrankan Studio: the studio, the process, surfaces and works, and the people at work.",
     dict(eyebrow="Chitrankan Studio", title="Inside the studio.", lede="The space, the process, the surfaces and the people at work.", image="assets/images/studio/studio-floor.webp")),
    ("gallery.html", "gallery", "Gallery", "Paintings, drawings, sculpture, marble work, experiments, sketchbooks and process photographs.",
     dict(eyebrow="Gallery", title="Surfaces, close enough to touch.", lede="Select any image to view it full screen.")),
    ("encyclopedia.html", "encyclopedia", "Material Encyclopedia", "An encyclopedia of pigments, dyes, stone and surfaces used and studied at CRDC.",
     dict(eyebrow="Material encyclopedia", title="What things are made of.", lede="Pigments, dyes, stone and grounds — their chemistry, behaviour and history.")),
    ("library.html", "library", "Research Library", "Papers, books, notes and references collected by the CRDC laboratory.",
     dict(eyebrow="Research library", title="Papers, notes and references.", lede="Sources the laboratory reads, cites and returns to.")),
    ("interviews.html", "interviews", "Artist Interviews", "Conversations with artists, conservators and makers about materials, method and practice.",
     dict(eyebrow="Artist interviews", title="Conversations on making.", lede="Artists, conservators and craftspeople on materials, method and the long work of practice.")),
    ("consultancy.html", "consultancy", "Consultancy", "Expert consultancy in painting, drawing, sculpture, material research, conservation, art careers and conceptual research.",
     dict(eyebrow="Consultancy", title="Expert counsel, from the studio and the laboratory.", lede="Seven areas of consultancy, online or in person. Choose a service to see its duration, price and availability.", image="assets/images/process/relief-closeup-horizontal.jpg")),
    ("service.html", "service", "Consultation", "A CRDC consultancy service.", None),
    ("booking.html", "booking", "Book a Consultation", "Book a CRDC consultation online: choose a service, a date and a time, and pay securely.",
     dict(eyebrow="Booking", title="Book a consultation.", lede="Times are shown in your time zone. Your booking is confirmed only after payment is verified.")),
    ("artworks.html", "artworks", "Artworks", "Original paintings, drawings, sculptures and marble works by CRDC for acquisition.",
     dict(eyebrow="Artworks", title="Works that keep the record of their making.", lede="Original works with certificates of authenticity. Prices on request unless shown.")),
    ("artwork.html", "artwork", "Artwork", "An original artwork from CRDC.", None),
    ("cart.html", "cart", "Cart", "Your selected artworks.", dict(eyebrow="Cart", title="Your selection.", lede="")),
    ("checkout.html", "checkout", "Checkout", "Secure checkout.", dict(eyebrow="Checkout", title="Checkout.", lede="Payment is processed securely by Razorpay and verified by CRDC before your order is confirmed.")),
    ("collaborators.html", "collaborators", "Our Collaborators", "Artists, researchers, craftspeople and institutions who work with CRDC.",
     dict(eyebrow="Collaborators", title="Work made in company.", lede="Artists, researchers, makers and institutions who work alongside CRDC.")),
    ("collaborator.html", "collaborator", "Collaborator", "A CRDC collaborator and the story of the work made together.", None),
    ("students.html", "students", "Student Collaboration", "Work by students who study and make with CRDC: painting, research, projects and process.",
     dict(eyebrow="Student collaboration", title="Work from the next studio.", lede="Paintings, projects, research and process by students working with CRDC. Each work stays its maker’s own.")),
    ("student-work.html", "student-work", "Student work", "A work by a CRDC student.", None),
    ("student.html", "student", "Student", "A student working with CRDC.", None),
    ("guardian.html", "guardian", "Guardian approval", "A parent or guardian approves a CRDC student account.", None),
    ("education.html", "education", "Education & Workshops", "Classes, workshops and programmes in drawing, painting, materials and conservation at CRDC.",
     dict(eyebrow="Education & workshops", title="Learning with the materials.", lede="Workshops, classes and programmes for artists and students.", image="assets/images/ui/thankyou-sketch.jpg")),
]

CUSTOMER = [
    ("login.html", "customer-login", "Sign in", "Sign in to your CRDC account."),
    ("register.html", "customer-register", "Create an account", "Create a CRDC account."),
    ("reset.html", "customer-reset", "Reset password", "Reset your CRDC password."),
    ("dashboard.html", "customer-dashboard", "My account", "Your CRDC account."),
    ("bookings.html", "customer-bookings", "My bookings", "Your consultations."),
    ("orders.html", "customer-orders", "My orders", "Your artwork orders."),
    ("requests.html", "customer-requests", "My requests & quotes", "Commission and material requests."),
    ("studio.html", "customer-studio", "MY STUDIO", "Your CRDC student studio."),
    ("jobs.html", "customer-jobs", "Job orders", "The work CRDC gave you."),
    ("review.html", "customer-review", "Review page", "Work you sent, and what was decided."),
    ("messages.html", "customer-messages", "Messages", "Write to other students and artist collaborators."),
    ("profile.html", "customer-profile", "Profile", "Your profile."),
    ("invoice.html", "customer-invoice", "Invoice", "Invoice."),
]

ADMIN = [
    ("login.html", "admin-login", "Staff sign in"),
    ("dashboard.html", "admin-dashboard", "Dashboard"),
    ("content.html", "admin-content", "Content"),
    ("journal.html", "admin-journal", "Daily Journal"),
    ("media.html", "admin-media", "Media Library"),
    ("design.html", "admin-design", "Homepage Design Studio"),
    ("custom-booking.html", "admin-custom-booking", "Custom booking"),
    ("bookings.html", "admin-bookings", "Bookings"),
    ("calendar.html", "admin-calendar", "Booking Availability"),
    ("consultants.html", "admin-consultants", "Consultants"),
    ("artworks.html", "admin-artworks", "Artworks"),
    ("gallery.html", "admin-gallery", "Gallery"),
    ("students.html", "admin-students", "Student Community"),
    ("collaborators.html", "admin-collaborators", "Collaboration Management"),
    ("orders.html", "admin-orders", "Orders"),
    ("bills.html", "admin-bills", "GST & Invoice"),
    ("pricing.html", "admin-pricing", "Consultancy & Teaching Services"),
    ("requests.html", "admin-requests", "Requests & quotations"),
    ("customers.html", "admin-customers", "Customers"),
    ("courses.html", "admin-courses", "Courses"),
    ("research.html", "admin-research", "Research"),
    ("settings.html", "admin-settings", "Settings"),
    ("account.html", "admin-account", "My account"),
    ("approvals.html", "admin-approvals", "Pending approvals"),
    ("activity.html", "admin-activity", "Activity log"),
]


def head(title, desc, root, extra_css=(), robots=None):
    css = "".join(f'\n  <link rel="stylesheet" href="{root}css/{c}">' for c in ("style.css", *extra_css, "responsive.css"))
    rb = f'\n  <meta name="robots" content="{robots}">' if robots else ""
    return f"""<!DOCTYPE html>
<html lang="en" class="no-js">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{escape(title)} — CRDC</title>
  <meta name="description" content="{escape(desc)}">{rb}
  <meta property="og:title" content="{escape(title)} — CRDC">
  <meta property="og:description" content="{escape(desc)}">
  <meta name="theme-color" content="#0d1530">
  <link rel="icon" href="{root}assets/logo/favicon.svg" type="image/svg+xml">
  <link rel="preload" href="{root}assets/fonts/crdc-matra.woff2" as="font" type="font/woff2" crossorigin>{css}
  <script type="module" src="{root}js/main.js"></script>
</head>"""


def hero_html(h, root=""):
    img = h.get("image")
    img = root + img if img else img
    cls = "page-hero has-image" if img else "page-hero"
    media = f'\n    <div class="hero-img"><img src="{img}" alt="" fetchpriority="high"></div>' if img else ""
    lede = f'\n      <p class="lede reveal" style="--d:.1s" data-hero-lede>{escape(h["lede"])}</p>' if h.get("lede") else ""
    return f"""  <header class="{cls}">{media}
    <div class="wrap">
      <p class="eyebrow reveal" data-hero-eyebrow>{escape(h["eyebrow"])}</p>
      <h1 class="reveal" data-hero-title>{escape(h["title"])}</h1>{lede}
    </div>
  </header>
"""


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    # Keep the "<!-- FILE #nnn ... -->" tag (see docs/FILE-MAP.md) on line 2 when regenerating.
    if path.exists() and text.startswith("<!DOCTYPE html>\n"):
        old = path.read_text(encoding="utf-8").split("\n")
        if len(old) > 1 and old[1].startswith("<!-- FILE #"):
            text = text.replace("\n", "\n" + old[1] + "\n", 1)
    path.write_text(text, encoding="utf-8")


def main():
    for file, page, title, desc, hero in PUBLIC:
        dark = bool(hero and hero.get("image")) or hero is None
        hero_block = hero_html(hero, "../../") if hero else ""
        body = f"""
<body data-page="{page}" data-root="../../"{' data-hero="dark"' if dark else ''}>
  <div id="site-header"></div>
  <main id="main">
{hero_block}    <div data-page-error class="wrap"></div>
    <div data-view></div>
  </main>
  <div id="site-footer"></div>
</body>
</html>
"""
        private = file in ("client-booking.html", "guardian.html")   # personal pages opened from a private link: never indexed
        css = ("pages.css", "studio.css") if page == "chitrankan-studio" else ("pages.css",)
        write(ROOT / page_path(file), head(title, desc, "../../", css, "noindex, nofollow" if private else None) + body)

    # Alias kept for the suggested file name in the brief
    write(ROOT / page_path("artwork-details.html"), head("Artwork", "An original artwork from CRDC.", "../../") .replace(
        '<script type="module" src="../../js/main.js"></script>',
        '<script src="../../js/pages/artwork-redirect.js"></script>\n  <noscript><meta http-equiv="refresh" content="0; url=../artwork/artwork.html"></noscript>') + "\n<body></body>\n</html>\n")

    for file, page, title, desc in CUSTOMER:
        body = f"""
<body data-page="{page}" data-root="../" data-area="customer">
  <div id="site-header"></div>
  <main id="main" class="portal">
    <div data-page-error class="wrap"></div>
    <div data-view></div>
  </main>
  <div id="site-footer"></div>
</body>
</html>
"""
        write(ROOT / "customer" / file, head(title, desc, "../", ("pages.css", "customer.css"), "noindex") + body)

    for file, page, title in ADMIN:
        body = f"""
<body data-page="{page}" data-root="../" data-area="admin" class="admin-body">
  <main id="main" class="admin-main">
    <div data-page-error></div>
    <div data-view></div>
  </main>
</body>
</html>
"""
        write(ROOT / "admin" / file, head(title, "CRDC administration", "../", ("pages.css", "admin.css"), "noindex, nofollow") + body)
    # Not-found page. Served for any missing address, so links use the site root.
    write(ROOT / "404" / "404.html", head("Page not found", "This page could not be found.", "/", ("pages.css",), "noindex") + """
<body data-page="notfound" data-root="/">
  <div id="site-header"></div>
  <main id="main">
  <header class="page-hero">
    <div class="wrap">
      <p class="eyebrow">Error 404</p>
      <h1>This page is not in the archive.</h1>
      <p class="lede">It may have moved, or the address may be mistyped.</p>
      <p class="flex mt-2"><a class="btn" href="/">Home</a> <a class="btn ghost" href="/pages/research/research.html">Research</a> <a class="btn ghost" href="/pages/contact/contact.html">Contact</a></p>
    </div>
  </header>
    <div data-page-error class="wrap"></div>
  </main>
  <div id="site-footer"></div>
</body>
</html>
""")

    # Search engines: list public pages, keep account and admin areas out.
    detail = {p[0] for p in PUBLIC if p[4] is None}
    urls = ["/"] + [f"/{page_path(p[0])}" for p in PUBLIC if p[0] not in detail and p[0] not in ("cart.html", "checkout.html", "booking.html")]
    write(ROOT / "sitemap" / "sitemap.xml", '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
          + "".join(f"  <url><loc>{SITE}{u}</loc></url>\n" for u in urls) + "</urlset>\n")
    write(ROOT / "robots" / "robots.txt", f"User-agent: *\nDisallow: /admin/\nDisallow: /customer/\nDisallow: /pages/checkout/\nDisallow: /pages/cart/\nDisallow: /pages/client-booking/\nDisallow: /pages/guardian/\n\nSitemap: {SITE}/sitemap/sitemap.xml\n")
    print("pages written")


if __name__ == "__main__":
    main()
