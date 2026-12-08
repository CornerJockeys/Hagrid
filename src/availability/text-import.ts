import type {AvailabilitySlot} from "../activity/availability.ts";

export interface AvailabilityImportPlayer {
  sprocketPlayerId: string;
  name: string;
}

export interface AvailabilityImportEntry {
  sprocketPlayerId: string;
  name: string;
  slots: AvailabilitySlot[];
  sourceLines: string[];
}

export interface AvailabilityImportResult {
  entries: AvailabilityImportEntry[];
  errors: string[];
}

const DAY_ALIASES: Record<string, number> = {
  mon: 0, monday: 0,
  tue: 1, tues: 1, tuesday: 1,
  wed: 2, weds: 2, wednesday: 2,
  thu: 3, thur: 3, thurs: 3, thursday: 3,
  fri: 4, friday: 4,
  sat: 5, saturday: 5,
  sun: 6, sunday: 6,
};

function normalizedName(value: string): string {
  return value.trim().toLocaleLowerCase("en-US").replace(/\s+/g, " ");
}

function dayIndex(value: string): number | null {
  return DAY_ALIASES[value.trim().toLocaleLowerCase("en-US")] ?? null;
}

function expandDays(left: string, separator: string | undefined, right: string | undefined): number[] | null {
  const start = dayIndex(left);
  if (start === null) return null;
  if (!separator || !right) return [start];
  const end = dayIndex(right);
  if (end === null) return null;
  if (separator === "/") return [...new Set([start, end])].sort((a, b) => a - b);
  if (separator === "-") {
    if (end < start) return null;
    return Array.from({length: end - start + 1}, (_, index) => start + index);
  }
  return null;
}

function parseClock(
  hourRaw: string,
  minuteRaw: string | undefined,
  suffixRaw: string | undefined,
  isEnd: boolean,
): number | null {
  const hour = Number(hourRaw);
  const minute = minuteRaw ? Number(minuteRaw) : 0;
  if (!Number.isInteger(hour) || hour < 1 || hour > 12 || !Number.isInteger(minute) || minute < 0 || minute > 59) {
    return null;
  }

  const suffix = suffixRaw?.toLocaleLowerCase("en-US");
  let hour24: number;
  if (suffix === "am") {
    hour24 = hour === 12 ? 0 : hour;
  } else if (suffix === "pm") {
    hour24 = hour === 12 ? 12 : hour + 12;
  } else if (hour === 12) {
    hour24 = isEnd ? 24 : 12;
  } else {
    // Availability is constrained to noon-midnight ET, so shorthand 1-11 is PM.
    hour24 = hour + 12;
  }

  return hour24 * 60 + minute;
}

function timeSlots(
  expression: string,
  startMinute: number,
  endMinute: number,
  resolution: number,
): number[] | null {
  const normalized = expression.trim().toLocaleLowerCase("en-US");
  if (normalized === "open") {
    const values: number[] = [];
    const openStartMinute = Math.max(startMinute, 17 * 60);
    for (let minute = openStartMinute; minute < endMinute; minute += resolution) values.push(minute);
    return values;
  }
  if (normalized === "free" || normalized === "available") {
    const values: number[] = [];
    for (let minute = startMinute; minute < endMinute; minute += resolution) values.push(minute);
    return values;
  }

  const match = normalized.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*-\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!match) return null;
  const start = parseClock(match[1], match[2], match[3], false);
  const end = parseClock(match[4], match[5], match[6], true);
  if (start === null || end === null || start < startMinute || end > endMinute || end <= start) return null;
  if (start % resolution !== 0 || end % resolution !== 0) return null;

  const values: number[] = [];
  for (let minute = start; minute < end; minute += resolution) values.push(minute);
  return values;
}

function parseAvailabilityClause(
  clause: string,
  startMinute: number,
  endMinute: number,
  resolution: number,
): Array<{day: number; minute: number}> | null {
  const match = clause.trim().match(
    /^(mon(?:day)?|tue(?:s|sday)?|wed(?:s|nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\s*(?:([\/-])\s*(mon(?:day)?|tue(?:s|sday)?|wed(?:s|nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?))?\s+(.+)$/i,
  );
  if (!match) return null;
  const days = expandDays(match[1], match[2], match[3]);
  if (!days) return null;
  const minutes = timeSlots(match[4], startMinute, endMinute, resolution);
  if (!minutes) return null;

  return days.flatMap(day => minutes.map(minute => ({day, minute})));
}

export function parseAvailabilityImport(
  text: string,
  players: readonly AvailabilityImportPlayer[],
  startMinute: number,
  endMinute: number,
  resolution = 30,
): AvailabilityImportResult {
  const byName = new Map(players.map(player => [normalizedName(player.name), player]));
  const entries = new Map<string, {player: AvailabilityImportPlayer; slots: Map<string, AvailabilitySlot>; sourceLines: string[]}>();
  const errors: string[] = [];
  let current: AvailabilityImportPlayer | null = null;

  const addClause = (player: AvailabilityImportPlayer, clause: string, sourceLine: string): void => {
    const parsed = parseAvailabilityClause(clause, startMinute, endMinute, resolution);
    if (!parsed) {
      errors.push(`${player.name}: could not parse "${clause}". Use forms like "Thu 5-9", "Fri open", or "Wed-Sat 1-12".`);
      return;
    }

    const entry = entries.get(player.sprocketPlayerId) ?? {
      player,
      slots: new Map<string, AvailabilitySlot>(),
      sourceLines: [],
    };
    if (!entry.sourceLines.includes(sourceLine)) entry.sourceLines.push(sourceLine);
    for (const value of parsed) {
      entry.slots.set(`${value.day}:${value.minute}`, {
        day: value.day,
        minute: value.minute,
        state: 1,
      });
    }
    entries.set(player.sprocketPlayerId, entry);
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const colon = line.indexOf(":");
    if (colon > 0) {
      const possiblePlayer = byName.get(normalizedName(line.slice(0, colon)));
      if (possiblePlayer) {
        current = possiblePlayer;
        const remainder = line.slice(colon + 1).trim();
        if (remainder) {
          for (const clause of remainder.split(/[;,]+/).map(value => value.trim()).filter(Boolean)) {
            addClause(current, clause, line);
          }
        }
        continue;
      }
    }

    const exactPlayer = byName.get(normalizedName(line));
    if (exactPlayer) {
      current = exactPlayer;
      if (!entries.has(current.sprocketPlayerId)) {
        entries.set(current.sprocketPlayerId, {player: current, slots: new Map(), sourceLines: []});
      }
      continue;
    }

    if (!current) {
      errors.push(`Could not match "${line}" to a current roster player. Put the player's name on its own line or use "Name: Thu 5-9".`);
      continue;
    }

    for (const clause of line.split(/[;,]+/).map(value => value.trim()).filter(Boolean)) {
      addClause(current, clause, line);
    }
  }

  return {
    entries: [...entries.values()]
      .filter(entry => entry.slots.size > 0)
      .map(entry => ({
        sprocketPlayerId: entry.player.sprocketPlayerId,
        name: entry.player.name,
        slots: [...entry.slots.values()].sort((a, b) => a.day - b.day || a.minute - b.minute),
        sourceLines: entry.sourceLines,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "en-US", {sensitivity: "base"})),
    errors,
  };
}
