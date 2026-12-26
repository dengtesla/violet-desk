"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  fitBounds, capturePlacement, restorePlacement, defaultBounds, normalizePlacement, clamp,
} = require("../src/window-utils.cjs");

const primary = { x: 0, y: 0, width: 1920, height: 1040 };
const left = { x: -1280, y: -160, width: 1280, height: 960 };
const size = { width: 240, height: 320 };

test("fitBounds respects a secondary monitor with negative origin", () => {
  assert.equal(clamp(5, 0, 4), 4);
  assert.deepEqual(fitBounds({ x: 90, y: -205, ...size }, left), { x: -240, y: -160, ...size });
  assert.deepEqual(fitBounds({ x: 50, y: 50, width: 2048, height: 1080 }, left), left);
});

test("a docked pet survives display order changes and changes of size", () => {
  const original = { ...size, x: -760, y: 240 };
  const saved = JSON.parse(JSON.stringify(capturePlacement(original, left)));
  assert.deepEqual(restorePlacement(saved, size, [left, primary], primary), original);
  assert.deepEqual(restorePlacement(saved, { width: 320, height: 400 }, [primary, left], primary),
    { x: -800, y: 160, width: 320, height: 400 });
});

test("after unplugging the secondary display the pet returns to primary", () => {
  const saved = capturePlacement({ ...size, x: -760, y: 240 }, left);
  assert.deepEqual(restorePlacement(saved, size, [primary], primary),
    { x: 840, y: 460, ...size });
});

test("an invalid placement reverts to a visible default", () => {
  const broken = { version: 1, area: primary, center: Infinity, bottom: 0.8 };
  assert.equal(normalizePlacement(broken), null);
  assert.deepEqual(restorePlacement(broken, size, [], primary), defaultBounds(size, primary));
});
