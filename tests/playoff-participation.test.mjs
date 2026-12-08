import assert from "node:assert/strict";
import test from "node:test";

import {
  buildPlayoffParticipation,
  ncpRoundKeysFromRows,
} from "../src/playoffs/participation.ts";

test("processed NCP round keys use exact match_id + round_id identities", () => {
  const keys = ncpRoundKeysFromRows([
    {
      match_id: "10",
      round_ids_json: JSON.stringify(["1", "2"]),
      voided_at: null,
    },
    {
      match_id: "11",
      round_ids_json: JSON.stringify(["3"]),
      voided_at: "2026-12-01 12:00:00",
    },
  ]);

  assert.deepEqual([...keys].sort(), ["10|1", "10|2"]);
});

test("playoff participation is tracked independently for 2s and 3s", () => {
  const roster = [
    {sprocketPlayerId:"p1",memberId:"m1",skillGroup:"Foundation League"},
    {sprocketPlayerId:"p2",memberId:"m2",skillGroup:"Foundation League"},
  ];
  const games = [
    {memberId:"m1",teamName:"Wizards",skillGroup:"Foundation League",mode:"2s",matchId:"10",roundId:"1"},
    {memberId:"m1",teamName:"Wizards",skillGroup:"Foundation League",mode:"2s",matchId:"10",roundId:"1"},
    {memberId:"m1",teamName:"Wizards",skillGroup:"Foundation League",mode:"2s",matchId:"10",roundId:"2"},
    {memberId:"m1",teamName:"Wizards",skillGroup:"Foundation League",mode:"3s",matchId:"12",roundId:"1"},
    {memberId:"m1",teamName:"Other",skillGroup:"Foundation League",mode:"2s",matchId:"11",roundId:"1"},
    {memberId:"m2",teamName:"Wizards",skillGroup:"Foundation League",mode:"3s",matchId:"10",roundId:"2"},
    {memberId:"m2",teamName:"Wizards",skillGroup:"Foundation League",mode:"3s",matchId:"12",roundId:"1"},
  ];

  const rows = buildPlayoffParticipation(
    roster,
    games,
    "Wizards",
    new Set(["10|2"]),
  );

  assert.deepEqual(rows[0], {
    sprocketPlayerId:"p1",
    doubles:{
      recordedGames:2,
      ncpExcludedGames:1,
      countedGames:1,
      requirement:15,
      remaining:14,
      eligible:false,
    },
    standard:{
      recordedGames:1,
      ncpExcludedGames:0,
      countedGames:1,
      requirement:15,
      remaining:14,
      eligible:false,
    },
  });

  assert.deepEqual(rows[1], {
    sprocketPlayerId:"p2",
    doubles:{
      recordedGames:0,
      ncpExcludedGames:0,
      countedGames:0,
      requirement:15,
      remaining:15,
      eligible:false,
    },
    standard:{
      recordedGames:2,
      ncpExcludedGames:1,
      countedGames:1,
      requirement:15,
      remaining:14,
      eligible:false,
    },
  });
});
