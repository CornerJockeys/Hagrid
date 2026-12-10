import assert from "node:assert/strict";
import test from "node:test";

import {buildLeagueSnapshotDelta} from "../src/league/bulk.ts";

function team(name, code) {
  return {
    name,
    code,
    conference:"Eastern",
    superDivision:"Blue",
    division:"Foundation League",
  };
}

function oldTeam(name, code, refreshedAt="old") {
  return {
    franchise_name:name,
    franchise_code:code,
    conference:"Eastern",
    super_division:"Blue",
    division:"Foundation League",
    refreshed_at:refreshedAt,
  };
}

function player(id, points, sourceAsOf="new-source") {
  return {
    sprocketPlayerId:id,
    memberId:`m-${id}`,
    discordId:`d-${id}`,
    name:`Player ${id}`,
    salary:10,
    skillGroup:"Foundation League",
    gameId:`g-${id}`,
    gameTitle:"Rocket League",
    franchise:"Wizards",
    staffPosition:null,
    slot:"PLAYERA",
    currentScrimPoints:points,
    eligibleThrough:"2026-12-14",
    sourceAsOf,
    joinedDate:null,
  };
}

function oldPlayer(id, points, sourceAsOf="old-source", refreshedAt="old") {
  return {
    sprocket_player_id:id,
    member_id:`m-${id}`,
    discord_id:`d-${id}`,
    name:`Player ${id}`,
    salary:10,
    skill_group:"Foundation League",
    game_id:`g-${id}`,
    game_title:"Rocket League",
    franchise_name:"Wizards",
    staff_position:null,
    slot:"PLAYERA",
    current_scrim_points:points,
    eligible_through:"2026-12-14",
    source_as_of:sourceAsOf,
    refreshed_at:refreshedAt,
  };
}

function usage(role, total, sourceAsOf="new-source") {
  return {
    teamName:"Wizards",
    seasonNumber:20,
    league:"Foundation League",
    role,
    doublesUses:total,
    standardUses:0,
    totalUses:total,
    sourceAsOf,
  };
}

function oldUsage(role, total, sourceAsOf="old-source", refreshedAt="old") {
  return {
    team_name:"Wizards",
    season_number:20,
    league:"Foundation League",
    role,
    doubles_uses:total,
    standard_uses:0,
    total_uses:total,
    source_as_of:sourceAsOf,
    refreshed_at:refreshedAt,
  };
}

function scrim(id, mode, games) {
  return {
    sprocketPlayerId:id,
    mode,
    league:"FL",
    games,
    winPct:0.5,
    score:300,
    sprocket:100,
    dpi:1,
    opi:1,
    goals:1,
    assists:1,
    saves:1,
    shots:2,
    demos:0,
  };
}

function oldScrim(id, mode, games, refreshedAt="old") {
  return {
    sprocket_player_id:id,
    mode,
    league:"FL",
    games,
    win_pct:0.5,
    score:300,
    sprocket:100,
    dpi:1,
    opi:1,
    goals:1,
    assists:1,
    saves:1,
    shots:2,
    demos:0,
    refreshed_at:refreshedAt,
  };
}

test("league delta only writes rows whose actual state changed", () => {
  const delta = buildLeagueSnapshotDelta({
    previousTeams:[
      oldTeam("Wizards","WIZ"),
      oldTeam("Removed","OLD"),
    ],
    teams:[
      team("Wizards","WIZ"),
      team("Added","NEW"),
    ],
    previousPlayers:[
      oldPlayer("p1",20),
      oldPlayer("p2",20),
      oldPlayer("gone",20),
    ],
    players:[
      player("p1",21),
      player("p2",20),
      player("new",0),
    ],
    previousUsages:[
      oldUsage("PLAYERA",2),
      oldUsage("PLAYERB",1),
      oldUsage("REMOVED",1),
    ],
    usages:[
      usage("PLAYERA",3),
      usage("PLAYERB",1),
      usage("NEW",0),
    ],
    previousScrimStats:[
      oldScrim("p1","2s",10),
      oldScrim("p1","3s",5),
      oldScrim("gone","2s",4),
    ],
    scrimStats:[
      scrim("p1","2s",11),
      scrim("p1","3s",5),
      scrim("new","2s",1),
    ],
  });

  assert.deepEqual(delta.removedTeamNames, ["Removed"]);
  assert.deepEqual(delta.upsertTeams.map(value => value.name), ["Added"]);
  assert.deepEqual(delta.removedPlayerIds, ["gone"]);
  assert.deepEqual(delta.upsertPlayers.map(value => value.sprocketPlayerId), ["p1","new"]);
  assert.deepEqual(delta.removedUsageKeys.map(value => value.role), ["REMOVED"]);
  assert.deepEqual(delta.upsertUsages.map(value => value.role), ["PLAYERA","NEW"]);
  assert.deepEqual(delta.removedScrimKeys, [{sprocketPlayerId:"gone",mode:"2s"}]);
  assert.deepEqual(
    delta.upsertScrimStats.map(value => `${value.sprocketPlayerId}|${value.mode}`),
    ["p1|2s","new|2s"],
  );
});

test("source timestamps and refreshed_at alone do not cause delta writes", () => {
  const delta = buildLeagueSnapshotDelta({
    previousTeams:[oldTeam("Wizards","WIZ","2026-12-01")],
    teams:[team("Wizards","WIZ")],
    previousPlayers:[oldPlayer("p1",20,"2026-12-01","2026-12-01")],
    players:[player("p1",20,"2026-12-09")],
    previousUsages:[oldUsage("PLAYERA",2,"2026-12-01","2026-12-01")],
    usages:[usage("PLAYERA",2,"2026-12-09")],
    previousScrimStats:[oldScrim("p1","2s",10,"2026-12-01")],
    scrimStats:[scrim("p1","2s",10)],
  });

  assert.equal(delta.removedTeamNames.length,0);
  assert.equal(delta.upsertTeams.length,0);
  assert.equal(delta.removedPlayerIds.length,0);
  assert.equal(delta.upsertPlayers.length,0);
  assert.equal(delta.removedUsageKeys.length,0);
  assert.equal(delta.upsertUsages.length,0);
  assert.equal(delta.removedScrimKeys.length,0);
  assert.equal(delta.upsertScrimStats.length,0);
});
