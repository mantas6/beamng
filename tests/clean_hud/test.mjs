// Runs the clean_hud entry point outside the game, with a mock of the page.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

const source = readFileSync(
  new URL("../../mods/clean_hud/ui/ui-vue/mods/clean_hud/index.js", import.meta.url), "utf8")

const APPS = {
  HIDE_CLUSTER: "tacho2",
  HIDE_BOOST_GAUGE: "forcedInduction",
  HIDE_START_STOP_BUTTON: "simplePowertrainControl",
  HIDE_DAMAGE: "damageApp",
}

function mockPage() {
  const styles = []
  globalThis.document = {
    createElement: () => ({ remove() { styles.splice(styles.indexOf(this), 1) } }),
    getElementById: id => styles.find(s => s.id === id) ?? null,
    head: { appendChild: el => styles.push(el) },
  }
  return styles
}

// The mod with the given flags turned off
function load(off = []) {
  let code = source
  for (const flag of off) {
    const changed = code.replace(`const ${flag} = true`, `const ${flag} = false`)
    assert.notEqual(changed, code, `${flag} is not on by default`)
    code = changed
  }
  return import(`data:text/javascript,${encodeURIComponent(code)}`)
}

test("hides all four by default", async () => {
  const styles = mockPage()
  const mod = await load()
  mod.onLoad()
  assert.equal(styles.length, 1)
  for (const app of Object.values(APPS)) assert.ok(styles[0].textContent.includes(`"${app}"`), app)
  assert.match(styles[0].textContent, /display: none !important/)
})

test("only ever hides the button of the powertrain app", async () => {
  const styles = mockPage()
  const mod = await load()
  mod.onLoad()
  for (const selector of styles[0].textContent.split("{")[0].split(",")) {
    if (selector.includes("simplePowertrainControl")) assert.match(selector.trim(), / \.ignition$/)
  }
})

for (const [flag, app] of Object.entries(APPS)) {
  test(`${flag} = false leaves ${app} alone`, async () => {
    const styles = mockPage()
    const mod = await load([flag])
    mod.onLoad()
    for (const other of Object.values(APPS)) {
      assert.equal(styles[0].textContent.includes(`"${other}"`), other !== app, other)
    }
  })
}

test("adds nothing with every flag off", async () => {
  const styles = mockPage()
  const mod = await load(Object.keys(APPS))
  mod.onLoad()
  assert.equal(styles.length, 0)
})

test("loading twice adds one stylesheet, unloading removes it", async () => {
  const styles = mockPage()
  const mod = await load()
  mod.onLoad()
  mod.onLoad()
  assert.equal(styles.length, 1)
  mod.onUnload()
  assert.equal(styles.length, 0)
  mod.onUnload()
})
