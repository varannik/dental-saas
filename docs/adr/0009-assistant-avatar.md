# ADR 0009: The assistant's face (Lumina)

- Status: Replaced by [ADR 0014](0014-glass-design-system.md)
- Date: 2026-10-11

## Context

The product owner wants Lumina, a 3D assistant character designed in Spline and bought on Envato Elements, as the live face of the voice assistant, looking exactly as in Spline's preview. Spline's scene format plays only in Spline's player. An earlier plan (GLB export rendered with three.js) was dropped: the GLB loses Spline's materials (the iridescent glass), the halo's motion and the particles, so it could only approximate the design.

## Decision

1. **Spline's own player, self-hosted.** The scene is exported as code (`lumina.splinecode`, 85 KB) and played by `@splinetool/runtime`. Tested with every outside request blocked: it renders exactly, and contacts no Spline server. Its only outside requests are Google Fonts for the scene's text, which is hidden; the frame answers those locally.
2. **Licences.** The player has no open-source licence; it is covered by the clinic's paid Spline plan and listed by name under `commercial` in the licence allow-list, with this reason. The scene is an Envato Elements asset covered by the owner's subscription. Because the repository is public, the scene and model files are git-ignored and supplied to each deployment privately. The player is copied into `public/assistant/runtime/` on each dev and build run (also ignored).
3. **Isolated in its own frame.** The player needs `eval`. The app's content security policy never allows `eval` in production; only `/assistant/frame.html` does, and that page may contact no server but its own. The app sends it the expression to show by `postMessage`, and both sides check the origin. The player is not in the app's bundles (shared first load stays at 103 KB).
4. **A content security policy for the whole app** (spec section L): connections only to itself and the API, no outside scripts, fonts or frames.
5. **A mirror, not a messenger.** Lumina shows what the voice bar says and nothing else: hidden from screen readers, ignoring the pointer. Steady expressions: Normal when idle, Happy while listening or when a proposal waits. Brief reactions: Love when a command is done (2 s), Error when something fails or is refused (2.5 s). Each expression is held at least 0.8 s, so she does not flicker. Sad and Angry are never used; they read as judgement in a clinic. She pulses gently with the microphone level while the clinician talks.
6. **Out of the way, and light.** One instance in the root layout, so changing pages does not reload her; 56 px in the corner of the voice bar; drawing pauses while the tab is hidden; the player loads only for clinicians who use voice. With "reduce motion" on, without WebGL, or without the scene file (CI, other clones), a drawn orb with the same expressions takes her place.

## Consequences

- To change Lumina's look, edit the scene in Spline, export it as code (self-hosted), and replace `apps/web/public/assistant/lumina.splinecode`. Framing constants in `frame.js` were measured on this scene and may need adjusting.
- Deployments must provide the scene file; without it the drawn fallback shows and nothing breaks.
