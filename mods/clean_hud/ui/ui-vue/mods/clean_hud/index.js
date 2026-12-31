// Hides HUD elements while driving. Set one to false to show it again.
const HIDE_CLUSTER = true // tachometer and speedometer
const HIDE_BOOST_GAUGE = true // shown on cars with a turbo or supercharger
const HIDE_START_STOP_BUTTON = true // the buttons around it stay
const HIDE_DAMAGE = true // the car diagram that lights up damaged parts

// The game wraps every UI app in an element with its name, so one stylesheet
// covers all layouts, the player's own included, and changes none of them.
const APPS = [
  HIDE_CLUSTER && '[data-app-name="tacho2" i]',
  HIDE_BOOST_GAUGE && '[data-app-name="forcedInduction" i]',
  HIDE_START_STOP_BUTTON && '[data-app-name="simplePowertrainControl" i] .ignition',
  HIDE_DAMAGE && '[data-app-name="damageApp" i]',
].filter(Boolean)

// The app layer, except while the layout editor is moving an app, so that the
// hidden ones can still be placed, and the taxi screen, which has a cluster of
// its own.
const SCREENS = [".ui-apps-overlay:not(.ui-apps-overlay-interactive)", ".taxi-hud"]

const STYLE_ID = "clean-hud-style"

export function onUnload() {
  document.getElementById(STYLE_ID)?.remove()
}

export function onLoad() {
  onUnload() // two loads can overlap when the game starts
  if (!APPS.length) return
  const style = document.createElement("style")
  style.id = STYLE_ID
  const selectors = SCREENS.flatMap(screen => APPS.map(app => `${screen} ${app}`))
  // !important: the apps set display on their own elements
  style.textContent = `${selectors.join(",\n")} { display: none !important; }`
  document.head.appendChild(style)
}
