import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { PlaneScene } from "./PlaneScene";
import { CabinScene } from "./CabinScene";
import { STRINGS, type Lang, type Strings } from "./i18n";

const FIELDS = actionFields<typeof Actions>();

type Airport = ApiResponse<typeof api, "listAirports">["airports"][number];
type Flight = ApiResponse<typeof api, "searchFlights">["flights"][number];
type Seat = ApiResponse<typeof api, "getSeatMap">["seats"][number];
type Booking = ApiResponse<typeof api, "listBookings">["bookings"][number];
type CabinClass = Seat["cabinClass"];
type PayMethod = "bkash" | "nagad" | "card";

// Storage can throw inside sandboxed iframes — every access is guarded and
// falls back to in-memory defaults, so a blocked localStorage never
// crashes the page.
function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function safeSet(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* preference simply won't persist */
  }
}

function taka(n: number): string {
  return `৳${n.toLocaleString("en-IN")}`;
}

function durationLabel(min: number, lang: Lang): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return lang === "bn" ? `${h} ঘণ্টা ${m} মিনিট` : `${h}h ${m}m`;
}

function todayPlus(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const da = String(d.getDate()).padStart(2, "0");
  return `${y}-${mo}-${da}`;
}

function FlightIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z" />
    </svg>
  );
}

type Step = "search" | "seats" | "details" | "done";

