import type { SeriesMaps } from "@/schemas/entities/duel";

/** #965: a series' maps, as its pickers and its score say them */
export const MAPS_LABEL: Record<SeriesMaps, string> = {
  small: "small",
  medium: "medium",
  large: "large",
  rotate: "small, medium, large in turn",
};

/** #965: how a series is played: its sides (swapped, or its first agent always Blue) and its maps. */
export function seriesSetup(series: { swap: boolean; maps: SeriesMaps; first: { name: string } }): string {
  const sides = series.swap ? "sides swapped each battle" : `${series.first.name} always Blue`;
  const maps = series.maps === "rotate" ? "small, medium and large maps in turn" : `${series.maps} maps`;
  return `${sides}, ${maps}`;
}
