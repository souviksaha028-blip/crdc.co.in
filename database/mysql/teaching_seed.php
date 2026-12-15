<?php
// FILE #939 · Starter teaching categories and services (added once by api/setup.php, hidden and unpriced) · see docs/FILE-MAP.md
//
// Each service starts hidden (is_active = 0) and priced "by quotation", so nothing appears on the
// website until the administrator sets the price, duration, seats and ages and makes it visible.
// The consultancy categories that already exist are "Professional Art Consultancy" (area consultancy).
declare(strict_types=1);

$kids = ['format' => 'class', 'group' => 'group', 'capacity' => 8, 'age_min' => 5, 'age_max' => 12, 'duration' => 60, 'modes' => ['in_person']];
$students = ['format' => 'appointment', 'group' => 'individual', 'duration' => 90, 'modes' => ['online', 'in_person']];
$hobby = ['format' => 'class', 'group' => 'group', 'capacity' => 10, 'age_min' => 16, 'duration' => 120, 'modes' => ['in_person']];

return [
    ['slug' => 'children-art', 'area' => 'children', 'sort' => 20, 'title' => 'Children’s Art Classes',
     'summary' => 'Drawing, painting, colour and sculpture for young artists, in small age-grouped classes.',
     'services' => [
        ['title' => 'Drawing', 'summary' => 'Looking closely and drawing what we see.'] + $kids,
        ['title' => 'Painting', 'summary' => 'Brushes, colours and confident mark-making.'] + $kids,
        ['title' => 'Colour Theory', 'summary' => 'Mixing, contrast and how colours speak to each other.'] + $kids,
        ['title' => 'Creative Observation', 'summary' => 'Nature walks, still life and sketchbook habits.'] + $kids,
        ['title' => 'Sculpture', 'summary' => 'Clay, form and building in three dimensions.'] + $kids,
        ['title' => 'Art and Material Exploration', 'summary' => 'Natural pigments, papers, textures and found materials.'] + $kids,
        ['title' => 'Age-specific Creative Activities', 'summary' => 'Projects planned for each age group.'] + $kids,
     ]],
    ['slug' => 'student-art', 'area' => 'students', 'sort' => 21, 'title' => 'Student Art Teaching',
     'summary' => 'Foundations and guidance for school, college and art students.',
     'services' => [
        ['title' => 'Drawing Foundations'] + $students,
        ['title' => 'Human Anatomy'] + $students,
        ['title' => 'Composition'] + $students,
        ['title' => 'Perspective'] + $students,
        ['title' => 'Design'] + $students,
        ['title' => 'Painting'] + $students,
        ['title' => 'Sculpture'] + $students,
        ['title' => 'Material Techniques'] + $students,
        ['title' => 'Portfolio Development'] + $students,
        ['title' => 'Art Theory'] + $students,
        ['title' => 'Research Guidance'] + $students,
     ]],
    ['slug' => 'hobby-art', 'area' => 'hobby', 'sort' => 22, 'title' => 'Hobby Art Classes',
     'summary' => 'Relaxed classes and workshops for anyone who wants to learn art for joy.',
     'services' => [
        ['title' => 'Beginner Drawing'] + $hobby,
        ['title' => 'Watercolour'] + $hobby,
        ['title' => 'Acrylic Painting'] + $hobby,
        ['title' => 'Oil Painting'] + $hobby,
        ['title' => 'Charcoal'] + $hobby,
        ['title' => 'Creative Experimentation'] + $hobby,
        ['title' => 'Weekend Art Workshop'] + $hobby,
        ['title' => 'Personal Art Session', 'format' => 'appointment', 'group' => 'individual', 'capacity' => null, 'age_min' => 16, 'duration' => 90, 'modes' => ['in_person', 'online']],
     ]],
];