export function App() {
  const [lang, setLang] = useState<Lang>(() => (safeGet("ascenta-lang") === "bn" ? "bn" : "en"));
  const [theme, setTheme] = useState<"dark" | "light">(() => (safeGet("ascenta-theme") === "light" ? "light" : "dark"));
  const t: Strings = STRINGS[lang];

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    safeSet("ascenta-theme", theme);
  }, [theme]);
  useEffect(() => {
    document.documentElement.dataset.lang = lang;
    document.documentElement.lang = lang === "bn" ? "bn" : "en";
    safeSet("ascenta-lang", lang);
  }, [lang]);

  const [tab, setTab] = useState<"book" | "bookings">("book");
  const [step, setStep] = useState<Step>("search");

  // ---------------------------------------------------------- search state
  const [from, setFrom] = useState("DAC");
  const [to, setTo] = useState("CXB");
  const [date, setDate] = useState(() => todayPlus(3));
  const [passengers, setPassengers] = useState(1);
  const [searchArgs, setSearchArgs] = useState<{ from: string; to: string; date: string; passengers: number } | null>(null);

  const airports = useQuery({ queryKey: ["airports"], queryFn: () => api.listAirports({}) });
  const airportByCode = useMemo(() => {
    const map = new Map<string, Airport>();
    for (const a of airports.data?.airports ?? []) map.set(a.code, a);
    return map;
  }, [airports.data]);
  const cityOf = (code: string) => {
    const a = airportByCode.get(code);
    if (!a) return code;
    return lang === "bn" ? a.cityBn : a.cityEn;
  };

  const results = useQuery({
    queryKey: ["flights", searchArgs],
    queryFn: () => api.searchFlights(searchArgs!),
    enabled: searchArgs !== null,
  });
  const resultsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (results.data) resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [results.data]);

  // ---------------------------------------------------------- seats state
  const [flight, setFlight] = useState<Flight | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const seatMap = useQuery({
    queryKey: ["seatmap", flight?.id],
    queryFn: () => api.getSeatMap({ flightId: flight!.id }),
    enabled: flight !== null && step === "seats",
  });
  const seatById = useMemo(() => {
    const map = new Map<string, Seat>();
    for (const s of seatMap.data?.seats ?? []) map.set(s.id, s);
    return map;
  }, [seatMap.data]);
  const selectedSeats = useMemo(
    () => [...selected].map((id) => seatById.get(id)).filter((s): s is Seat => Boolean(s)),
    [selected, seatById],
  );
  const totalFare = selectedSeats.reduce((sum, s) => sum + s.price, 0);

  const toggleSeat = (seat: Seat) => {
    if (seat.status !== "free") return;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(seat.id)) next.delete(seat.id);
      else if (next.size < (searchArgs?.passengers ?? 1)) next.add(seat.id);
      else {
        // At the passenger limit: swap the oldest pick for the new one.
        const first = next.values().next().value as string | undefined;
        if (first) next.delete(first);
        next.add(seat.id);
      }
      return next;
    });
  };

  // ---------------------------------------------------------- booking
  const queryClient = useQueryClient();
  const [confirmed, setConfirmed] = useState<Booking | null>(null);
  const [payError, setPayError] = useState("");
  const createBooking = useMutation({
    mutationFn: async (args: Parameters<typeof api.createBooking>[0]) => await api.createBooking(args),
    onSuccess: (data) => {
      setConfirmed(data.booking);
      setStep("done");
      setPayError("");
      void queryClient.invalidateQueries({ queryKey: ["bookings"] });
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : "";
      setPayError(message.includes("just booked") || message.includes("no longer available") ? t.seatTaken : t.genericError);
      if (message.includes("just booked")) {
        setStep("seats");
        setSelected(new Set());
        void queryClient.invalidateQueries({ queryKey: ["seatmap"] });
      }
    },
  });

  const bookings = useQuery({
    queryKey: ["bookings"],
    queryFn: () => api.listBookings({}),
    enabled: tab === "bookings",
  });
  const [cancelTarget, setCancelTarget] = useState<Booking | null>(null);
  const [cancelError, setCancelError] = useState("");
  const cancelBooking = useMutation({
    mutationFn: async (code: string) => await api.cancelBooking({ code }),
    onSuccess: () => {
      setCancelTarget(null);
      setCancelError("");
      void queryClient.invalidateQueries({ queryKey: ["bookings"] });
      void queryClient.invalidateQueries({ queryKey: ["seatmap"] });
    },
    onError: () => setCancelError(t.genericError),
  });

  const runSearch = (f: string, tt: string, d: string, p: number) => {
    setSearchArgs({ from: f, to: tt, date: d, passengers: p });
    setStep("search");
    setFlight(null);
    setSelected(new Set());
  };

  const pickFlight = (f: Flight) => {
    setFlight(f);
    setSelected(new Set());
    setStep("seats");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const resetFlow = () => {
    setStep("search");
    setFlight(null);
    setSelected(new Set());
    setConfirmed(null);
    setTab("book");
  };

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />

      {/* ---------------------------------------------------------- header */}
      <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--glass)] pt-safe backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-3">
          <span className="flex items-center gap-2">
            <span className="grid size-9 place-items-center rounded-xl bg-[var(--accent)] text-[var(--on-accent)]">
              <FlightIcon className="size-5 -rotate-45" />
            </span>
            <span className="leading-none">
              <span className="block text-lg font-extrabold tracking-[0.18em]">ASCENTA</span>
              <span className="block text-[11px] tracking-wide text-[var(--dim)]">{t.tagline}</span>
            </span>
          </span>
          <span className="flex-1" />
          <button
            type="button"
            aria-label={t.themeToggle}
            onClick={() => setTheme((v) => (v === "dark" ? "light" : "dark"))}
            className="grid size-10 place-items-center rounded-full border border-[var(--border)] text-[var(--text)]"
          >
            {theme === "dark" ? (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-5" aria-hidden="true">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="currentColor" className="size-5" aria-hidden="true">
                <path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z" />
              </svg>
            )}
          </button>
          <button
            type="button"
            onClick={() => setLang((v) => (v === "en" ? "bn" : "en"))}
            className="h-10 rounded-full border border-[var(--border)] px-3 text-sm font-semibold"
          >
            {t.langToggle}
          </button>
        </div>
        <nav className="mx-auto flex max-w-6xl gap-2 px-4 pb-3" aria-label="Ascenta">
          <button
            type="button"
            onClick={() => setTab("book")}
            className={`h-10 flex-1 rounded-full text-sm font-semibold transition ${tab === "book" ? "bg-[var(--accent)] text-[var(--on-accent)]" : "border border-[var(--border)] text-[var(--dim)]"}`}
          >
            {t.bookTab}
          </button>
          <button
            type="button"
            onClick={() => setTab("bookings")}
            className={`h-10 flex-1 rounded-full text-sm font-semibold transition ${tab === "bookings" ? "bg-[var(--accent)] text-[var(--on-accent)]" : "border border-[var(--border)] text-[var(--dim)]"}`}
          >
            {t.myBookings}
          </button>
        </nav>
      </header>

      {tab === "bookings" ? (
        <BookingsView
          t={t}
          lang={lang}
          bookings={bookings.data?.bookings ?? []}
          loading={bookings.isPending}
          error={bookings.isError}
          cityOf={cityOf}
          onCancel={(b) => {
            setCancelError("");
            setCancelTarget(b);
          }}
          onBook={resetFlow}
        />
      ) : step === "seats" && flight ? (
        <SeatStep
          t={t}
          lang={lang}
          flight={flight}
          cityOf={cityOf}
          seats={seatMap.data?.seats ?? []}
          loading={seatMap.isPending}
          selected={selected}
          selectedSeats={selectedSeats}
          totalFare={totalFare}
          passengers={searchArgs?.passengers ?? 1}
          onToggle={toggleSeat}
          onBack={() => setStep("search")}
          onContinue={() => setStep("details")}
        />
      ) : step === "details" && flight ? (
        <DetailsStep
          t={t}
          flight={flight}
          cityOf={cityOf}
          selectedSeats={selectedSeats}
          totalFare={totalFare}
          error={payError}
          paying={createBooking.isPending}
          onBack={() => setStep("seats")}
          onPay={(args) => createBooking.mutate({ flightId: flight.id, seats: [...selected], ...args })}
        />
      ) : step === "done" && confirmed ? (
        <Confirmation
          t={t}
          booking={confirmed}
          cityOf={cityOf}
          onViewBookings={() => setTab("bookings")}
          onBookAnother={resetFlow}
        />
      ) : (
        <main>
          {/* ------------------------------------------------------ hero */}
          <section className="relative overflow-hidden bg-[linear-gradient(180deg,var(--bg-deep),var(--bg))]">
            <div className="absolute inset-0 opacity-90">
              <PlaneScene />
            </div>
            <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,transparent_30%,var(--bg)_96%)]" />
            <div className="relative mx-auto max-w-6xl px-4 pb-10 pt-10 sm:pt-16">
              <h1 className="max-w-xl text-4xl font-extrabold leading-[1.08] sm:text-5xl">{t.heroTitle}</h1>
              <p className="mt-3 max-w-lg text-base text-[var(--dim)]">{t.heroSub}</p>

              <form
                className="rise-in mt-8 rounded-3xl border border-[var(--border)] bg-[var(--glass)] p-4 shadow-2xl backdrop-blur-xl sm:p-5"
                onSubmit={(e) => {
                  e.preventDefault();
                  runSearch(from, to, date, passengers);
                }}
              >
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_auto_1fr_1fr_1fr]">
                  <label className="block">
                    <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-[var(--dim)]">{t.from}</span>
                    <select
                      aria-label={t.from}
                      value={from}
                      onChange={(e) => {
                        const v = e.target.value;
                        setFrom(v);
                        if (v === to) setTo(from);
                      }}
                      className="h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-base font-semibold"
                    >
                      {(airports.data?.airports ?? []).map((a) => (
                        <option key={a.code} value={a.code}>
                          {lang === "bn" ? a.cityBn : a.cityEn} ({a.code})
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="hidden items-end justify-center pb-1 lg:flex">
                    <button
                      type="button"
                      aria-label={t.swap}
                      onClick={() => {
                        setFrom(to);
                        setTo(from);
                      }}
                      className="grid size-10 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--accent)]"
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-5" aria-hidden="true">
                        <path d="M8 3 4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4" />
                      </svg>
                    </button>
                  </div>
                  <label className="block">
                    <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-[var(--dim)]">{t.to}</span>
                    <select
                      aria-label={t.to}
                      value={to}
                      onChange={(e) => {
                        const v = e.target.value;
                        setTo(v);
                        if (v === from) setFrom(to);
                      }}
                      className="h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-base font-semibold"
                    >
                      {(airports.data?.airports ?? []).map((a) => (
                        <option key={a.code} value={a.code}>
                          {lang === "bn" ? a.cityBn : a.cityEn} ({a.code})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-[var(--dim)]">{t.date}</span>
                    <input
                      type="date"
                      aria-label={t.date}
                      value={date}
                      min={todayPlus(0)}
                      onChange={(e) => setDate(e.target.value)}
                      className="h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-base font-semibold"
                    />
                  </label>
                  <div>
                    <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-[var(--dim)]">{t.passengers}</span>
                    <div className="flex h-12 items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2">
                      <button
                        type="button"
                        aria-label="Remove one passenger"
                        onClick={() => setPassengers((p) => Math.max(1, p - 1))}
                        className="grid size-9 place-items-center rounded-lg text-lg font-bold text-[var(--accent)]"
                      >
                        −
                      </button>
                      <span className="text-base font-bold">{passengers}</span>
                      <button
                        type="button"
                        aria-label="Add one passenger"
                        onClick={() => setPassengers((p) => Math.min(9, p + 1))}
                        className="grid size-9 place-items-center rounded-lg text-lg font-bold text-[var(--accent)]"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
                <button
                  type="submit"
                  className="mt-4 flex h-13 w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent-2)] px-6 py-3.5 text-base font-extrabold text-[#231300] transition hover:brightness-110"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className="size-5" aria-hidden="true">
                    <circle cx="11" cy="11" r="7" />
                    <path d="m20 20-3.8-3.8" />
                  </svg>
                  {t.search}
                </button>
              </form>
            </div>
          </section>

          {/* ------------------------------------------------------ results */}
          {searchArgs && (
            <section ref={resultsRef} className="mx-auto max-w-6xl scroll-mt-32 px-4 py-8">
              <h2 className="text-2xl font-extrabold">
                {cityOf(searchArgs.from)} → {cityOf(searchArgs.to)}
              </h2>
              <p className="mt-1 text-sm text-[var(--dim)]">
                {searchArgs.date} · {searchArgs.passengers} × {t.passengers}
              </p>
              {results.isPending && <p className="mt-6 text-[var(--dim)]">…</p>}
              {results.data && results.data.flights.length === 0 && <p className="mt-6 text-[var(--dim)]">{t.noFlights}</p>}
              <div className="mt-5 grid gap-4">
                {(results.data?.flights ?? []).map((f) => (
                  <article
                    key={f.id}
                    className="rise-in rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
                  >
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                      <div className="min-w-28">
                        <p className="text-sm font-bold text-[var(--accent)]">{f.flightNo}</p>
                        <p className="text-xs text-[var(--dim)]">{f.aircraft}</p>
                      </div>
                      <div className="flex flex-1 items-center gap-3">
                        <div>
                          <p className="text-2xl font-extrabold leading-none">{f.depart}</p>
                          <p className="mt-1 text-xs font-semibold text-[var(--dim)]">{f.fromCode}</p>
                        </div>
                        <div className="relative mx-1 flex-1">
                          <div className="border-t-2 border-dashed border-[var(--faint)]" />
                          <FlightIcon className="absolute left-1/2 top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rotate-45 text-[var(--accent)]" />
                          <p className="mt-1.5 text-center text-[11px] text-[var(--dim)]">
                            {durationLabel(f.durationMin, lang)} · {f.stops === 0 ? t.nonstop : t.stop1}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-2xl font-extrabold leading-none">{f.arrive}</p>
                          <p className="mt-1 text-xs font-semibold text-[var(--dim)]">{f.toCode}</p>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-xs text-[var(--dim)]">{t.fromFare}</p>
                        <p className="text-2xl font-extrabold text-[var(--accent-2)]">{taka(f.fares.economy)}</p>
                        <p className="text-[11px] text-[var(--dim)]">
                          {f.seatsLeft} {t.seatsLeft}
                        </p>
                      </div>
                    </div>
                    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3 text-xs">
                      <span className="rounded-full bg-[var(--surface-2)] px-2.5 py-1 font-semibold">
                        {t.economy} {taka(f.fares.economy)}
                      </span>
                      <span className="rounded-full bg-[var(--surface-2)] px-2.5 py-1 font-semibold">
                        {t.business} {taka(f.fares.business)}
                      </span>
                      <span className="rounded-full bg-[var(--surface-2)] px-2.5 py-1 font-semibold">
                        {t.first} {taka(f.fares.first)}
                      </span>
                      <span className="flex-1" />
                      <button
                        type="button"
                        onClick={() => pickFlight(f)}
                        className="h-10 rounded-full bg-[var(--accent)] px-5 text-sm font-bold text-[var(--on-accent)]"
                      >
                        {t.selectFlight}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}

          {/* ------------------------------------------------------ popular */}
          <section className="mx-auto max-w-6xl px-4 py-8">
            <h2 className="text-2xl font-extrabold">{t.popularTitle}</h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { to: "CXB", fare: 4800 },
                { to: "CGP", fare: 4200 },
                { to: "ZYL", fare: 3900 },
                { to: "DXB", fare: 38500 },
                { to: "BKK", fare: 18900 },
                { to: "SIN", fare: 28900 },
                { to: "KUL", fare: 22400 },
                { to: "CCU", fare: 6900 },
              ].map((r) => (
                <button
                  key={r.to}
                  type="button"
                  onClick={() => {
                    setFrom("DAC");
                    setTo(r.to);
                    runSearch("DAC", r.to, date, passengers);
                  }}
                  className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-left transition hover:border-[var(--accent)]"
                >
                  <p className="text-sm text-[var(--dim)]">DAC → {r.to}</p>
                  <p className="mt-0.5 text-lg font-extrabold">{cityOf(r.to)}</p>
                  <p className="mt-1 text-sm font-bold text-[var(--accent-2)]">
                    {t.fromFare} {taka(r.fare)}
                  </p>
                </button>
              ))}
            </div>
          </section>

          {/* ------------------------------------------------------ why */}
          <section className="mx-auto max-w-6xl px-4 pb-10">
            <h2 className="text-2xl font-extrabold">{t.whyTitle}</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              {[
                { title: t.why1Title, body: t.why1 },
                { title: t.why2Title, body: t.why2 },
                { title: t.why3Title, body: t.why3 },
              ].map((w) => (
                <div key={w.title} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
                  <FlightIcon className="size-6 -rotate-45 text-[var(--accent)]" />
                  <h3 className="mt-3 text-lg font-bold">{w.title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{w.body}</p>
                </div>
              ))}
            </div>
            <p className="mt-10 border-t border-[var(--border)] pt-5 text-center text-xs text-[var(--faint)]">{t.footer}</p>
          </section>
        </main>
      )}

      {/* ---------------------------------------------------------- cancel dialog */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 grid place-items-end bg-black/60 p-0 sm:place-items-center sm:p-4" role="dialog" aria-modal="true" aria-label={t.cancel}>
          <div className="w-full max-w-md rounded-t-3xl bg-[var(--surface)] p-5 pb-safe sm:rounded-3xl">
            <h3 className="text-lg font-extrabold">{t.cancel}</h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
              {cancelTarget.flightNo} · {cancelTarget.fromCode} → {cancelTarget.toCode} · {cancelTarget.date}
            </p>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{t.cancelConfirm}</p>
            {cancelError && (
              <p role="alert" className="mt-2 text-sm text-[var(--danger)]">
                {cancelError}
              </p>
            )}
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="h-12 rounded-full border border-[var(--border)] font-bold"
              >
                {t.keep}
              </button>
              <button
                type="button"
                disabled={cancelBooking.isPending}
                onClick={() => cancelBooking.mutate(cancelTarget.code)}
                className="h-12 rounded-full bg-[var(--danger)] font-bold text-white disabled:opacity-60"
              >
                {t.cancelYes}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------ seat step

const CLASS_STYLES: Record<CabinClass, { seat: string; glow: string; size: string }> = {
  first: {
    // Quilted cognac-gold leather with diamond stitching + gold ring.
    seat: "bg-[repeating-linear-gradient(45deg,rgba(255,255,255,0.14)_0_2px,transparent_2px_9px),repeating-linear-gradient(-45deg,rgba(0,0,0,0.16)_0_2px,transparent_2px_9px),linear-gradient(180deg,#c98a2e,#8a5a12)] text-[#fff7e0] ring-2 ring-[#ffd766] inset-shadow-[0_2px_6px_rgba(255,255,255,0.45),0_-6px_10px_rgba(0,0,0,0.35)]",
    glow: "shadow-[0_0_18px_rgba(246,196,83,0.7),0_6px_14px_rgba(0,0,0,0.45)]",
    size: "h-14 w-12 sm:h-16 sm:w-14",
  },
  business: {
    // Quilted royal-purple leather.
    seat: "bg-[repeating-linear-gradient(45deg,rgba(255,255,255,0.12)_0_2px,transparent_2px_9px),repeating-linear-gradient(-45deg,rgba(0,0,0,0.18)_0_2px,transparent_2px_9px),linear-gradient(180deg,#5b3ea8,#2e1a5e)] text-white ring-1 ring-[#d4af37]/80 inset-shadow-[0_2px_6px_rgba(255,255,255,0.35),0_-6px_10px_rgba(0,0,0,0.4)]",
    glow: "shadow-[0_0_16px_rgba(124,92,240,0.6),0_6px_14px_rgba(0,0,0,0.4)]",
    size: "h-12 w-10 sm:h-14 sm:w-12",
  },
  economy: {
    // Quilted deep-blue leather.
    seat: "bg-[repeating-linear-gradient(45deg,rgba(255,255,255,0.10)_0_2px,transparent_2px_8px),repeating-linear-gradient(-45deg,rgba(0,0,0,0.16)_0_2px,transparent_2px_8px),linear-gradient(180deg,#1d6fb8,#0b3d6e)] text-white ring-1 ring-[#d4af37]/50 inset-shadow-[0_2px_5px_rgba(255,255,255,0.3),0_-5px_9px_rgba(0,0,0,0.35)]",
    glow: "shadow-[0_0_13px_rgba(56,189,248,0.5),0_5px_12px_rgba(0,0,0,0.35)]",
    size: "h-11 w-9 sm:h-12 sm:w-11",
  },
};

function SeatStep(props: {
  t: Strings;
  lang: Lang;
  flight: Flight;
  cityOf: (code: string) => string;
  seats: Seat[];
  loading: boolean;
  selected: Set<string>;
  selectedSeats: Seat[];
  totalFare: number;
  passengers: number;
  onToggle: (seat: Seat) => void;
  onBack: () => void;
  onContinue: () => void;
}) {
  const { t, flight } = props;
  const [seatedId, setSeatedId] = useState<string | null>(null);
  const [showGrid, setShowGrid] = useState(false);
  const [hint, setHint] = useState("");
  useEffect(() => {
    setSeatedId(null);
  }, [flight.id]);

  const rows = useMemo(() => {
    const byRow = new Map<number, Seat[]>();
    for (const s of props.seats) {
      const list = byRow.get(s.row) ?? [];
      list.push(s);
      byRow.set(s.row, list);
    }
    return [...byRow.entries()].sort((a, b) => a[0] - b[0]);
  }, [props.seats]);

  const className = (cls: CabinClass) => (cls === "first" ? t.first : cls === "business" ? t.business : t.economy);
  const firstSelected = props.selectedSeats[0];

  const renderSeat = (seat: Seat) => {
    const isSel = props.selected.has(seat.id);
    const taken = seat.status !== "free";
    return (
      <button
        key={seat.id}
        type="button"
        disabled={taken}
        aria-label={`${t.seats} ${seat.id} — ${className(seat.cabinClass)} — ${taken ? t.occupied : isSel ? t.selected : t.free} — ${taka(seat.price)}`}
        aria-pressed={isSel}
        onClick={() => {
          props.onToggle(seat);
          if (isSel) setSeatedId(null);
        }}
        className={`relative grid ${CLASS_STYLES[seat.cabinClass].size} place-items-center rounded-t-2xl rounded-b-lg text-[11px] font-extrabold transition sm:text-xs ${
          taken
            ? "cursor-not-allowed bg-[#232f4d] text-[#5f6f96]"
            : isSel
              ? "bg-[var(--accent-2)] text-[#231300] shadow-[0_0_16px_rgba(255,176,32,0.8)] ring-2 ring-white/70"
              : `${CLASS_STYLES[seat.cabinClass].seat} ${CLASS_STYLES[seat.cabinClass].glow} hover:brightness-125`
        }`}
      >
        <span className={`absolute inset-x-2 top-1 h-2 rounded-full ${taken ? "bg-[#141d33]" : "bg-white/35"}`} aria-hidden="true" />
        {seat.id}
        <span className={`absolute inset-x-1 bottom-1 h-1.5 rounded-full ${taken ? "bg-[#141d33]" : "bg-black/30 ring-1 ring-[#ffd766]/40"}`} />
      </button>
    );
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <button type="button" onClick={props.onBack} className="h-10 rounded-full border border-[var(--border)] px-4 text-sm font-bold">
        ← {t.back}
      </button>
      <h2 className="mt-4 text-3xl font-extrabold">{t.cabinTitle}</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        {flight.flightNo} · {props.cityOf(flight.fromCode)} → {props.cityOf(flight.toCode)} · {flight.date} · {flight.depart}–{flight.arrive} · {flight.aircraft}
      </p>
      <p className="mt-1 max-w-2xl text-sm leading-relaxed text-[var(--dim)]">{t.cabinSub}</p>

      {/* legend */}
      <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs font-semibold">
        <span className="flex items-center gap-1.5"><span className="inline-block size-3.5 rounded bg-[#38bdf8]" /> {t.economy}</span>
        <span className="flex items-center gap-1.5"><span className="inline-block size-3.5 rounded bg-[#7c5cf0]" /> {t.business}</span>
        <span className="flex items-center gap-1.5"><span className="inline-block size-3.5 rounded bg-[#f6c453]" /> {t.first}</span>
        <span className="flex items-center gap-1.5"><span className="inline-block size-3.5 rounded bg-[var(--accent-2)] ring-2 ring-white/60" /> {t.selected}</span>
        <span className="flex items-center gap-1.5"><span className="inline-block size-3.5 rounded bg-[#3c4a6b]" /> {t.occupied}</span>
      </div>

      {/* first-person 3D cabin */}
      {props.loading ? (
        <p className="mt-10 text-[var(--dim)]">…</p>
      ) : (
        <div className="mt-4 h-[68vh] min-h-[440px] overflow-hidden rounded-[2rem] border border-[var(--border)] shadow-2xl">
          <CabinScene
            seats={props.seats}
            selected={props.selected}
            seatedId={seatedId}
            onSit={setSeatedId}
            onToggle={props.onToggle}
            t={t}
            routeLabel={`${flight.fromCode} → ${flight.toCode}`}
            flightNo={flight.flightNo}
          />
        </div>
      )}

      {/* 2D seat map fallback / quick picker */}
      <button
        type="button"
        aria-expanded={showGrid}
        onClick={() => setShowGrid((v) => !v)}
        className="mt-4 h-11 w-full rounded-full border border-[var(--border)] text-sm font-bold text-[var(--dim)]"
      >
        {t.seatMapToggle} {showGrid ? "▲" : "▼"}
      </button>
      {showGrid && (
        <div className="mt-3 overflow-x-auto rounded-[2rem] border border-[var(--border)] bg-[var(--surface)] px-3 py-4">
          <div className="mx-auto w-fit">
            <div className="mx-auto mb-2 h-10 w-44 rounded-t-full border-x-2 border-t-2 border-[var(--border)] bg-[var(--glass)] sm:w-56">
              <p className="pt-3 text-center text-[10px] font-bold tracking-[0.35em] text-[var(--faint)]">ASCENTA</p>
            </div>
            {rows.map(([rowNo, rowSeats]) => {
              const cls = rowSeats[0]?.cabinClass ?? "economy";
              const left = rowSeats.filter((s) => "ABC".includes(s.col));
              const right = rowSeats.filter((s) => "DEF".includes(s.col));
              return (
                <div key={rowNo}>
                  {(rowNo === 1 || rowNo === 3 || rowNo === 6) && (
                    <p className="mb-1.5 mt-2 text-center text-[10px] font-bold uppercase tracking-[0.25em] text-[var(--faint)]">
                      {className(cls)}
                    </p>
                  )}
                  <div className="mb-1.5 flex items-center justify-center gap-1.5 sm:gap-2">
                    <span className="w-5 text-right text-[10px] font-bold text-[var(--faint)]">{rowNo}</span>
                    <span className="flex gap-1.5 sm:gap-2">{left.map(renderSeat)}</span>
                    <span className="w-6 sm:w-8" />
                    <span className="flex gap-1.5 sm:gap-2">{right.map(renderSeat)}</span>
                    <span className="w-5 text-[10px] font-bold text-[var(--faint)]">{rowNo}</span>
                  </div>
                  {(rowNo === 5 || rowNo === 12) && (
                    <p className="my-1 flex items-center gap-2 text-[9px] font-bold tracking-[0.3em] text-[var(--danger)]">
                      <span className="h-px flex-1 bg-[var(--danger)]/40" /> EXIT <span className="h-px flex-1 bg-[var(--danger)]/40" />
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* selection summary */}
      <div className="sticky bottom-3 z-30 mt-5 rounded-3xl border border-[var(--border)] bg-[var(--glass)] p-4 shadow-2xl backdrop-blur-xl pb-safe">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <p className="text-sm font-semibold">
            {t.yourSeats}:{" "}
            <span className="font-extrabold text-[var(--accent)]">
              {props.selectedSeats.length ? props.selectedSeats.map((s) => s.id).join(", ") : "—"}
            </span>
            <span className="text-[var(--dim)]"> ({props.selectedSeats.length}/{props.passengers})</span>
          </p>
          <span className="flex-1" />
          <p className="text-sm">
            {t.total}: <span className="text-xl font-extrabold text-[var(--accent-2)]">{taka(props.totalFare)}</span>
          </p>
        </div>
        {hint && (
          <p role="alert" className="mt-2 text-sm text-[var(--danger)]">
            {hint}
          </p>
        )}
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {firstSelected && seatedId !== firstSelected.id ? (
            <button
              type="button"
              onClick={() => setSeatedId(firstSelected.id)}
              className="h-12 rounded-2xl border-2 border-[var(--accent)] text-base font-extrabold text-[var(--accent)]"
            >
              {t.sitIn} {firstSelected.id}
            </button>
          ) : (
            <span className="hidden sm:block" />
          )}
          <button
            type="button"
            onClick={() => {
              if (props.selectedSeats.length === 0) {
                setHint(t.pickSeatsFirst);
                return;
              }
              setHint("");
              props.onContinue();
            }}
            className="h-12 rounded-2xl bg-[var(--accent)] text-base font-extrabold text-[var(--on-accent)]"
          >
            {t.continueBtn}
          </button>
        </div>
      </div>
    </main>
  );
}

// ------------------------------------------------------------ details step

function DetailsStep(props: {
  t: Strings;
  flight: Flight;
  cityOf: (code: string) => string;
  selectedSeats: Seat[];
  totalFare: number;
  error: string;
  paying: boolean;
  onBack: () => void;
  onPay: (args: { passengerName: string; passengerPhone: string; passengerEmail: string; payMethod: PayMethod; payAccount: string }) => void;
}) {
  const { t } = props;
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [method, setMethod] = useState<PayMethod>("bkash");
  const [account, setAccount] = useState("");
  const [formError, setFormError] = useState("");
  const [processing, setProcessing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const accountLabel = method === "bkash" ? t.payAccountBkash : method === "nagad" ? t.payAccountNagad : t.payAccountCard;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const digits = account.replace(/\D/g, "");
    const valid =
      name.trim().length >= 2 &&
      phone.replace(/\D/g, "").length >= 11 &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) &&
      (method === "card" ? digits.length >= 12 : digits.length >= 11);
    if (!valid) {
      setFormError(t.formError);
      return;
    }
    setFormError("");
    setProcessing(true);
    // Simulated gateway step: the booking action is the real commit.
    timer.current = setTimeout(() => {
      setProcessing(false);
      props.onPay({
        passengerName: name.trim(),
        passengerPhone: phone.trim(),
        passengerEmail: email.trim(),
        payMethod: method,
        payAccount: account.trim(),
      });
    }, 1200);
  };

  const busy = processing || props.paying;

  return (
    <main className="mx-auto max-w-3xl px-4 py-6">
      <button type="button" onClick={props.onBack} className="h-10 rounded-full border border-[var(--border)] px-4 text-sm font-bold">
        ← {t.back}
      </button>
      <h2 className="mt-4 text-3xl font-extrabold">{t.passengerTitle}</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        {props.flight.flightNo} · {props.cityOf(props.flight.fromCode)} → {props.cityOf(props.flight.toCode)} · {props.flight.date} · {props.flight.depart}
      </p>
      <p className="mt-1 text-sm text-[var(--dim)]">
        {t.seats}: <span className="font-bold text-[var(--text)]">{props.selectedSeats.map((s) => s.id).join(", ")}</span> · {t.total}:{" "}
        <span className="font-extrabold text-[var(--accent-2)]">{taka(props.totalFare)}</span>
      </p>

      <form onSubmit={submit} className="mt-5 grid gap-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <label className="block">
          <span className="mb-1 block text-sm font-semibold">{t.fullName}</span>
          <input
            {...FIELDS.createBooking.passengerName}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
            className="h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 text-base"
          />
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">{t.phone}</span>
            <input
              {...FIELDS.createBooking.passengerPhone}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              inputMode="tel"
              autoComplete="tel"
              placeholder="01XXXXXXXXX"
              className="h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 text-base"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">{t.email}</span>
            <input
              {...FIELDS.createBooking.passengerEmail}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              inputMode="email"
              autoComplete="email"
              placeholder="you@example.com"
              className="h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 text-base"
            />
          </label>
        </div>

        <fieldset>
          <legend className="mb-2 text-sm font-semibold">{t.payMethod}</legend>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={t.payMethod}>
            {(
              [
                { id: "bkash", label: t.bkash, brand: "#e2136e" },
                { id: "nagad", label: t.nagad, brand: "#f6921e" },
                { id: "card", label: t.card, brand: "#38bdf8" },
              ] as { id: PayMethod; label: string; brand: string }[]
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={method === m.id}
                onClick={() => setMethod(m.id)}
                className={`h-14 rounded-2xl border-2 font-extrabold transition ${method === m.id ? "text-white" : "border-[var(--border)] text-[var(--dim)]"}`}
                style={method === m.id ? { background: m.brand, borderColor: m.brand } : undefined}
              >
                {m.label}
              </button>
            ))}
          </div>
        </fieldset>

        <label className="block">
          <span className="mb-1 block text-sm font-semibold">{accountLabel}</span>
          <input
            {...FIELDS.createBooking.payAccount}
            value={account}
            onChange={(e) => setAccount(e.target.value)}
            inputMode={method === "card" ? "numeric" : "tel"}
            placeholder={method === "card" ? "1234 5678 9012 3456" : "01XXXXXXXXX"}
            className="h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 text-base tracking-wider"
          />
        </label>

        {(formError || props.error) && (
          <p role="alert" className="text-sm font-semibold text-[var(--danger)]">
            {formError || props.error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="h-13 rounded-2xl bg-[var(--accent-2)] py-3.5 text-base font-extrabold text-[#231300] disabled:opacity-60"
        >
          {busy ? t.paying : `${t.payNow} · ${taka(props.totalFare)}`}
        </button>
      </form>
    </main>
  );
}

// ------------------------------------------------------------ confirmation

function Confirmation(props: {
  t: Strings;
  booking: Booking;
  cityOf: (code: string) => string;
  onViewBookings: () => void;
  onBookAnother: () => void;
}) {
  const { t, booking: b } = props;
  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <div className="rise-in rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
        <span className="mx-auto grid size-16 place-items-center rounded-full bg-[var(--ok)]/15 text-[var(--ok)]">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="size-8" aria-hidden="true">
            <path d="M20 6 9 17l-5-5" />
          </svg>
        </span>
        <h2 className="mt-4 text-3xl font-extrabold">{t.confirmedTitle}</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">{t.confirmedSub}</p>
        <p className="mt-5 text-xs font-semibold uppercase tracking-[0.25em] text-[var(--dim)]">{t.bookingCode}</p>
        <p className="mt-1 text-4xl font-extrabold tracking-[0.12em] text-[var(--accent)]">{b.code}</p>

        <dl className="mx-auto mt-6 grid max-w-md grid-cols-2 gap-x-4 gap-y-3 text-left text-sm">
          <div>
            <dt className="text-[var(--dim)]">{b.flightNo}</dt>
            <dd className="font-bold">
              {props.cityOf(b.fromCode)} ({b.fromCode}) → {props.cityOf(b.toCode)} ({b.toCode})
            </dd>
          </div>
          <div>
            <dt className="text-[var(--dim)]">{b.date}</dt>
            <dd className="font-bold">
              {b.depart} – {b.arrive}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--dim)]">{t.seats}</dt>
            <dd className="font-bold">{b.seats.join(", ")}</dd>
          </div>
          <div>
            <dt className="text-[var(--dim)]">{t.farePaid}</dt>
            <dd className="font-bold text-[var(--accent-2)]">{taka(b.totalFare)}</dd>
          </div>
          <div className="col-span-2">
            <dt className="text-[var(--dim)]">{t.passenger}</dt>
            <dd className="font-bold">{b.passengerName}</dd>
          </div>
        </dl>

        <div className="mt-7 grid gap-3 sm:grid-cols-2">
          <button type="button" onClick={props.onViewBookings} className="h-12 rounded-full bg-[var(--accent)] font-extrabold text-[var(--on-accent)]">
            {t.viewBookings}
          </button>
          <button type="button" onClick={props.onBookAnother} className="h-12 rounded-full border border-[var(--border)] font-bold">
            {t.bookAnother}
          </button>
        </div>
      </div>
    </main>
  );
}

// ------------------------------------------------------------ bookings

function BookingsView(props: {
  t: Strings;
  lang: Lang;
  bookings: Booking[];
  loading: boolean;
  error: boolean;
  cityOf: (code: string) => string;
  onCancel: (b: Booking) => void;
  onBook: () => void;
}) {
  const { t } = props;
  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <h2 className="text-3xl font-extrabold">{t.myBookings}</h2>
      {props.loading && <p className="mt-6 text-[var(--dim)]">…</p>}
      {props.error && <p className="mt-6 text-[var(--danger)]">{t.genericError}</p>}
      {!props.loading && props.bookings.length === 0 && (
        <div className="mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
          <p className="text-[var(--dim)]">{t.noBookings}</p>
          <button type="button" onClick={props.onBook} className="mt-4 h-11 rounded-full bg-[var(--accent)] px-6 font-bold text-[var(--on-accent)]">
            {t.bookTab}
          </button>
        </div>
      )}
      <div className="mt-5 grid gap-4">
        {props.bookings.map((b) => (
          <article key={b.id} className={`rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 ${b.status === "cancelled" ? "opacity-60" : ""}`}>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <p className="text-xl font-extrabold tracking-wider text-[var(--accent)]">{b.code}</p>
              <span
                className={`rounded-full px-2.5 py-1 text-xs font-bold ${b.status === "confirmed" ? "bg-[var(--ok)]/15 text-[var(--ok)]" : "bg-[var(--danger)]/15 text-[var(--danger)]"}`}
              >
                {b.status === "confirmed" ? t.confirmed : t.cancelled}
              </span>
              <span className="flex-1" />
              <p className="text-lg font-extrabold text-[var(--accent-2)]">{taka(b.totalFare)}</p>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
              <p className="font-bold">
                {props.cityOf(b.fromCode)} ({b.fromCode}) → {props.cityOf(b.toCode)} ({b.toCode})
              </p>
              <p className="text-[var(--dim)]">
                {b.flightNo} · {b.date} · {b.depart}–{b.arrive}
              </p>
              <p className="text-[var(--dim)]">
                {t.seats}: <span className="font-bold text-[var(--text)]">{b.seats.join(", ")}</span>
              </p>
              <p className="text-[var(--dim)]">
                {t.passenger}: <span className="font-bold text-[var(--text)]">{b.passengerName}</span>
              </p>
              <p className="text-[var(--dim)]">
                {b.payMethod === "bkash" ? t.bkash : b.payMethod === "nagad" ? t.nagad : t.card} · {b.aircraft}
              </p>
            </div>
            {b.status === "confirmed" && (
              <div className="mt-4 border-t border-[var(--border)] pt-3 text-right">
                <button
                  type="button"
                  onClick={() => props.onCancel(b)}
                  className="h-10 rounded-full border border-[var(--danger)] px-5 text-sm font-bold text-[var(--danger)]"
                >
                  {t.cancel}
                </button>
              </div>
            )}
          </article>
        ))}
      </div>
    </main>
  );
}
