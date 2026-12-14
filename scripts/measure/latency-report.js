// Evaluated in the page after latency-install.js and a series of pointer
// moves: for each move, the time from the move reaching the canvas to the
// first painted frame whose paddle has moved (more than 3 pixels from where
// it was), and to the first frame where it has settled (within 2 pixels of
// where it stands 450 ms after the move, before the next one). Also the
// interval between painted frames over the whole record. Each move's time
// splits into move to the first present with the paddle moved (the
// emulator and the game) and that present to its paint (the page).
(() => {
  const { moves, paints, presents } = globalThis.__latency;
  const result = { moves: moves.length, paints: paints.length, presents: presents.length,
                   first: [], settled: [], toPresent: [], presentToPaint: [], unanswered: 0 };
  // Only the moves that start a new position: CDP sends one event per step.
  for (let i = 0; i < moves.length; i++) {
    const t0 = moves[i].t;
    const before = paints.filter((p) => p.t <= t0).at(-1);
    const after = paints.filter((p) => p.t > t0 && p.t < t0 + 450);
    const rest = paints.filter((p) => p.t <= t0 + 450).at(-1);
    if (!before || !rest) continue;
    const moved = after.find((p) => Math.abs(p.center - before.center) > 3);
    const settled = after.find((p) => Math.abs(p.center - rest.center) <= 2);
    if (!moved) { result.unanswered++; continue; }
    result.first.push(+(moved.t - t0).toFixed(1));
    if (settled) result.settled.push(+(settled.t - t0).toFixed(1));
    // The emulator's side: the first present with the paddle moved.
    const presentBefore = presents.filter((p) => p.t <= t0).at(-1);
    const present = presentBefore &&
      presents.find((p) => p.t > t0 && Math.abs(p.center - presentBefore.center) > 3);
    if (present) {
      result.toPresent.push(+(present.t - t0).toFixed(1));
      result.presentToPaint.push(+(moved.t - present.t).toFixed(1));
    }
  }
  const stats = (xs) => {
    if (!xs.length) return null;
    const s = [...xs].sort((a, b) => a - b), q = (f) => s[Math.min(s.length - 1, Math.floor(f * s.length))];
    return { n: s.length, min: s[0], median: q(0.5), p90: q(0.9), max: s.at(-1) };
  };
  const gaps = paints.slice(1).map((p, i) => p.t - paints[i].t);
  return { ...result, firstStats: stats(result.first), settledStats: stats(result.settled),
           toPresentStats: stats(result.toPresent), presentToPaintStats: stats(result.presentToPaint),
           paintIntervalStats: stats(gaps.map((g) => +g.toFixed(1))),
           centers: paints.slice(-8).map((p) => [Math.round(p.t), p.center, p.width]) };
})()
