import {getEligibilityLockState, lockResult, type LockState} from "../eligibility-lock";
import {buildEligibilityDecay, easternCalendarDate, type EligibilityEvent} from "../eligibility-decay";
import {getEligibilityEvents, getLeagueEligibilityRules, type LeagueEligibilityRule} from "../sprocket/eligibility-data";
import type {Env} from "../types";
import type {LeagueCode, ScoutingBucket} from "../scouting/calculate";
import {ensureScoutingSnapshot} from "../scouting/refresh";
import {
  getScoutingPlayer,
  queryScouting,
  type ScoutingFilters,
  type ScoutingViewMode,
} from "../scouting/query";
import {isAccessResponse, requireStaffAccess} from "./access";
import {authenticateActivityRequest, isAuthResponse} from "./auth";

const LEAGUES = new Set<LeagueCode>(["FL", "AL", "CL", "ML", "PL"]);
const MODES = new Set<ScoutingViewMode>(["2s", "3s", "combined"]);
const BUCKETS = new Set<ScoutingBucket>(["Hot", "Warm", "Cold"]);
const SORTS = new Set<NonNullable<ScoutingFilters["sort"]>>([
  "efficiency",
  "gpi",
  "opi",
  "dpi",
  "win_pct",
  "games",
  "salary",
  "temp",
]);

