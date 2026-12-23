// Keep extraction bounded while including Solara when the provider advertises it.
export function selectCinesrcProviders(providers) {
  const ranked = providers
    .filter((provider) => provider.rank == null || provider.rank >= 0)
    .sort((a, b) => (b.rank || 0) - (a.rank || 0));
  const selected = ranked.slice(0, 3);
  const solara = ranked.find((provider) =>
    /solara/i.test(String(provider.name || "")) ||
    /solara/i.test(String(provider.id || "")),
  );
  if (solara && !selected.includes(solara)) selected[2] = solara;
  return selected;
}
