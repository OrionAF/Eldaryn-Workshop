/** stages.js - a planned route's batches grouped into the steps a person follows. */

/** Batches of one recipe added up, in first-made order. */
function sumSteps(steps) {
  const out = new Map();
  for (const s of steps) {
    const had = out.get(s.recipe.id);
    out.set(s.recipe.id, had ? { ...had, count: had.count + s.count, minutes: had.minutes + s.minutes, gained: had.gained + s.gained, to: s.to, toXp: s.toXp, day: s.day } : { ...s });
  }
  return [...out.values()];
}

/**
 * The route as a person follows it. A craft that raises no skill is a part for the next one that does, so it is
 * listed under it as `prep`; and the same craft done again as more materials drop is one stage of several `rounds`.
 * `steps` keeps the batches in the order they are made.
 * @returns {Array<{main, prep: Object[], steps: Object[], rounds: number, from, to, day, minutes, waits}>}
 */
export function stages(steps) {
  const groups = [];
  let open = [];
  steps.forEach((s, i) => {
    open.push(s);
    if (s.from === s.to && i < steps.length - 1) return;
    const last = groups.at(-1);
    if (last?.id === s.recipe.id) { last.steps.push(...open); last.rounds += 1; } else groups.push({ id: s.recipe.id, steps: open, rounds: 1 });
    open = [];
  });
  return groups.map(({ id, steps: own, rounds }) => {
    const made = sumSteps(own);
    return {
      main: made.find((s) => s.recipe.id === id),
      prep: made.filter((s) => s.recipe.id !== id),
      steps: own,
      rounds,
      from: own[0].from,
      to: own.at(-1).to,
      day: own.at(-1).day,
      minutes: own.reduce((sum, s) => sum + s.minutes, 0),
      waits: own.findLast((s) => s.waits)?.waits ?? null,
    };
  });
}
