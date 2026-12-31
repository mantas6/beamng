import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(root, "scripts/install-mod.sh");
const hasBash = !spawnSync("bash", ["--version"]).error;
const skip = hasBash ? false : "bash not found";

const tmp = hasBash ? mkdtempSync(path.join(os.tmpdir(), "gauge-web install ")) : "";
after(() => tmp && rmSync(tmp, { recursive: true, force: true }));

// A fake `trash` first on PATH, so removals are recorded and never reach the real trash.
const shims = path.join(tmp, "shims");
if (hasBash) {
  mkdirSync(shims);
  writeFileSync(path.join(shims, "trash"), '#!/bin/sh\necho "$@" >> "$(dirname "$0")/trash.log"\nrm -rf -- "$@"\n');
  chmodSync(path.join(shims, "trash"), 0o755);
}

let n = 0;
/** A fresh fake home; `dirs` are created relative to it. */
function home(...dirs) {
  const h = path.join(tmp, `home ${++n}`);
  for (const d of dirs) mkdirSync(path.join(h, d), { recursive: true });
  return h;
}

function run(h, ...args) {
  const res = spawnSync("bash", [script, ...args], {
    encoding: "utf8",
    env: { PATH: `${shims}:${process.env.PATH}`, HOME: h },
  });
  return { code: res.status, out: res.stdout + res.stderr };
}

const PROTON = ".local/share/Steam/steamapps/compatdata/284160/pfx/drive_c/users/steamuser/AppData/Local/BeamNG/BeamNG.drive";
const SENDERS = ["lua/vehicle/protocols/gaugeweb.lua", "lua/ge/extensions/gaugewebNav.lua"];
const installed = (userDir) => path.join(userDir, "mods/unpacked/gaugeweb", SENDERS[0]);

/** Every file that sends has exactly these two destination lines, and is otherwise the repo's. */
function assertDestination(userDir, host, port) {
  for (const file of SENDERS) {
    const lines = readFileSync(path.join(userDir, "mods/unpacked/gaugeweb", file), "utf8").split("\n");
    const source = readFileSync(path.join(root, "../mods/gaugeweb", file), "utf8").split("\n");
    assert.deepEqual(lines.filter((l) => /^local TARGET_/.test(l)), [`local TARGET_HOST = "${host}"`, `local TARGET_PORT = ${port}`], file);
    assert.deepEqual(lines.filter((l) => !/^local TARGET_/.test(l)), source.filter((l) => !/^local TARGET_/.test(l)), file);
  }
}

describe("install-mod.sh", { skip }, () => {
  it("installs into the highest version folder of the native build", () => {
    const h = home(".local/share/BeamNG.drive/0.9", ".local/share/BeamNG.drive/0.34", ".local/share/BeamNG.drive/notes");
    const r = run(h);
    assert.equal(r.code, 0, r.out);
    const user = path.join(h, ".local/share/BeamNG.drive/0.34");
    assert.match(r.out, new RegExp(`Using BeamNG.drive user folder: ${user}`));
    assertDestination(user, "127.0.0.1", 4445);
    assert.ok(existsSync(path.join(user, "mods/unpacked/gaugeweb/scripts/gaugeweb/modScript.lua")));
  });

  it("prefers current/ in a Proton prefix and writes host and port", () => {
    const h = home(`${PROTON}/current`, `${PROTON}/0.35`);
    const r = run(h, "--host", "192.0.2.10", "--port", "5005");
    assert.equal(r.code, 0, r.out);
    assertDestination(path.join(h, PROTON, "current"), "192.0.2.10", 5005);
  });

  it("finds extra Steam libraries from libraryfolders.vdf", () => {
    const h = home(".local/share/Steam/steamapps");
    const lib = path.join(h, "games disk/Steam Library");
    const user = path.join(lib, "steamapps/compatdata/284160/pfx/drive_c/users/steamuser/AppData/Local/BeamNG.drive");
    mkdirSync(user, { recursive: true });
    writeFileSync(
      path.join(h, ".local/share/Steam/steamapps/libraryfolders.vdf"),
      `"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"${h}/.local/share/Steam"\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"${lib}"\n\t}\n}\n`,
    );
    const r = run(h);
    assert.equal(r.code, 0, r.out);
    assert.ok(existsSync(installed(user)));
  });

  it("stops and lists candidates when several are found", () => {
    const h = home(".local/share/BeamNG.drive/current", `${PROTON}/current`);
    const r = run(h);
    assert.equal(r.code, 1);
    assert.match(r.out, /several/);
    assert.match(r.out, /--user-dir/);
    assert.ok(!existsSync(path.join(h, ".local/share/BeamNG.drive/current/mods")));
  });

  it("explains how to find the folder when none is found", () => {
    const r = run(home(".local/share"));
    assert.equal(r.code, 1);
    assert.match(r.out, /Manage User Folder/);
  });

  it("supports --user-dir with spaces, --dry-run, reinstall and --uninstall", () => {
    const user = path.join(home(), "My Games/BeamNG user");
    mkdirSync(path.join(user, "mods/unpacked/othermod"), { recursive: true });
    writeFileSync(path.join(user, "mods/unpacked/othermod/keep.txt"), "x");

    const dry = run(user, "--user-dir", user, "--dry-run");
    assert.equal(dry.code, 0, dry.out);
    assert.match(dry.out, /\[dry-run\]/);
    for (const file of SENDERS) assert.ok(dry.out.includes(`in ${path.join(user, "mods/unpacked/gaugeweb", file)}\n`), file);
    assert.ok(!existsSync(path.join(user, "mods/unpacked/gaugeweb")));

    assert.equal(run(user, "--user-dir", user).code, 0);
    writeFileSync(path.join(user, "mods/unpacked/gaugeweb/stale.txt"), "old");
    const again = run(user, "--user-dir", user, "--port", "4446");
    assert.equal(again.code, 0, again.out);
    assert.ok(!existsSync(path.join(user, "mods/unpacked/gaugeweb/stale.txt")), "old copy replaced");
    assertDestination(user, "127.0.0.1", 4446);
    assert.match(readFileSync(path.join(shims, "trash.log"), "utf8"), /mods\/unpacked\/gaugeweb$/m);

    const dryUn = run(user, "--user-dir", user, "--uninstall", "--dry-run");
    assert.equal(dryUn.code, 0);
    assert.ok(existsSync(installed(user)));

    const un = run(user, "--user-dir", user, "--uninstall");
    assert.equal(un.code, 0, un.out);
    assert.ok(!existsSync(path.join(user, "mods/unpacked/gaugeweb")));
    assert.ok(existsSync(path.join(user, "mods/unpacked/othermod/keep.txt")), "other mods untouched");
    assert.equal(run(user, "--user-dir", user, "--uninstall").code, 0, "uninstall twice is fine");
  });

  it("rejects bad options", () => {
    const user = home("ud");
    const dir = path.join(user, "ud");
    for (const args of [
      ["--host", "256.1.1.1"], ["--host", "1.2.3"], ["--host", "a b"], ["--host", 'x";os.exit()--'], ["--host", ""],
      ["--port", "0"], ["--port", "65536"], ["--port", "12ab"], ["--port", "-1"],
      ["--user-dir", path.join(user, "missing")], ["--bogus"], ["--port"],
    ]) {
      const r = run(user, "--user-dir", dir, ...args);
      assert.equal(r.code, 1, `${args.join(" ")}: ${r.out}`);
    }
    assert.ok(!existsSync(path.join(dir, "mods")));
    assert.equal(run(user, "--help").code, 0);
  });
});
