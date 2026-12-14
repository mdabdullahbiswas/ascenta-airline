// Drizzle schema for Ascenta Airline.
//
// Bookings are the only persisted user records: one row per completed
// booking, with its seats stored as a JSON array of seat ids. Flight
// inventory is Ascenta's own deterministic catalog computed in actions.ts,
// so it needs no table.

import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const bookings = sqliteTable("bookings", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  code: text("code").notNull().unique(),
  flightId: text("flight_id").notNull(),
  flightNo: text("flight_no").notNull(),
  fromCode: text("from_code").notNull(),
  fromCity: text("from_city").notNull(),
  toCode: text("to_code").notNull(),
  toCity: text("to_city").notNull(),
  date: text("date").notNull(),
  depart: text("depart").notNull(),
  arrive: text("arrive").notNull(),
  aircraft: text("aircraft").notNull(),
  cabinClass: text("cabin_class", { enum: ["economy", "business", "first"] }).notNull(),
  seats: text("seats").notNull(), // JSON array of seat ids, e.g. ["12A","12B"]
  passengerName: text("passenger_name").notNull(),
  passengerPhone: text("passenger_phone").notNull(),
  passengerEmail: text("passenger_email").notNull(),
  passengers: integer("passengers").notNull(),
  totalFare: integer("total_fare").notNull(), // BDT, whole taka
  payMethod: text("pay_method", { enum: ["bkash", "nagad", "card"] }).notNull(),
  payAccount: text("pay_account").notNull(),
  status: text("status", { enum: ["confirmed", "cancelled"] })
    .notNull()
    .$defaultFn(() => "confirmed" as const),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
