// Ascenta Airline — server actions.
//
// Flight inventory is Ascenta's own schedule: a fixed route table plus
// deterministic per-date generation (seeded hash of route + date), so a
// given search always returns the same flights, times and ৳ fares.
// Bookings are real user records in ctx.db; seats sold in confirmed
// bookings are merged into the seat map so they can never be sold twice.

import { defineAction, z, type ActionsModule } from "@hatch/space-sdk";
import { desc, eq } from "drizzle-orm";
import * as schema from "./schema";

// ---------------------------------------------------------------- catalog

type Airport = { code: string; cityEn: string; cityBn: string; country: string };

const AIRPORTS: Airport[] = [
  { code: "DAC", cityEn: "Dhaka", cityBn: "ঢাকা", country: "BD" },
  { code: "CGP", cityEn: "Chattogram", cityBn: "চট্টগ্রাম", country: "BD" },
  { code: "CXB", cityEn: "Cox's Bazar", cityBn: "কক্সবাজার", country: "BD" },
  { code: "ZYL", cityEn: "Sylhet", cityBn: "সিলেট", country: "BD" },
  { code: "RJH", cityEn: "Rajshahi", cityBn: "রাজশাহী", country: "BD" },
  { code: "JSR", cityEn: "Jashore", cityBn: "যশোর", country: "BD" },
  { code: "BZL", cityEn: "Barishal", cityBn: "বরিশাল", country: "BD" },
  { code: "SPD", cityEn: "Saidpur", cityBn: "সৈয়দপুর", country: "BD" },
  { code: "DXB", cityEn: "Dubai", cityBn: "দুবাই", country: "AE" },
  { code: "DOH", cityEn: "Doha", cityBn: "দোহা", country: "QA" },
  { code: "SIN", cityEn: "Singapore", cityBn: "সিঙ্গাপুর", country: "SG" },
  { code: "BKK", cityEn: "Bangkok", cityBn: "ব্যাংকক", country: "TH" },
  { code: "KUL", cityEn: "Kuala Lumpur", cityBn: "কুয়ালালামপুর", country: "MY" },
  { code: "LHR", cityEn: "London", cityBn: "লন্ডন", country: "GB" },
  { code: "JFK", cityEn: "New York", cityBn: "নিউ ইয়র্ক", country: "US" },
  { code: "CCU", cityEn: "Kolkata", cityBn: "কলকাতা", country: "IN" },
  { code: "DEL", cityEn: "Delhi", cityBn: "দিল্লি", country: "IN" },
];

type RouteInfo = { minutes: number; baseFare: number; aircraft: string[] };

const DOMESTIC: Record<string, RouteInfo> = {
  CGP: { minutes: 60, baseFare: 4200, aircraft: ["Boeing 737-800", "ATR 72-600"] },
  CXB: { minutes: 65, baseFare: 4800, aircraft: ["Boeing 737-800", "Dash 8 Q400"] },
  ZYL: { minutes: 55, baseFare: 3900, aircraft: ["ATR 72-600", "Dash 8 Q400"] },
  RJH: { minutes: 55, baseFare: 3600, aircraft: ["ATR 72-600"] },
  JSR: { minutes: 50, baseFare: 3400, aircraft: ["ATR 72-600", "Dash 8 Q400"] },
  BZL: { minutes: 45, baseFare: 3200, aircraft: ["ATR 72-600"] },
  SPD: { minutes: 60, baseFare: 4100, aircraft: ["Boeing 737-800", "ATR 72-600"] },
};

const INTERNATIONAL: Record<string, RouteInfo> = {
  DXB: { minutes: 320, baseFare: 38500, aircraft: ["Boeing 787-9 Dreamliner", "Airbus A350-900"] },
  DOH: { minutes: 335, baseFare: 39900, aircraft: ["Boeing 787-9 Dreamliner"] },
  SIN: { minutes: 255, baseFare: 28900, aircraft: ["Airbus A350-900", "Boeing 787-9 Dreamliner"] },
  BKK: { minutes: 160, baseFare: 18900, aircraft: ["Boeing 737 MAX 8", "Airbus A321neo"] },
  KUL: { minutes: 235, baseFare: 22400, aircraft: ["Airbus A321neo", "Boeing 787-9 Dreamliner"] },
  LHR: { minutes: 620, baseFare: 68500, aircraft: ["Boeing 787-9 Dreamliner", "Airbus A350-900"] },
  JFK: { minutes: 1080, baseFare: 92500, aircraft: ["Airbus A350-900"] },
  CCU: { minutes: 55, baseFare: 6900, aircraft: ["Boeing 737-800", "ATR 72-600"] },
  DEL: { minutes: 150, baseFare: 12400, aircraft: ["Boeing 737 MAX 8", "Airbus A321neo"] },
};

