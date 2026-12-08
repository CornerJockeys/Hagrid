import assert from "node:assert/strict";
import test from "node:test";

import {parseAvailabilityImport} from "../src/availability/text-import.ts";

const players = [
  {sprocketPlayerId:"1",name:"Vogil"},
  {sprocketPlayerId:"2",name:"Micro"},
  {sprocketPlayerId:"3",name:"Bop"},
  {sprocketPlayerId:"4",name:"Dawn"},
];

test("captain text import parses player blocks, open days, day pairs, and day ranges", () => {
  const parsed = parseAvailabilityImport(
    `Vogil
Thu 5-9
Friday open
Sat/Sun open

Micro
Thurs 9-12
Friday free
Sat/Sun 9-12

Bop
Thurs 6-8
Sat/Sun open

Dawn: Fri/Sat 8-12; Sunday open`,
    players,
    720,
    1440,
    30,
  );

  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.entries.length, 4);

  const vogil = parsed.entries.find(value => value.name === "Vogil");
  assert.ok(vogil);
  assert.equal(vogil.slots.filter(slot => slot.day === 3).length, 8);
  assert.equal(vogil.slots.filter(slot => slot.day === 4).length, 14);
  assert.equal(vogil.slots.filter(slot => slot.day === 5).length, 14);
  assert.equal(vogil.slots.filter(slot => slot.day === 6).length, 14);

  const micro = parsed.entries.find(value => value.name === "Micro");
  assert.ok(micro);
  assert.equal(micro.slots.filter(slot => slot.day === 3).length, 6);
  assert.equal(micro.slots.filter(slot => slot.day === 4).length, 24);
});

test("captain text import expands inclusive day ranges", () => {
  const parsed = parseAvailabilityImport(
    `Vogil
Wed-Sat 1-12`,
    players,
    720,
    1440,
    30,
  );
  assert.deepEqual(parsed.errors, []);
  const vogil = parsed.entries[0];
  assert.equal(vogil.slots.length, 4 * 22);
  assert.deepEqual([...new Set(vogil.slots.map(slot => slot.day))], [2,3,4,5]);
});

test("captain text import refuses ambiguous notes instead of guessing", () => {
  const parsed = parseAvailabilityImport(
    `Vogil
Thu open at night
Sunday same`,
    players,
    720,
    1440,
    30,
  );
  assert.equal(parsed.entries.length, 0);
  assert.equal(parsed.errors.length, 2);
  assert.match(parsed.errors[0], /could not parse/i);
});


test("captain text import treats open as 5 PM-midnight while free/available keep the full window", () => {
  const parsed = parseAvailabilityImport(
    `Vogil
Monday open
Tuesday free
Wednesday available`,
    players,
    720,
    1440,
    30,
  );

  assert.deepEqual(parsed.errors, []);
  const vogil = parsed.entries[0];
  const monday = vogil.slots.filter(slot => slot.day === 0);
  const tuesday = vogil.slots.filter(slot => slot.day === 1);
  const wednesday = vogil.slots.filter(slot => slot.day === 2);

  assert.equal(monday.length, 14);
  assert.equal(monday[0].minute, 1020);
  assert.equal(monday.at(-1)?.minute, 1410);
  assert.equal(tuesday.length, 24);
  assert.equal(wednesday.length, 24);
});
