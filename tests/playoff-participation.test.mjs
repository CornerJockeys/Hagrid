import assert from "node:assert/strict";
import test from "node:test";

import {
  buildPlayoffParticipation,
  ncpCreditsFromRows,
} from "../src/playoffs/participation.ts";

test("NCP playoff credits count only approved non-fault participation rows supplied to the helper", () => {
  const credits = ncpCreditsFromRows([
    {
      players_json: JSON.stringify([{sprocketPlayerId:"p1"},{sprocketPlayerId:"p2"}]),
      ncp_game_count: 5,
      franchise_fault: "not_at_fault",
      voided_at: null,
    },
    {
      players_json: JSON.stringify([{sprocketPlayerId:"p1"}]),
      ncp_game_count: 1,
      franchise_fault: "at_fault",
      voided_at: null,
    },
    {
      players_json: JSON.stringify([{sprocketPlayerId:"p1"}]),
      ncp_game_count: 1,
      franchise_fault: "not_at_fault",
      voided_at: "2026-12-01 12:00:00",
    },
  ]);

  assert.equal(credits.get("p1"), 5);
  assert.equal(credits.get("p2"), 5);
});

test("playoff participation counts unique official rounds plus NCP credit toward 15 games", () => {
  const roster = [
    {sprocketPlayerId:"p1",memberId:"m1",skillGroup:"Foundation League"},
    {sprocketPlayerId:"p2",memberId:"m2",skillGroup:"Foundation League"},
  ];
  const games = [
    {memberId:"m1",teamName:"Wizards",skillGroup:"Foundation League",mode:"2s",matchId:"10",roundId:"1"},
    {memberId:"m1",teamName:"Wizards",skillGroup:"Foundation League",mode:"2s",matchId:"10",roundId:"1"},
    {memberId:"m1",teamName:"Wizards",skillGroup:"Foundation League",mode:"2s",matchId:"10",roundId:"2"},
    {memberId:"m1",teamName:"Other",skillGroup:"Foundation League",mode:"2s",matchId:"11",roundId:"1"},
    {memberId:"m2",teamName:"Wizards",skillGroup:"Foundation League",mode:"3s",matchId:"12",roundId:"1"},
  ];

  const rows = buildPlayoffParticipation(
    roster,
    games,
    "Wizards",
    new Map([["p1", 5], ["p2", 14]]),
  );

  assert.deepEqual(rows[0], {
    sprocketPlayerId:"p1",
    officialGames:2,
    ncpCreditGames:5,
    creditedGames:7,
    requirement:15,
    remaining:8,
    eligible:false,
  });
  assert.equal(rows[1].creditedGames, 15);
  assert.equal(rows[1].remaining, 0);
  assert.equal(rows[1].eligible, true);
});
