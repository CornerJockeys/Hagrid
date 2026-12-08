import {divisionCode} from "../availability/team.ts";
import type {PlayerMatchGame} from "../sprocket/match-stats.ts";
import type {D1Database} from "../types";

export const S20_PLAYOFF_GAME_REQUIREMENT = 15;

interface NcpParticipationRow {
  players_json: string;
  ncp_game_count: number | null;
  franchise_fault: "at_fault" | "not_at_fault" | "unknown";
  voided_at: string | null;
}

interface StoredNcpPlayer {
  sprocketPlayerId?: unknown;
}

export interface PlayoffParticipation {
  sprocketPlayerId: string;
  officialGames: number;
  ncpCreditGames: number;
  creditedGames: number;
  requirement: number;
  remaining: number;
  eligible: boolean;
}

function sameText(left: string, right: string): boolean {
  return left.trim().localeCompare(right.trim(), "en-US", {sensitivity: "base"}) === 0;
}

function ncpCreditsFromRows(
  rows: readonly NcpParticipationRow[],
): Map<string, number> {
  const credits = new Map<string, number>();
  for (const row of rows) {
    if (row.voided_at || row.franchise_fault !== "not_at_fault") continue;
    if (row.ncp_game_count !== 1 && row.ncp_game_count !== 5) continue;

    let players: unknown;
    try {
      players = JSON.parse(row.players_json);
    } catch {
      continue;
    }
    if (!Array.isArray(players)) continue;

    for (const value of players) {
      if (!value || typeof value !== "object") continue;
      const playerId = (value as StoredNcpPlayer).sprocketPlayerId;
      if (typeof playerId !== "string" || playerId.trim() === "") continue;
      credits.set(playerId, (credits.get(playerId) ?? 0) + row.ncp_game_count);
    }
  }
  return credits;
}

export async function getApprovedNcpPlayoffCredits(
  db: D1Database,
  franchiseName: string,
  seasonNumber: number,
): Promise<Map<string, number>> {
  const result = await db.prepare(
    `SELECT players_json, ncp_game_count, franchise_fault, voided_at
     FROM ncp_records
     WHERE LOWER(franchise_name) = LOWER(?)
       AND season_number = ?
       AND status = 'approved'`,
  ).bind(franchiseName, seasonNumber).all<NcpParticipationRow>();

  return ncpCreditsFromRows(result.results);
}

export function buildPlayoffParticipation(
  roster: readonly {
    sprocketPlayerId: string;
    memberId: string | null;
    skillGroup: string | null;
  }[],
  games: readonly PlayerMatchGame[],
  franchiseName: string,
  ncpCredits: ReadonlyMap<string, number>,
): PlayoffParticipation[] {
  return roster.map(player => {
    const memberId = player.memberId;
    const playerDivision = divisionCode(player.skillGroup);
    const uniqueGames = new Set<string>();

    if (memberId) {
      for (const game of games) {
        if (game.memberId !== memberId) continue;
        if (!sameText(game.teamName, franchiseName)) continue;
        if (playerDivision && divisionCode(game.skillGroup) !== playerDivision) continue;
        uniqueGames.add(`${game.matchId}|${game.roundId}`);
      }
    }

    const officialGames = uniqueGames.size;
    const ncpCreditGames = ncpCredits.get(player.sprocketPlayerId) ?? 0;
    const creditedGames = officialGames + ncpCreditGames;

    return {
      sprocketPlayerId: player.sprocketPlayerId,
      officialGames,
      ncpCreditGames,
      creditedGames,
      requirement: S20_PLAYOFF_GAME_REQUIREMENT,
      remaining: Math.max(0, S20_PLAYOFF_GAME_REQUIREMENT - creditedGames),
      eligible: creditedGames >= S20_PLAYOFF_GAME_REQUIREMENT,
    };
  });
}

export {ncpCreditsFromRows};
