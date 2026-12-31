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
  HIDE_MINIMAP: "navigation",
}

let lua // the Lua code sent to the game

function mockPage() {
  const styles = []
  lua = []
  globalThis.bngApi = { engineLua: code => lua.push(code) }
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

test("hides all five by default", async () => {
  const styles = mockPage()
  const mod = await load()
  mod.onLoad()
  assert.equal(styles.length, 1)
  for (const app of Object.values(APPS)) assert.ok(styles[0].textContent.includes(`"${app}"`), app)
  assert.match(styles[0].textContent, /display: none !important/)
})

test("hides nothing else, and nothing in the layout editor", async () => {
  const styles = mockPage()
  const mod = await load()
  mod.onLoad()
  const selectors = styles[0].textContent.split("{")[0].split(",").map(s => s.trim())
  const editor = ".ui-apps-overlay:not(.ui-apps-overlay-interactive) "
  const inOverlay = selectors.filter(s => s.startsWith(editor))
  assert.deepEqual(inOverlay.map(s => s.match(/data-app-name="(\w+)" i/)[1]), Object.values(APPS))
  for (const s of selectors) assert.ok(s.startsWith(editor) || s.startsWith(".taxi-hud "), s)
})

test("takes down a minimap the game is already drawing", async () => {
  mockPage()
  const mod = await load()
  mod.onLoad()
  assert.equal(lua.length, 1)
  assert.match(lua[0], /ui_apps_minimap_minimap\.hide\(\)/)

  mockPage()
  const shown = await load(["HIDE_MINIMAP"])
  shown.onLoad()
  assert.equal(lua.length, 0)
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
