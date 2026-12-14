# Data Plan

## Context provenance
- `হ্যাঁ, হুবহু ওই রকম airline সাইট বানাও` (verbatim user request; the referenced video was described by the assistant in the parent conversation as an airline ticketing site where seats are picked from a 3D seat map and booked — that description defines the core flow: search → results → 3D seat map → booking)
- `Future airline ticketing, dark blue premium, flight search Dhaka routes, results, 3D cabin seat map select seats classes, passenger, payment bKash/Nagad/card, booking saved code, my bookings cancel, Bengali/English beautiful font, taka, dark/light, smooth scroll mobile, ensure scroll works in Muse iframe no storage crash` (parent-agent handoff refining the request; every item is a build requirement)
- Standing user preferences from memory applied: prices in taka (৳) with Latin digits, beautiful Bengali font, dark/light mode, professional complete feature set, bKash/Nagad payment options.

## Tested sources
### Google Fonts (Hind Siliguri + Outfit)
**Used by**: client theme.css @import (Bengali + Latin type)
**Test command**: `curl -sI 'https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;500;600;700&family=Outfit:wght@400;500;600;700;800&display=swap'`
**Sample output**: HTTP 200, Content-Type: text/css — both families available.
**Processing**: Hind Siliguri renders Bengali script beautifully; Outfit is the geometric Latin display face. Font stacks fall back to system fonts if the CDN is unreachable.

## Flight catalog (no external API)
Flight inventory is the fictional airline Ascenta's own schedule, generated deterministically in a server action from a fixed route table (Dhaka DAC ↔ Chattogram, Cox's Bazar, Sylhet, Rajshahi, Jessore, Barishal, Saidpur, plus international: Dubai, Doha, Singapore, Bangkok, Kuala Lumpur, London, New York, Kolkata, Delhi). Departure times, flight numbers, aircraft and ৳ fares are derived from a seeded hash of route+date so results are stable per date and never presented as a real airline's live data — Ascenta is the site's own brand. Seat occupancy per flight is likewise derived deterministically from the flight id, merged with seats actually booked in ctx.db so a booked seat can never be sold twice.

## Cabin 3D (edit 2026-12-11)
The seat step is a first-person three.js cabin (`client/src/CabinScene.tsx`): curved fuselage shell, sky windows, overhead bins, LED aisle strips, seatback screens, class curtains and EXIT signs. The viewer stands in the aisle, drags to look around, walks with hold-to-move on-screen buttons (or WASD/arrows after tapping the cabin), and taps a free seat to sit in it — sitting and booking selection are the same tap, wired to the existing `getSeatMap`/`createBooking` actions; a 2D seat-map toggle remains as fallback. Seat positions are derived from the server seat rows (extra pitch at class boundaries). The hero jet (`PlaneScene.tsx`) is unchanged.

## Realism pass (edit 2026-12-11, "আরো রিয়েল স্টিক চাই")
Cabin materials are now procedural canvas textures generated in `CabinScene.tsx` (no external assets): woven economy fabric and pebbled First/Business leather, both with dashed contrast stitching; flecked carpet and bordered aisle runner; panelled wall composite. Seats gained stitched top pads, seatbelts with metal buckles, hard back shells, bezelled IFE screens, folded tray tables with latches, seat pockets, winged headrests and two-sided armrests on metal legs. Lighting is shadow-casting (PCF soft shadows from a warm "sun through windows" directional plus cabin point lights) with clearcoat gloss on bins, trays and window glass. Windows show a layered sky with drifting clouds; rows 6–11 look out over a drawn wing with engine and Ascenta winglet, animated so the outside world slides past in flight. The hero jet gained individual lit windows, cockpit glazing, antennas, a flashing beacon and red/green wingtip strobes.

## Premium seats (edit 2026-12-11, "চেয়ার গুলো আরো প্রমিয়াম কর")
Seats in `CabinScene.tsx` now use a procedural diamond-quilted leather texture (`makeQuilted`: puffy diamond cells, button tufts, gold dashed stitching, sheen) in three distinct luxury finishes — First cognac-gold, Business royal purple, Economy deep blue — rendered as clearcoat/sheen physical materials. Every free seat gained a thicker wider cushion (First widest ×1.22, Business ×1.14, Economy ×1.06) with a plush top pad, raised side bolsters and gold piping; an angled padded leg rest (full in First, calf rest in Business, footrest in Economy); a soft pillow (gold-edged in First/Business) and a folded blanket with a gold fold band in class colours (First burgundy, Business deep purple, Economy navy); backrest side bolsters, a gold trim line and glowing gold badge, a wider winged headrest with gold trim, leather-padded armrests with gold inlay, and a gold buckle in First. Taken seats keep the plain grey fabric so free premium seats stand out. The 2D seat-map fallback in `App.tsx` mirrors the look: diamond-quilt gradients, gold rings, inset highlights and larger First/Business buttons with a headrest notch.

## Long-term data behavior
- **Refresh policy**: none — no external feed. Bookings are user records in ctx.db, read fresh on every My Bookings open.
- **Growth**: one bookings row per completed booking; cancelled bookings stay with status=cancelled.
- **Ordering**: bookings newest first.
- **Time semantics**: flight dates/times are the traveller-facing local schedule strings chosen in search; created_at is a server instant rendered viewer-local.

## Rejected approaches
- **Tried**: real flight-data APIs (Amadeus/Duffel style)
  **Why rejected**: no connector or credentials available in this build, and the brief is a branded demo airline (Ascenta); a deterministic own-catalog keeps every flow fully functional offline.
- **Tried**: localStorage for bookings and preferences
  **Why rejected**: the handoff explicitly demands no storage crash in the Muse iframe; bookings live in ctx.db and the only client storage (language/theme) is wrapped in try/catch with in-memory fallback.
