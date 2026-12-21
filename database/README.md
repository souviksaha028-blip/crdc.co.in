<!-- FILE #923 · Hostinger database guide · see docs/FILE-MAP.md -->
# Hostinger database (MySQL)

This folder holds the database for the move from Supabase to Hostinger. The
live site still runs on Supabase (`supabase/`) until the switch is approved.

| File | What it is |
| --- | --- |
| `mysql/schema.sql` | All tables, for MySQL 8.0.16+ or MariaDB 10.6+. Safe to run twice. |
| `migrate/supabase_to_mysql.py` | Copies the Supabase data (read-only) into one `.sql` file to import, downloads stored files, and compares row counts. |
| `tests/run.sh` | Builds throwaway PostgreSQL, MariaDB and MySQL databases and checks the whole copy. |

## Copying the data

1. Create an empty MySQL database on Hostinger and import `mysql/schema.sql` (phpMyAdmin > Import).
2. On your computer, with the Supabase connection string (Project settings > Database):
   `python3 database/migrate/supabase_to_mysql.py export --pg-url "$PG_URL" --out crdc-data.sql`
3. Import `crdc-data.sql` into the same database.
4. Check: `python3 database/migrate/supabase_to_mysql.py verify --pg-url "$PG_URL" --mysql-url "mysql://USER:PASS@HOST:3306/DB"`
   (from outside Hostinger this needs remote MySQL access turned on for your IP).

The export file holds customer data and password hashes. It is ignored by git
(`.gitignore`); never upload it to GitHub, and delete it after the import.

## What differs from Supabase

- Logins move from Supabase's `auth.users` to the `users` table. Passwords keep
  working: Supabase stores bcrypt hashes, which PHP's `password_verify` reads.
- Row Level Security does not exist in MySQL. The PHP backend (`api/`, stage 2)
  enforces the same rules in every request.
- Ids, booking codes, invoice numbers and empty JSON values are created by the
  backend, not by database defaults.
- No double booking and one active course registration per person are
  guaranteed by row locks in the backend, since MySQL has no exclusion
  constraint or partial unique index.
- Times are stored in UTC; the site shows them in Asia/Kolkata as before.
