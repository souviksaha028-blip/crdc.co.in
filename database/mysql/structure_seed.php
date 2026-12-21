<?php
// FILE #941 · Starting site structure: the four content folders, other main headings and their pages · see docs/FILE-MAP.md
// Used once by api/setup.php to fill site_categories (and again only for rows that are missing,
// matched by slug). The administrator renames, hides, reorders and adds to it in Admin → Site structure.
// Each row: [slug, title, kind, href, collection, admin screen, menu note]
declare(strict_types=1);

return [
    ['folder' => 'institution', 'slug' => 'institution', 'title' => 'Institution', 'children' => [
        ['about', 'About CRDC', 'page', 'about.html', null, 'settings.html#page:about', 'Vision, mission, philosophy'],
        ['founder', 'Founder', 'page', 'founder.html', null, 'settings.html#page:founder', 'Artist, researcher'],
        ['collaboration', 'Collaboration', 'page', 'collaborators.html', null, 'collaborators.html', 'Our collaborators'],
        ['founding-story', 'Founding Story', 'page', 'founding-story.html', null, 'settings.html#page:story', 'A dream continued'],
        ['timeline', 'Timeline', 'page', 'timeline.html', 'timeline', 'content.html?c=timeline', 'The institutional chronology'],
        ['contact', 'Contact', 'page', 'contact.html', null, 'settings.html#site', 'Enquiries and visits'],
    ]],
    ['folder' => 'art', 'slug' => 'art', 'title' => 'Art', 'children' => [
        ['artwork', 'Artwork', 'page', 'artworks.html', null, 'artworks.html', 'Founder and collaborators'],
        ['gallery', 'Gallery', 'page', 'gallery.html', 'gallery', 'gallery.html', 'Artworks, exhibitions, projects'],
        ['exhibition', 'Exhibition', 'page', 'exhibitions.html', 'exhibitions', 'content.html?c=exhibitions', 'Exhibition archive'],
        ['commission', 'Commission', 'page', 'commissions.html', null, 'requests.html?kind=commission', 'Request a commissioned work'],
        ['commission-portfolio', 'Commission Portfolio', 'page', 'commissions.html#portfolio', 'commissions', 'content.html?c=commissions', 'Commissions completed for clients'],
        ['conservation-restoration', 'Conservation and Restoration', 'page', 'conservation.html', null, 'requests.html?kind=conservation', 'Request care for an artwork'],
    ]],
    ['folder' => 'research', 'slug' => 'research', 'title' => 'Research', 'children' => [
        ['material-laboratory', 'Material Laboratory', 'page', 'research.html', 'research', 'research.html', 'Projects, experiments, findings'],
        ['material-encyclopedia', 'Material Encyclopedia', 'page', 'encyclopedia.html', 'encyclopedia', 'content.html?c=encyclopedia', 'Pigments, dyes, stone'],
        ['artist-interviews', 'Artist Interviews', 'page', 'interviews.html', 'interviews', 'content.html?c=interviews', 'Conversations on making'],
        ['publications', 'Publications', 'page', 'publications.html', 'publications', 'content.html?c=publications', 'Texts and catalogues'],
        ['concepts-and-philosophy', 'Concepts and Philosophy', 'page', 'concepts.html', 'concepts', 'content.html?c=concepts', 'A philosophical archive'],
        ['research-library', 'Research Library', 'page', 'library.html', 'library', 'content.html?c=library', 'Papers, notes, references'],
    ]],
    ['slug' => 'consultancy-and-teaching', 'title' => 'Consultancy and Teaching', 'children' => [
        ['consultancy', 'Consultancy', 'page', 'consultancy.html?area=consultancy', null, 'pricing.html', 'Studio, material and project advice'],
        ['teaching', 'Teaching', 'page', 'consultancy.html?area=teaching', null, 'pricing.html', 'Hobby classes, kids and schools'],
    ]],
    // A service of its own, not part of Research (addendum section 7), shown as "Material Innovation Studio" since the
    // third addendum (the slug stays, so addresses and records keep working): the materials CRDC developed, and requests.
    ['slug' => 'custom-material-development', 'title' => 'Material Innovation Studio', 'children' => [
        ['custom-material-list', 'Material Catalogue', 'page', 'materials.html#catalogue', 'material_list', 'content.html?c=material_list', 'Materials CRDC has developed'],
        ['custom-material-request', 'Request a Material', 'page', 'materials.html#request', null, 'requests.html?kind=material', 'Pigments & surfaces made to order'],
    ]],
    ['slug' => 'daily-journal', 'title' => 'Daily Journal', 'href' => 'journal.html', 'admin' => 'journal.html', 'children' => []],
    ['folder' => 'learn', 'slug' => 'learn', 'title' => 'Learn', 'children' => [
        ['education-and-workshop', 'Education and Workshop', 'page', 'education.html', null, 'courses.html', 'Courses, workshops, programmes'],
        ['research-fellowship', 'Research Fellowship', 'page', 'fellowship.html', 'fellowships', 'content.html?c=fellowships', 'Opportunities and guidelines'],
        ['faq', 'FAQ', 'page', 'faq.html', 'faqs', 'content.html?c=faqs', 'Practical answers'],
    ]],
];
