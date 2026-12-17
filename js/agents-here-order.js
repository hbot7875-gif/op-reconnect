// "Agents in this district" order (pure, Node-testable): closest to
// restoring the district first. On equal progress, online before offline.
// Online never outranks progress. Otherwise the server's order is kept.

/** The % the row shows (screen-district.js clamps the same way). */
export const restoredPct = (agent) => Math.max(0, Math.min(100, Number(agent?.restored) || 0))

export function sortAgentsHere(agents) {
  return (agents || [])
    .map((agent, i) => ({ agent, i }))
    .sort((a, b) => restoredPct(b.agent) - restoredPct(a.agent)
      || Number(!!b.agent.online) - Number(!!a.agent.online)
      || a.i - b.i)
    .map((x) => x.agent)
}
