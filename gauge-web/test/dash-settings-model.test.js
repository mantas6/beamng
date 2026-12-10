import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defaultSettings, mergeSettings, validateSettings } from "../server/settings.js";
import {
  FORM_SECTIONS, INSTALL_DEFAULTS, buildPatch, editedPaths, fieldForError, formValues, getPath, installCommand, offersStyleChoice, parseField,
  reconcile,
} from "../public/js/dash/settings-model.js";
import { STYLES } from "../public/js/dash/styles/list.js";
import { connectionMessage, createStatusDelay } from "../public/js/dash/status-line.js";

const { connection, server } = FORM_SECTIONS;

describe("settings form model", () => {
  it("covers only real settings paths", () => {
    const s = defaultSettings();
    for (const f of [...connection, ...server]) assert.notEqual(getPath(s, f.path), undefined, f.path);
  });

  it("turns settings into form values and back", () => {
    const values = formValues(defaultSettings(), connection);
    assert.deepEqual(values, {
      "outgauge.enabled": true, "outgauge.port": "4444", "mod.enabled": true, "mod.port": "4445", "mod.targetHost": "127.0.0.1", demo: false,
    });
    const field = connection.find((f) => f.path === "mod.port");
    assert.equal(parseField(field, " 4446 "), 4446);
    assert.equal(parseField(field, "44a"), "44a", "non-numeric ports go to the server as typed");
    assert.equal(parseField(connection.find((f) => f.path === "mod.targetHost"), " 192.168.1.50 "), "192.168.1.50");
  });

  it("builds a nested patch of only the edited fields", () => {
    const baseline = formValues(defaultSettings(), connection);
    assert.equal(buildPatch(connection, { ...baseline }, baseline), null);
    assert.equal(buildPatch(connection, { ...baseline, "outgauge.port": " 4444" }, baseline), null, "whitespace is not an edit");
    const patch = buildPatch(connection, { ...baseline, "outgauge.port": "4450", "mod.targetHost": "192.168.1.50", demo: true }, baseline);
    assert.deepEqual(patch, { outgauge: { port: 4450 }, mod: { targetHost: "192.168.1.50" }, demo: true });
    assert.doesNotThrow(() => validateSettings(mergeSettings(defaultSettings(), patch)), "the server accepts it");
  });

  it("keeps edited fields and updates the rest when settings change elsewhere", () => {
    const before = defaultSettings();
    const baseline = formValues(before, connection);
    const values = { ...baseline, "outgauge.port": "45" }; // half typed
    const incoming = { ...before, outgauge: { enabled: false, port: 4460 }, mod: { ...before.mod, port: 4470 } };
    const next = reconcile(connection, values, baseline, incoming);
    assert.equal(next.values["outgauge.port"], "45", "edited field kept");
    assert.equal(next.values["outgauge.enabled"], false, "untouched checkbox follows");
    assert.equal(next.values["mod.port"], "4470", "untouched port follows");
    assert.deepEqual(next.baseline, formValues(incoming, connection));
    assert.deepEqual(editedPaths(connection, next.values, next.baseline), ["outgauge.port"]);
  });

  it("an edit that matches the incoming value is no longer an edit", () => {
    const baseline = formValues(defaultSettings(), server);
    const values = { ...baseline, "http.port": "8600" };
    const next = reconcile(server, values, baseline, { ...defaultSettings(), http: { host: "0.0.0.0", port: 8600 } });
    assert.deepEqual(editedPaths(server, next.values, next.baseline), []);
  });

  it("finds the field a server message is about", () => {
    assert.equal(fieldForError("outgauge.port must be an integer from 1 to 65535", connection), "outgauge.port");
    assert.equal(fieldForError("mod.targetHost must be a host name or IP address", connection), "mod.targetHost");
    assert.equal(fieldForError("outgauge.port and mod.port must be different", connection), "outgauge.port");
    assert.equal(fieldForError("http.port must be an integer from 1 to 65535", connection), null);
    assert.equal(fieldForError("request body must be valid JSON", server), null);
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
  it("leaves out flags equal to the script defaults", () => {
    assert.equal(installCommand({ targetHost: INSTALL_DEFAULTS.host, port: INSTALL_DEFAULTS.port }), "scripts/install-mod.sh");
    assert.equal(installCommand({ targetHost: "192.168.1.50", port: 4445 }), "scripts/install-mod.sh --host 192.168.1.50");
    assert.equal(installCommand({ targetHost: "127.0.0.1", port: 5000 }), "scripts/install-mod.sh --port 5000");
    assert.equal(installCommand({ targetHost: "game-pc.local", port: 5000 }), "scripts/install-mod.sh --host game-pc.local --port 5000");
  });

  it("matches the defaults of the settings and of the script", async () => {
    const { readFile } = await import("node:fs/promises");
    const script = await readFile(new URL("../scripts/install-mod.sh", import.meta.url), "utf8");
    assert.match(script, new RegExp(`DEFAULT_HOST="${INSTALL_DEFAULTS.host.replaceAll(".", "\\.")}"`));
    assert.match(script, new RegExp(`DEFAULT_PORT="${INSTALL_DEFAULTS.port}"`));
    assert.equal(defaultSettings().mod.targetHost, INSTALL_DEFAULTS.host);
    assert.equal(defaultSettings().mod.port, INSTALL_DEFAULTS.port);
  });

  it("quotes anything a shell would split", () => {
    assert.equal(installCommand({ targetHost: "a'b;c", port: 4445 }), `scripts/install-mod.sh --host 'a'\\''b;c'`);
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
