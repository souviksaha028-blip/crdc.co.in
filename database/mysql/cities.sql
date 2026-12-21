-- FILE #943 · Cities for in-person consultancy and teaching · see docs/FILE-MAP.md
-- The administrator adds the cities where CRDC works in person and chooses the services offered in each.
-- When at least one city is open, an in-person booking must name an open city that offers its service
-- (api/lib/Cities.php, Booking::createBooking). With no cities at all, in person means the CRDC studio, as before.
-- Safe to run again (api/setup.php runs it on every upgrade).

CREATE TABLE IF NOT EXISTS cities (
  id          CHAR(36)      NOT NULL PRIMARY KEY,
  name        VARCHAR(120)  NOT NULL,
  state       VARCHAR(120)  NULL,
  venue       VARCHAR(300)  NULL,                    -- where sessions take place (shown after booking)
  note        VARCHAR(500)  NULL,                    -- shown to clients, e.g. "Saturdays only"
  open_from   DATE          NULL,                    -- optional dates when bookings in this city are possible
  open_until  DATE          NULL,
  is_active   TINYINT(1)    NOT NULL DEFAULT 1,
  sort        INT           NOT NULL DEFAULT 0,
  created_at  DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at  DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY cities_name_uq (name, state),
  KEY cities_active_idx (is_active, sort),
  CONSTRAINT cities_name_chk CHECK (CHAR_LENGTH(name) BETWEEN 1 AND 120),
  CONSTRAINT cities_dates_chk CHECK (open_from IS NULL OR open_until IS NULL OR open_until >= open_from)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS city_services (
  city_id     CHAR(36)      NOT NULL,
  service_id  CHAR(36)      NOT NULL,
  PRIMARY KEY (city_id, service_id),
  KEY city_services_service_idx (service_id),
  CONSTRAINT city_services_city_fk FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE,
  CONSTRAINT city_services_service_fk FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