function optionalNumber(value: string | null): number | null {
  if (value === null || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function boolParam(value: string | null): boolean {
  return value === "1" || value?.toLocaleLowerCase("en-US") === "true";
}

function cleanSearch(value: string | null): string | null {
  const cleaned = value?.trim() ?? "";
  return cleaned ? cleaned.slice(0, 100) : null;
}

function eligibilityFields(
  player: {sprocketPlayerId: string; league: string},
  eventsByPlayer: Map<string, EligibilityEvent[]>,
  rules: LeagueEligibilityRule[],
  today: string,
  lock: LockState,
): {
  eligibility_points: number | null;
  eligibility_requirement: number | null;
  eligibility_eligible: boolean | null;
} {
  if (lock.phase !== "live") {
    const frozen = lockResult(lock, player.sprocketPlayerId, player.league);
    return {eligibility_points: frozen.points, eligibility_requirement: frozen.requirement, eligibility_eligible: frozen.eligible};
  }
  const rule = rules.find(value =>
    value.leagueCode.trim().toLocaleUpperCase("en-US") === player.league.trim().toLocaleUpperCase("en-US"),
  ) ?? null;
  if (!rule) {
    return {
      eligibility_points: null,
      eligibility_requirement: null,
      eligibility_eligible: null,
    };
  }

  const decay = buildEligibilityDecay(
    eventsByPlayer.get(player.sprocketPlayerId) ?? [],
    rule.requirement,
    today,
  );
  const current = decay.find(point => point.isToday) ?? null;
  return {
    eligibility_points: current?.points ?? 0,
    eligibility_requirement: rule.requirement,
    eligibility_eligible: current?.eligible ?? false,
  };
}

function groupEligibilityEvents(events: EligibilityEvent[]): Map<string, EligibilityEvent[]> {
  const grouped = new Map<string, EligibilityEvent[]>();
  for (const event of events) {
    const values = grouped.get(event.playerId) ?? [];
    values.push(event);
    grouped.set(event.playerId, values);
  }
  return grouped;
}

export async function getActivityScouting(request: Request, env: Env): Promise<Response> {
  const auth = await authenticateActivityRequest(request, env);
  if (isAuthResponse(auth)) return auth;
  const access = await requireStaffAccess(env, auth);
  if (isAccessResponse(access)) return access;

  await ensureScoutingSnapshot(env);

  const params = new URL(request.url).searchParams;
  const leagueRaw = params.get("league")?.toLocaleUpperCase("en-US") ?? "";
  const modeRaw = params.get("mode")?.toLocaleLowerCase("en-US") ?? "";
  const bucketRaw = params.get("temperature") ?? "";
  const sortRaw = params.get("sort") ?? "efficiency";
  const minGamesRaw = optionalNumber(params.get("min_games"));
  const limitRaw = optionalNumber(params.get("limit"));

  const filters: ScoutingFilters = {
    search: cleanSearch(params.get("search")),
    league: LEAGUES.has(leagueRaw as LeagueCode) ? leagueRaw as LeagueCode : null,
    mode: MODES.has(modeRaw as ScoutingViewMode) ? modeRaw as ScoutingViewMode : null,
    bucket: BUCKETS.has(bucketRaw as ScoutingBucket) ? bucketRaw as ScoutingBucket : null,
    role: cleanSearch(params.get("role")),
    minGames: minGamesRaw === null ? 0 : Math.max(0, Math.floor(minGamesRaw)),
    salaryMin: optionalNumber(params.get("salary_min")),
    salaryMax: optionalNumber(params.get("salary_max")),
    hideLowSample: boolParam(params.get("hide_low_sample")),
    sort: SORTS.has(sortRaw as NonNullable<ScoutingFilters["sort"]>)
      ? sortRaw as NonNullable<ScoutingFilters["sort"]>
      : "efficiency",
    limit: limitRaw === null ? 25 : Math.max(1, Math.min(50, Math.floor(limitRaw))),
  };

  const lock = await getEligibilityLockState(env);
  const [result, eligibilityEvents, eligibilityRules] = await Promise.all([
    queryScouting(env, filters),
    lock.phase === "live" ? getEligibilityEvents(env).catch(error => {
      console.error("Scouting eligibility events unavailable.", error);
      return [] as EligibilityEvent[];
    }) : Promise.resolve([] as EligibilityEvent[]),
    lock.phase === "live" ? getLeagueEligibilityRules(env).catch(error => {
      console.error("Scouting eligibility rules unavailable.", error);
      return [] as LeagueEligibilityRule[];
    }) : Promise.resolve([] as LeagueEligibilityRule[]),
  ]);
  const eventsByPlayer = groupEligibilityEvents(eligibilityEvents);
  const today = easternCalendarDate();
  return Response.json({
    ...result,
    rows: result.rows.map(player => ({
      ...player,
      ...eligibilityFields(player, eventsByPlayer, eligibilityRules, today, lock),
    })),
  });
}

export async function getActivityScoutingPlayer(request: Request, env: Env): Promise<Response> {
  const auth = await authenticateActivityRequest(request, env);
  if (isAuthResponse(auth)) return auth;
  const access = await requireStaffAccess(env, auth);
  if (isAccessResponse(access)) return access;

  await ensureScoutingSnapshot(env);

  const params = new URL(request.url).searchParams;
  const sprocketPlayerId = params.get("id")?.trim() ?? "";
  const modeRaw = params.get("mode")?.toLocaleLowerCase("en-US") ?? "";
  if (!/^\d{1,20}$/.test(sprocketPlayerId)) {
    return Response.json({error: "A valid Sprocket player ID is required."}, {status: 400});
  }
  if (!MODES.has(modeRaw as ScoutingViewMode)) {
    return Response.json({error: "mode must be 2s, 3s, or combined."}, {status: 400});
  }

  const lock = await getEligibilityLockState(env);
  const [player, eligibilityEvents, eligibilityRules] = await Promise.all([
    getScoutingPlayer(env, sprocketPlayerId, modeRaw as ScoutingViewMode),
    lock.phase === "live" ? getEligibilityEvents(env, sprocketPlayerId).catch(error => {
      console.error("Scouting player eligibility events unavailable.", error);
      return [] as EligibilityEvent[];
    }) : Promise.resolve([] as EligibilityEvent[]),
    lock.phase === "live" ? getLeagueEligibilityRules(env).catch(error => {
      console.error("Scouting player eligibility rules unavailable.", error);
      return [] as LeagueEligibilityRule[];
    }) : Promise.resolve([] as LeagueEligibilityRule[]),
  ]);
  if (!player) return Response.json({error: "That prospect was not found in the current board."}, {status: 404});
  const eventsByPlayer = groupEligibilityEvents(eligibilityEvents);
  return Response.json({
    player: {
      ...player,
      ...eligibilityFields(player, eventsByPlayer, eligibilityRules, easternCalendarDate(), lock),
    },
  });
}
