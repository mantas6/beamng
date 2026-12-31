import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { createNavState } from "../server/nav.js";
import { isNavDatagram, parseNavDatagram } from "../server/sources/nav.js";

// The Lua sender against the server's own parser and state: every datagram
// the harness makes the sender produce must be one the server takes.
// test/nav-mod.test.js checks the same datagrams against the protocol with a
// decoder of its own.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Scenario name -> the datagrams sent in it, in order. Null without LuaJIT. */
function runHarness() {
  const mod = "../mods/gaugeweb";
  const res = spawnSync(
    process.env.LUAJIT || "luajit",
    ["test/lua/gaugeweb_nav_harness.lua", `${mod}/lua/ge/extensions/gaugewebNav.lua`, `${mod}/scripts/gaugeweb/modScript.lua`],
    { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (res.error?.code === "ENOENT") return null;
  assert.ifError(res.error);
  assert.equal(res.status, 0, res.stderr);
  /** @type {Record<string, Buffer[]>} */
  const scenarios = {};
  let name = "";
  for (const line of res.stdout.trim().split("\n")) {
    const [kind, ...rest] = line.split(" ");
    if (kind === "scenario") scenarios[(name = rest[0])] = [];
    else if (kind === "sent") scenarios[name].push(Buffer.from(rest[3], "hex"));
  }
  return scenarios;
}

const clock = () => {
  let now = 1_000_000;
  return { now: () => now, setTimeout: () => 0, clearTimeout: () => {}, advance: (ms) => (now += ms) };
};

const harness = runHarness();
const skip = harness ? false : "LuaJIT not found (set LUAJIT or put luajit on PATH)";

describe("the Lua sender with the server", { skip }, () => {
  it("sends only datagrams the server parses", () => {
    let total = 0;
    for (const [name, sent] of Object.entries(harness)) {
      for (const [i, raw] of sent.entries()) {
        assert.ok(isNavDatagram(raw), `${name} #${i} has the magic`);
        assert.ok(parseNavDatagram(raw), `${name} #${i} parses`);
        total++;
      }
    }
    assert.ok(total > 1000, "the harness sent something");
  });

  it("gets a 6000-point route into the server's state", () => {
    const time = clock();
    const nav = createNavState({ clock: time });
    for (const raw of harness.largeRoute) {
      nav.push("mod", parseNavDatagram(raw));
      time.advance(10);
    }
    const { nav: event, route } = nav.current();
    assert.equal(event.live, true);
    assert.equal(event.source, "mod");
    assert.equal(route.points.length, 6000);
    assert.equal(event.routeId, route.id);
    assert.equal(event.routePending, false);
  });

  it("takes the maneuvers as the sender writes them", () => {
    const time = clock();
    const nav = createNavState({ clock: time });
    for (const raw of harness.steps) nav.push("mod", parseNavDatagram(raw));
    const { route } = nav.current();
    assert.ok(route.steps.length > 0);
    for (const step of route.steps) assert.equal(typeof step.type, "string");
  });
});
