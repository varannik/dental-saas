# ADR 0014: Baby blue glass, a menu on the left, and a drawn assistant

- Status: Accepted
- Date: 2026-12-29
- Replaces: ADR 0009

## Context

The product owner rejected the first look of the app and approved a new design system: baby blue as the main colour, frosted glass cards over a gradient, a menu that opens to text or closes to icons, and a glass sphere as the assistant. After seeing it, the owner moved the menu from the right to the left, and the assistant from a bar at the bottom to the top right, with its panel shown only on request.

## Decision

1. **Names, not colours.** `apps/web/src/app/globals.css` holds the whole system: `card`, `card-up`, `well`, `btn-main`, `btn-quiet`, `btn-final` and the `tag-*` labels. Pages use these names, so a change there reaches every screen.
2. **Text is dark ink.** Baby blue is light, so white text on it would be too faint. Normal text keeps at least 4.5:1 on the glass.
3. **Dark blue means "writes to the record for good"**: saving a 3D review, signing a visit, confirming a voice command. Nothing else uses it.
4. **X-rays lie on plain black.** Tinted glass over the picture could change what a dentist sees.
5. **One blur per card.** Rows inside a card are half-transparent but do not blur, which keeps scrolling smooth. With "reduce transparency" on, the glass becomes solid.
6. **The menu** is on the left and remembers open or closed on the device. Closed, its text stays for screen readers and as a tooltip. On a phone it is a bar at the bottom. Activity opens from it, beside the page or above it, and never covers the patient's alerts.
7. **The assistant is drawn by one shader** (`apps/web/src/lib/assistant-orb.ts`): no library, no licensed file, no `eval`. Spline's player, its frame and its exception in the content security policy are gone. Its states are ready, listening, thinking, done and attention. It mirrors the words beside it, is hidden from screen readers, and stands still with "reduce motion" on. Without WebGL a still picture shows.
8. **The assistant opens on request.** The sphere stays at the top right. Clicking it, or holding the space bar, opens a panel on the right with the conversation and starts listening, so listening is never hidden. One panel shows at a time. Below 1024 px the panel covers only the lower part of the screen, so the patient's alerts stay in view.
9. **A click listens until a pause** of 1.5 s, for 8 s when nothing is said, and never for more than a minute. Closing the panel turns the microphone off.
10. **The sphere moves with the real voice.** Its size, waves and glow follow the microphone level on every drawn frame, and only while listening. A meter shows the same level for people who turned motion off.
11. **The conversation is not stored.** It lives in the browser tab and is cleared for another patient and at sign-out, so one patient's words never stand beside another's record.
12. **A screen of work fits a laptop.** With a mouse, spacing, buttons and text are about a fifth smaller (`globals.css`); touch screens keep the large targets. The open patient and their allergies are in the bar at the top, always in sight. The 3D model takes the height that is left in the window, and long lists scroll in their own card. A session is still longer than one screen.
13. **The font is Figtree**, shipped with the app. Its licence, OFL-1.1, joins the approved list.

## Consequences

- There is no dark theme.
- The contrast was calculated for the main colour pairs, not measured on every screen.
