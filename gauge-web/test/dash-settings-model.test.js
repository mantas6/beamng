import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_CONFIG } from "../server/config.js";
import { defaultSettings, mergeSettings, validateSettings } from "../server/settings.js";
import {
  FORM_SECTIONS, INSTALL_DEFAULT_PORT, buildPatch, editedPaths, fieldForError, formValues, getPath, installCommand, offersStyleChoice,
  reconcile,
} from "../public/js/dash/settings-model.js";
import { STYLES } from "../public/js/dash/styles/list.js";
import { connectionMessage, createStatusDelay } from "../public/js/dash/status-line.js";

const { connection } = FORM_SECTIONS;

describe("settings form model", () => {
  it("covers only real settings paths", () => {
    const s = defaultSettings();
    for (const sectionFields of Object.values(FORM_SECTIONS)) {
      for (const f of sectionFields) assert.notEqual(getPath(s, f.path), undefined, f.path);
    }
  });

  it("turns settings into form values", () => {
    assert.deepEqual(formValues(defaultSettings(), connection), { "outgauge.enabled": true, "mod.enabled": true, demo: false });
  });

  it("builds a nested patch of only the edited fields", () => {
    const baseline = formValues(defaultSettings(), connection);
    assert.equal(buildPatch(connection, { ...baseline }, baseline), null);
    const patch = buildPatch(connection, { ...baseline, "outgauge.enabled": false, demo: true }, baseline);
    assert.deepEqual(patch, { outgauge: { enabled: false }, demo: true });
    assert.doesNotThrow(() => validateSettings(mergeSettings(defaultSettings(), patch)), "the server accepts it");
  });

  it("keeps edited fields and updates the rest when settings change elsewhere", () => {
    const before = defaultSettings();
    const baseline = formValues(before, connection);
    const values = { ...baseline, demo: true };
    const incoming = { ...before, outgauge: { enabled: false } };
    const next = reconcile(connection, values, baseline, incoming);
    assert.equal(next.values.demo, true, "edited field kept");
    assert.equal(next.values["outgauge.enabled"], false, "untouched checkbox follows");
    assert.deepEqual(next.baseline, formValues(incoming, connection));
    assert.deepEqual(editedPaths(connection, next.values, next.baseline), ["demo"]);
  });

  it("an edit that matches the incoming value is no longer an edit", () => {
    const baseline = formValues(defaultSettings(), connection);
    const values = { ...baseline, demo: true };
    const next = reconcile(connection, values, baseline, { ...defaultSettings(), demo: true });
    assert.deepEqual(editedPaths(connection, next.values, next.baseline), []);
  });

  it("finds the field a server message is about", () => {
    assert.equal(fieldForError("demo must be true or false", connection), "demo");
    assert.equal(fieldForError("mod.enabled must be true or false", connection), "mod.enabled");
    assert.equal(fieldForError('unknown setting "mod.port"', connection), null);
    assert.equal(fieldForError("request body must be valid JSON", connection), null);
  });
});

describe("dashboard style choice", () => {
  it("is offered only when there is more than one style", () => {
    assert.equal(offersStyleChoice([]), false);
    assert.equal(offersStyleChoice([{ id: "a", label: "A" }]), false);
    assert.equal(offersStyleChoice([{ id: "a", label: "A" }, { id: "b", label: "B" }]), true);
    assert.equal(offersStyleChoice(STYLES), STYLES.length > 1);
  });
});

describe("install command", () => {
  it("names the port only when it is not the script default", () => {
    assert.equal(installCommand(INSTALL_DEFAULT_PORT), "scripts/install-mod.sh");
    assert.equal(installCommand(5000), "scripts/install-mod.sh --port 5000");
  });

  it("matches the defaults of the server and of the script", async () => {
    const { readFile } = await import("node:fs/promises");
    const script = await readFile(new URL("../scripts/install-mod.sh", import.meta.url), "utf8");
    assert.match(script, new RegExp(`DEFAULT_PORT="${INSTALL_DEFAULT_PORT}"`));
    assert.equal(DEFAULT_CONFIG.modPort, INSTALL_DEFAULT_PORT);
  });
});

describe("connection status line", () => {
  it("names the problem, or nothing while data flows", () => {
    assert.equal(connectionMessage("connecting", null), "No connection to server");
    assert.equal(connectionMessage("closed", { source: "mod" }), "No connection to server");
    assert.equal(connectionMessage("open", null), "Waiting for game data");
    assert.equal(connectionMessage("open", { source: null }), "Waiting for game data");
    assert.equal(connectionMessage("open", { source: "demo" }), null);
  });

  it("waits before showing, switches and clears at once", () => {
    const d = createStatusDelay(1500);
    assert.equal(d.update("No connection to server", 0), null);
    assert.equal(d.update("No connection to server", 1499), null);
    assert.equal(d.update("No connection to server", 1500), "No connection to server");
    assert.equal(d.update("Waiting for game data", 1600), "Waiting for game data");
    assert.equal(d.update(null, 1700), null);
    assert.equal(d.update("Waiting for game data", 1800), null, "a new problem waits again");
  });
});
