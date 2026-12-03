import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { defaultSettings, mergeSettings, validateSettings } from "../server/settings.js";
import { createStyleSwitcher, createVarScope } from "../public/js/dash/style-host.js";
import { DEFAULT_STYLE, DEV_STYLE_ID, STYLES, STYLE_IDS } from "../public/js/dash/styles/list.js";
import { BUILT_IN_IDS, getStyle } from "../public/js/dash/styles/registry.js";
import devStyle from "../public/js/dash/styles/dev/index.js";

describe("style list and registry", () => {
  it("lists unique ids with labels and a default among them", () => {
    assert.equal(new Set(STYLE_IDS).size, STYLES.length);
    for (const s of STYLES) {
      assert.match(s.id, /^[a-z][a-z0-9-]*$/, "usable as a CSS class and URL value");
      assert.ok(s.label.trim().length > 0, s.id);
    }
    assert.ok(STYLE_IDS.includes(DEFAULT_STYLE));
    assert.equal(STYLES.find((s) => s.id === "carina")?.label, "Toyota Carina E");
  });

  it("has exactly one implementation per listed style, in list order", () => {
    assert.deepEqual([...BUILT_IN_IDS], [...STYLE_IDS]);
    for (const id of STYLE_IDS) {
      const style = getStyle(id);
      assert.equal(style.id, id);
      assert.equal(typeof style.mount, "function");
      for (const key of ["statusStrip", "demoStrip"]) assert.ok(Number.isFinite(style.layout[key].w), `${id} ${key}`);
    }
  });

  it("gives the default style for unknown ids", () => {
    for (const id of [undefined, null, "", "bogus", DEV_STYLE_ID]) assert.equal(getStyle(id).id, DEFAULT_STYLE);
  });

  it("keeps the test style out of the list and the server's settings", () => {
    assert.equal(devStyle.id, DEV_STYLE_ID);
    assert.ok(!STYLE_IDS.includes(DEV_STYLE_ID));
    assert.throws(() => validateSettings(mergeSettings(defaultSettings(), { display: { style: DEV_STYLE_ID } })), /display.style/);
  });

  it("has a stylesheet per style, linked from the page", async () => {
    const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
    for (const id of STYLE_IDS) {
      assert.match(html, new RegExp(`href="css/styles/${id}\\.css"`), id);
      const css = await readFile(new URL(`../public/css/styles/${id}.css`, import.meta.url), "utf8");
      const selectors = css.replace(/\/\*[\s\S]*?\*\//g, "").match(/[^{}]+(?=\{)/g) ?? [];
      for (const sel of selectors.flatMap((s) => s.split(","))) assert.match(sel.trim(), new RegExp(`^\\.style-${id}\\b`), "scoped to the style");
    }
  });
});

/** A switcher over fake styles with a manual clock: records what happens. */
function harness() {
  const log = [];
  const timers = new Map();
  let nextTimer = 1;
  let built = 0;
  const live = new Set();
  const switcher = createStyleSwitcher({
    build(id, fadeIn) {
      const m = { id, n: ++built, visible: !fadeIn };
      live.add(m);
      log.push(`build ${id}${fadeIn ? " fading in" : ""}`);
      if (fadeIn) m.visible = true;
      return m;
    },
    destroy(m) {
      assert.ok(live.delete(m), "destroyed once");
      log.push(`destroy ${m.id}`);
    },
    fade(m, visible) {
      m.visible = visible;
      log.push(`fade ${m.id} ${visible ? "in" : "out"}`);
    },
    later(fn, ms) {
      const h = nextTimer++;
      timers.set(h, { fn, ms });
      return h;
    },
    cancel(h) {
      timers.delete(h);
    },
    fadeMs: 100,
  });
  const flush = () => {
    for (const [h, t] of [...timers]) {
      timers.delete(h);
      t.fn();
    }
  };
  return { switcher, log, timers, flush, live, built: () => built };
}

describe("style switcher", () => {
  it("mounts the first style without a fade", () => {
    const h = harness();
    h.switcher.start("carina");
    assert.deepEqual(h.log, ["build carina"]);
    assert.equal(h.switcher.id, "carina");
    assert.equal(h.switcher.mounted.visible, true);
    assert.throws(() => h.switcher.start("carina"), /already started/);
  });

  it("ignores a request for the mounted style", () => {
    const h = harness();
    h.switcher.start("carina");
    h.switcher.request("carina");
    assert.equal(h.timers.size, 0);
    assert.deepEqual(h.log, ["build carina"]);
  });

  it("fades out, tears down, then builds and fades in the next one", () => {
    const h = harness();
    h.switcher.start("carina");
    h.switcher.request("dev");
    assert.deepEqual(h.log, ["build carina", "fade carina out"]);
    assert.equal(h.switcher.id, "carina", "still mounted while fading out");
    assert.equal(h.switcher.target, "dev");
    assert.equal([...h.timers.values()][0].ms, 100);
    h.flush();
    assert.deepEqual(h.log.slice(2), ["destroy carina", "build dev fading in"]);
    assert.equal(h.switcher.id, "dev");
    assert.equal(h.live.size, 1, "never two styles at once");
  });

  it("only retargets during a fade, and fades back in when asked for the current style", () => {
    const h = harness();
    h.switcher.start("carina");
    h.switcher.request("dev");
    h.switcher.request("other");
    assert.equal(h.timers.size, 1);
    h.switcher.request("carina");
    assert.equal(h.timers.size, 0, "swap cancelled");
    assert.deepEqual(h.log, ["build carina", "fade carina out", "fade carina in"]);
    assert.equal(h.switcher.mounted.visible, true);
    h.switcher.request("other");
    h.flush();
    assert.equal(h.switcher.id, "other");
  });

  it("ends on the last request after many rapid switches, without leaks", () => {
    const h = harness();
    h.switcher.start("carina");
    for (let i = 0; i < 50; i++) {
      h.switcher.request(i % 2 ? "carina" : "dev");
      if (i % 3 === 0) h.flush();
    }
    h.flush();
    assert.equal(h.switcher.id, "carina");
    assert.equal(h.live.size, 1);
    assert.equal(h.log.filter((l) => l.startsWith("build")).length, h.built());
    assert.equal(h.log.filter((l) => l.startsWith("destroy")).length, h.built() - 1);
    h.switcher.stop();
    assert.equal(h.live.size, 0);
    assert.equal(h.switcher.mounted, null);
  });

  it("stop cancels a pending swap", () => {
    const h = harness();
    h.switcher.start("carina");
    h.switcher.request("dev");
    h.switcher.stop();
    assert.equal(h.timers.size, 0);
    assert.equal(h.live.size, 0);
    assert.throws(() => h.switcher.request("dev"), /not started/);
  });
});

describe("style CSS variables", () => {
  it("sets kebab-case custom properties and removes exactly those again", () => {
    const props = new Map([["--other", "x"]]);
    const el = { style: { setProperty: (k, v) => props.set(k, v), removeProperty: (k) => props.delete(k) } };
    const scope = createVarScope(el);
    scope.set({ panel: "#000", faceCentre: "#111" });
    scope.set({ panel: "#050505" });
    assert.equal(props.get("--panel"), "#050505");
    assert.equal(props.get("--face-centre"), "#111");
    scope.clear();
    assert.deepEqual([...props.keys()], ["--other"]);
  });
});

describe("display.style setting", () => {
  it("defaults to the default style and accepts every listed one", () => {
    assert.equal(defaultSettings().display.style, DEFAULT_STYLE);
    for (const style of STYLE_IDS) assert.doesNotThrow(() => validateSettings(mergeSettings(defaultSettings(), { display: { style } })));
  });

  it("rejects unknown and non-string styles", () => {
    for (const style of ["bogus", "", 1, null, "Carina"]) {
      assert.throws(() => validateSettings(mergeSettings(defaultSettings(), { display: { style } })), /display.style must be one of "carina"/);
    }
  });
});