function routeInfo(from: string, to: string): RouteInfo | null {
  const other = from === "DAC" ? to : to === "DAC" ? from : null;
  if (other === null) {
    // Non-Dhaka pairs connect through the same table when both are listed.
    const a = DOMESTIC[from] ?? INTERNATIONAL[from];
    const b = DOMESTIC[to] ?? INTERNATIONAL[to];
    if (!a || !b) return null;
    return {
      minutes: Math.round((a.minutes + b.minutes) * 0.8),
      baseFare: Math.round((a.baseFare + b.baseFare) * 0.85),
      aircraft: a.aircraft,
    };
  }
  return DOMESTIC[other] ?? INTERNATIONAL[other] ?? null;
}

function airport(code: string): Airport {
  return AIRPORTS.find((a) => a.code === code) ?? AIRPORTS[0]!;
}

// Deterministic hash → stable pseudo-random numbers per key.
function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seeded(text: string): () => number {
  let state = hashSeed(text) || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) % 100000) / 100000;
  };
}

const DEPART_SLOTS = ["06:30", "08:15", "10:00", "11:45", "13:30", "15:15", "17:00", "19:30", "21:45", "23:20"];

function addMinutes(hhmm: string, minutes: number): string {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  const total = (h * 60 + m + minutes) % (24 * 60);
  const hh = String(Math.floor(total / 60)).padStart(2, "0");
  const mm = String(total % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

const flightSchema = z.object({
  id: z.string(),
  flightNo: z.string(),
  fromCode: z.string(),
  toCode: z.string(),
  date: z.string(),
  depart: z.string(),
  arrive: z.string(),
  durationMin: z.number(),
  aircraft: z.string(),
  stops: z.number(),
  fares: z.object({ economy: z.number(), business: z.number(), first: z.number() }),
  seatsLeft: z.number(),
});

type Flight = z.infer<typeof flightSchema>;

function flightsFor(from: string, to: string, date: string): Flight[] {
  const info = routeInfo(from, to);
  if (!info || from === to) return [];
  const rnd = seeded(`${from}-${to}-${date}`);
  const count = 3 + Math.floor(rnd() * 3); // 3–5 flights a day
  const usedSlots = new Set<number>();
  const flights: Flight[] = [];
  for (let i = 0; i < count; i++) {
    let slot = Math.floor(rnd() * DEPART_SLOTS.length);
    while (usedSlots.has(slot)) slot = (slot + 1) % DEPART_SLOTS.length;
    usedSlots.add(slot);
    const depart = DEPART_SLOTS[slot]!;
    const stops = info.minutes > 240 && rnd() > 0.72 ? 1 : 0;
    const durationMin = info.minutes + (stops ? 75 : 0) + Math.floor(rnd() * 16) - 8;
    const jitter = 0.92 + rnd() * 0.3;
    const economy = Math.round((info.baseFare * jitter) / 10) * 10;
    const aircraft = info.aircraft[Math.floor(rnd() * info.aircraft.length)] ?? info.aircraft[0]!;
    flights.push({
      id: `AS${from}${to}-${date}-${slot}`,
      flightNo: `AS ${100 + Math.floor(rnd() * 880)}`,
      fromCode: from,
      toCode: to,
      date,
      depart,
      arrive: addMinutes(depart, durationMin),
      durationMin,
      aircraft,
      stops,
      fares: {
        economy,
        business: Math.round((economy * 1.85) / 10) * 10,
        first: Math.round((economy * 2.9) / 10) * 10,
      },
      seatsLeft: 4 + Math.floor(rnd() * 60),
    });
  }
  return flights.sort((a, b) => a.depart.localeCompare(b.depart));
}

function findFlight(flightId: string): Flight | null {
  // id shape: AS<FROM><TO>-<YYYY-MM-DD>-<slot>
  const match = /^AS([A-Z]{3})([A-Z]{3})-(\d{4}-\d{2}-\d{2})-\d+$/.exec(flightId);
  if (!match) return null;
  const [, from = "", to = "", date = ""] = match;
  return flightsFor(from, to, date).find((f) => f.id === flightId) ?? null;
}

// ---------------------------------------------------------------- seats

const ROWS = 18;
const COLS = ["A", "B", "C", "D", "E", "F"] as const;

function cabinClassOf(row: number): "first" | "business" | "economy" {
  if (row <= 2) return "first";
  if (row <= 5) return "business";
  return "economy";
}

function seatPrice(flight: Flight, seatId: string): number {
  const row = Number.parseInt(seatId, 10);
  const cls = cabinClassOf(row);
  const base = flight.fares[cls];
  const col = seatId.slice(-1);
  const extra = col === "A" || col === "F" ? 200 : col === "C" || col === "D" ? 100 : 0;
  return cls === "economy" ? base + extra : base;
}

// ---------------------------------------------------------------- actions

const airportSchema = z.object({
  code: z.string(),
  cityEn: z.string(),
  cityBn: z.string(),
  country: z.string(),
});

const bookingSchema = z.object({
  id: z.number(),
  code: z.string(),
  flightId: z.string(),
  flightNo: z.string(),
  fromCode: z.string(),
  fromCity: z.string(),
  toCode: z.string(),
  toCity: z.string(),
  date: z.string(),
  depart: z.string(),
  arrive: z.string(),
  aircraft: z.string(),
  cabinClass: z.enum(["economy", "business", "first"]),
  seats: z.array(z.string()),
  passengerName: z.string(),
  passengerPhone: z.string(),
  passengers: z.number(),
  totalFare: z.number(),
  payMethod: z.enum(["bkash", "nagad", "card"]),
  status: z.enum(["confirmed", "cancelled"]),
  createdAt: z.string(),
});

type BookingRow = typeof schema.bookings.$inferSelect;

function toBooking(row: BookingRow): z.infer<typeof bookingSchema> {
  return {
    id: row.id,
    code: row.code,
    flightId: row.flightId,
    flightNo: row.flightNo,
    fromCode: row.fromCode,
    fromCity: row.fromCity,
    toCode: row.toCode,
    toCity: row.toCity,
    date: row.date,
    depart: row.depart,
    arrive: row.arrive,
    aircraft: row.aircraft,
    cabinClass: row.cabinClass,
    seats: JSON.parse(row.seats) as string[],
    passengerName: row.passengerName,
    passengerPhone: row.passengerPhone,
    passengers: row.passengers,
    totalFare: row.totalFare,
    payMethod: row.payMethod,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}

export const Actions = {
  listAirports: defineAction({
    description: "Lists every airport Ascenta flies to, with English and Bengali city names.",
    request: z.object({}),
    response: z.object({ airports: z.array(airportSchema) }),
    async handler() {
      return { airports: AIRPORTS };
    },
  }),

  searchFlights: defineAction({
    description: "Searches Ascenta flights between two airports on a date, cheapest first within each departure.",
    request: z.object({
      from: z.string().length(3),
      to: z.string().length(3),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      passengers: z.number().int().min(1).max(9),
    }),
    response: z.object({ flights: z.array(flightSchema) }),
    async handler(_ctx, args) {
      return { flights: flightsFor(args.from.toUpperCase(), args.to.toUpperCase(), args.date) };
    },
  }),

  getSeatMap: defineAction({
    description: "Returns the cabin seat map for one flight: every seat with its class, price in taka, and whether it is free, occupied, or already booked.",
    request: z.object({ flightId: z.string().min(4).max(40) }),
    response: z.object({
      flight: flightSchema.nullable(),
      seats: z.array(
        z.object({
          id: z.string(),
          row: z.number(),
          col: z.string(),
          cabinClass: z.enum(["economy", "business", "first"]),
          price: z.number(),
          status: z.enum(["free", "occupied", "booked"]),
        }),
      ),
    }),
    async handler(ctx, args) {
      const flight = findFlight(args.flightId);
      if (!flight) return { flight: null, seats: [] };
      const db = ctx.db<typeof schema>();
      const bookingRows = await db
        .select({ seats: schema.bookings.seats, status: schema.bookings.status })
        .from(schema.bookings)
        .where(eq(schema.bookings.flightId, flight.id));
      const booked = new Set<string>();
      for (const row of bookingRows) {
        if (row.status === "confirmed") {
          for (const s of JSON.parse(row.seats) as string[]) booked.add(s);
        }
      }
      const rnd = seeded(`seats-${flight.id}`);
      const seats = [];
      for (let row = 1; row <= ROWS; row++) {
        for (const col of COLS) {
          const id = `${row}${col}`;
          const occupied = rnd() < (cabinClassOf(row) === "first" ? 0.3 : 0.42);
          seats.push({
            id,
            row,
            col,
            cabinClass: cabinClassOf(row),
            price: seatPrice(flight, id),
            status: booked.has(id) ? ("booked" as const) : occupied ? ("occupied" as const) : ("free" as const),
          });
        }
      }
      return { flight, seats };
    },
  }),

  createBooking: defineAction({
    description: "Creates a confirmed booking for the chosen flight and seats after payment details are given, and returns the booking with its code.",
    request: z.object({
      flightId: z.string().min(4).max(40),
      seats: z.array(z.string().min(2).max(4)).min(1).max(9),
      passengerName: z.string().trim().min(2).max(80),
      passengerPhone: z.string().trim().min(6).max(20),
      passengerEmail: z.string().trim().email().max(120),
      payMethod: z.enum(["bkash", "nagad", "card"]),
      payAccount: z.string().trim().min(4).max(40),
    }),
    response: z.object({ booking: bookingSchema }),
    async handler(ctx, args) {
      const flight = findFlight(args.flightId);
      if (!flight) throw new Error("That flight is no longer available. Please search again.");
      const db = ctx.db<typeof schema>();
      const bookingRows = await db
        .select({ seats: schema.bookings.seats, status: schema.bookings.status })
        .from(schema.bookings)
        .where(eq(schema.bookings.flightId, flight.id));
      const taken = new Set<string>();
      for (const row of bookingRows) {
        if (row.status === "confirmed") {
          for (const s of JSON.parse(row.seats) as string[]) taken.add(s);
        }
      }
      const clash = args.seats.find((s) => taken.has(s));
      if (clash) throw new Error(`Seat ${clash} was just booked by someone else. Please pick another seat.`);
      const totalFare = args.seats.reduce((sum, s) => sum + seatPrice(flight, s), 0);
      const leadSeat = args.seats[0] ?? "";
      const cabinClass = cabinClassOf(Number.parseInt(leadSeat, 10) || 18);
      const code = `ASC-${(hashSeed(`${flight.id}-${args.seats.join(",")}-${Date.now()}`) % 0xffffff)
        .toString(16)
        .toUpperCase()
        .padStart(6, "0")}`;
      const from = airport(flight.fromCode);
      const to = airport(flight.toCode);
      const [inserted] = await db
        .insert(schema.bookings)
        .values({
          code,
          flightId: flight.id,
          flightNo: flight.flightNo,
          fromCode: flight.fromCode,
          fromCity: from.cityEn,
          toCode: flight.toCode,
          toCity: to.cityEn,
          date: flight.date,
          depart: flight.depart,
          arrive: flight.arrive,
          aircraft: flight.aircraft,
          cabinClass,
          seats: JSON.stringify([...args.seats].sort()),
          passengerName: args.passengerName,
          passengerPhone: args.passengerPhone,
          passengerEmail: args.passengerEmail,
          passengers: args.seats.length,
          totalFare,
          payMethod: args.payMethod,
          payAccount: args.payAccount,
        })
        .returning();
      if (!inserted) throw new Error("Booking could not be saved. Please try again.");
      ctx.invalidateQueries();
      return { booking: toBooking(inserted) };
    },
  }),

  listBookings: defineAction({
    description: "Lists all bookings made in this app, newest first, including cancelled ones.",
    request: z.object({}),
    response: z.object({ bookings: z.array(bookingSchema) }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.bookings).orderBy(desc(schema.bookings.id));
      return { bookings: rows.map(toBooking) };
    },
  }),

  cancelBooking: defineAction({
    description: "Cancels one booking by its code, freeing its seats; the booking stays listed as cancelled.",
    request: z.object({ code: z.string().min(4).max(20) }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.bookings).where(eq(schema.bookings.code, args.code));
      if (!row) throw new Error("No booking found with that code.");
      if (row.status === "cancelled") throw new Error("This booking is already cancelled.");
      await db
        .update(schema.bookings)
        .set({ status: "cancelled" })
        .where(eq(schema.bookings.code, args.code));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
