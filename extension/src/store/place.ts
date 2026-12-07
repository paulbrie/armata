/**
 * #463: the game a tab of armata.game shows, read off its URL: a room's lobby (`/play/room/<code>`) or an online
 * battle (`/play/online/battle/<id>`). The panel then shows only the agents in that game. Any other page: null.
 */
export interface GamePlace {
  room?: string;
  battle?: string;
}

const CODE = /^[A-Za-z0-9_-]{1,64}$/;

export function parseGamePlace(pathname: string): GamePlace | null {
  const parts = pathname.split("/").filter(Boolean).map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return "";
    }
  });
  if (parts.length === 3 && parts[0] === "play" && parts[1] === "room" && CODE.test(parts[2]!)) return { room: parts[2] };
  if (parts.length === 4 && parts[0] === "play" && parts[1] === "online" && parts[2] === "battle" && CODE.test(parts[3]!)) return { battle: parts[3] };
  return null;
}

export function samePlace(a: GamePlace | null, b: GamePlace | null): boolean {
  return (a?.room ?? null) === (b?.room ?? null) && (a?.battle ?? null) === (b?.battle ?? null);
}

/** How the panel names it: "room CNTCSM", "this battle". */
export function placeLabel(place: GamePlace): string {
  return place.room ? `room ${place.room}` : "this battle";
}
