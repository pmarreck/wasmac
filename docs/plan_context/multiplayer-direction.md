# Multiplayer direction (after the single-player milestone)

Recorded from Peter, 2026-12-11. Not current work: single-player fidelity
comes first.

## Order

1. The full game as a touchscreen-worthy iPhone PWA, with full fidelity of
   sound and graphics.
2. Then multiplayer, reusing the work in the sibling Air Hockey project (Peter
   wrote "../ice_hockey"; the project on disk is `air_hockey`), or whichever
   parts of it fit. It worked well there: pairing without a server (QR code
   or copy-paste) and WebRTC between two browsers.

## Design idea

- Each player chooses how they appear to the other: which of the game's
  opponents (characters) represents them.
- The opponent sees you as that character, but you, not the game's AI,
  control that character's paddle.
- The multiplayer settings live on the "backside" of the screen: the UI
  flips the screen over to reveal them.

## Open questions for later

- The original Mac binary is single-player. Driving the opponent's paddle
  means intercepting the guest's AI paddle state (or its inputs) on each
  device and keeping two emulators in step. Air Hockey used deterministic
  lockstep with exchanged inputs; whether Executor runs deterministically
  enough for lockstep, or needs a different scheme, has to be measured.
