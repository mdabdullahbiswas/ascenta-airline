DROP TABLE entry_details;
--> statement-breakpoint
DROP TABLE entries;
--> statement-breakpoint
CREATE TABLE bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  flight_id TEXT NOT NULL,
  flight_no TEXT NOT NULL,
  from_code TEXT NOT NULL,
  from_city TEXT NOT NULL,
  to_code TEXT NOT NULL,
  to_city TEXT NOT NULL,
  date TEXT NOT NULL,
  depart TEXT NOT NULL,
  arrive TEXT NOT NULL,
  aircraft TEXT NOT NULL,
  cabin_class TEXT NOT NULL,
  seats TEXT NOT NULL,
  passenger_name TEXT NOT NULL,
  passenger_phone TEXT NOT NULL,
  passenger_email TEXT NOT NULL,
  passengers INTEGER NOT NULL,
  total_fare INTEGER NOT NULL,
  pay_method TEXT NOT NULL,
  pay_account TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'confirmed',
  created_at INTEGER NOT NULL
);
