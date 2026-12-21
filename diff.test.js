"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { normalize, compare, checkPolicy } = require("./diff.js");
const demo = require("./demo.js");

const row = (uid, hotkey, active = true, emission = 0, incentive = 0) =>
  ({ uid, hotkey, active, emission, incentive });
const snap = (block, ...neurons) => ({ network: "finney", netuid: 1, block, neurons });
const a = row(0, "A", false, 1, 0);
const b = row(1, "B", true, 1234567891, 1);
const before = snap(10, a, b);
const after = snap(11, b, a);
const raw = { netuid: 1, block: 10, num_uids: 2, hotkeys: ["A", "B"],
  active: [false, true], incentives: [0, 65535], emission: [1, 1234567891] };
const api = {
  _links: { self: { href: "https://api.tao.com/data/v1/subnets/1/metagraph" } },
  as_of_block: 11, as_of_time: "2026-12-20T00:00:00.000Z",
  _embedded: { neurons: [
    { uid: 0, hotkey: "A", active: false, incentive: 0, emission_alpha: "0.000000001" },
    { uid: 1, hotkey: "B", active: true, incentive: 1, emission_alpha: "1.234567891" },
  ] }
};

test("raw btcli, TAO API and rows give the same normalized values", () => {
  assert.deepEqual(normalize(raw, "Before", "finney"), before);
  assert.deepEqual(normalize(api), normalize(after));
  assert.deepEqual(compare(raw, api, "finney"), compare(before, after));
  assert.equal(normalize({ ...raw, incentives: [20, 300] }, "X", "test").neurons[1].incentive, 300 / 65535);
  assert.deepEqual(compare(before, after).changes.map(c => c.flags), [["unchanged"], ["unchanged"]]);
  assert.equal(after.neurons[0], b, "sorting must not mutate the caller's rows");
});

test("raw snapshots require a selected network and complete, bounded columns", () => {
  assert.throws(() => normalize(raw), /network/);
  for (const patch of [{ num_uids: 3 }, { active: [true] }, { emission: null },
    { incentives: [0, -1] }, { incentives: [65536, 0] }, { incentives: [0.1, 0] }]) {
    assert.throws(() => normalize({ ...raw, ...patch }, "A", "finney"));
  }
});

test("TAO API requires a valid self link and exact integer atomic units", () => {
  const broken = structuredClone(api);
  broken._links.self.href = "https://api.tao.com.example/data/v1/subnets/1/metagraph";
  assert.throws(() => normalize(broken));
  for (const value of ["-1", "0.0000000001", "1e-9", 0.2, "9007199.254740992", "NaN"]) {
    const data = structuredClone(api);
    data._embedded.neurons[0].emission_alpha = value;
    assert.throws(() => normalize(data));
  }
  const valid = structuredClone(api);
  valid._embedded.neurons[0].emission_alpha = "9007199.254740991";
  assert.equal(normalize(valid).neurons[0].emission, Number.MAX_SAFE_INTEGER);
});

test("swapped occupants keep their own deltas, movement and activity history", () => {
  const diff = compare(before, snap(12, row(0, "B", false, 1234567890, 0.25), row(1, "A", true, 2, 0.5)));
  assert.deepEqual(diff.counts, { joined: 0, left: 0, moved: 2, retained: 2, inactive: 1,
    reactivated: 1, activeBefore: 1, activeAfter: 1, sizeBefore: 2, sizeAfter: 2, reused: 2 });
  assert.deepEqual(diff.changes.map(c => c.flags), [
    ["moved", "reactivated", "metrics"], ["moved", "inactive", "metrics"]
  ]);
  assert.deepEqual(diff.changes.map(c => c.delta), [
    { emission: 1, incentive: 0.5 }, { emission: -1, incentive: -0.75 }
  ]);
  assert.deepEqual(diff.reused.map(r => [r.uid, r.previousNowAt, r.nextWasAt]), [[0, 1, 1], [1, 0, 0]]);
});

test("a left hotkey never inherits a replacement's metrics", () => {
  const diff = compare(before, snap(13, row(0, "C", true, 4), row(2, "B", true, b.emission, 1)));
  const [left, moved, joined] = diff.changes;
  assert.deepEqual([left.hotkey, left.flags, left.after, left.delta], ["A", ["left"], null, null]);
  assert.deepEqual([joined.hotkey, joined.flags, joined.before, joined.delta], ["C", ["joined"], null, null]);
  assert.deepEqual(moved.flags, ["moved"]);
  assert.equal(diff.counts.reused, 1);
  assert.equal(diff.reused[0].previousNowAt, null);
  assert.equal(diff.reused[0].nextWasAt, null);
});

test("growth and shrinkage are not reuse, and hotkeys are exact identifiers", () => {
  const keys = ["A", "a", "__proto__", "constructor"];
  const rows = keys.map((key, i) => row(i, key));
  const diff = compare(snap(0, rows[0]), snap(1, ...rows));
  assert.equal(diff.counts.joined, 3);
  assert.equal(diff.counts.reused, 0);
  assert.deepEqual(checkPolicy(diff, 0, keys), []);
  const shrink = compare(snap(1, ...rows), snap(2, rows[1]));
  assert.equal(shrink.counts.left, 3);
  assert.equal(shrink.counts.reused, 0);
  assert.equal(checkPolicy(shrink, 0, keys).length, 3);
});

test("policy is strictly above threshold and deduplicates repeated watches", () => {
  const diff = compare(before, snap(12, row(0, "B"), row(1, "C", false)));
  assert.deepEqual(checkPolicy(diff, 2), []);
  assert.equal(checkPolicy(diff, 1).length, 1);
  const alerts = checkPolicy(diff, undefined, ["A", "A", "B", "C", "never_seen"]);
  assert.equal(alerts.length, 4);
  assert.match(alerts[0], /A .*absent/);
  assert.match(alerts[1], /B .*moved to UID 0/);
  assert.match(alerts[2], /C .*inactive/);
  assert.match(alerts[3], /never_seen .*absent/);
  assert.throws(() => checkPolicy(diff, -1));
  assert.throws(() => checkPolicy(diff, undefined, ["<script>"]));
});

test("rejects malformed rows, duplicate identities and incompatible timelines", () => {
  for (const patch of [{ uid: 65536 }, { uid: -1 }, { uid: 1.5 }, { active: 1 },
    { hotkey: "" }, { hotkey: "bad key" }, { incentive: 2 }, { incentive: NaN },
    { emission: -1 }, { emission: 0.1 }, { emission: Number.MAX_SAFE_INTEGER + 1 }]) {
    assert.throws(() => normalize(snap(1, { ...a, ...patch })));
  }
  for (const invalid of [null, snap(1), snap(1, null), snap(1, a, row(0, "B")),
    snap(1, a, row(1, "A")), snap(-1, a), { ...before, netuid: 65536 }]) {
    assert.throws(() => normalize(invalid));
  }
  for (const later of [before, snap(5, a), { ...after, netuid: 0 }, { ...after, network: "test" }]) {
    assert.throws(() => compare(before, later));
  }
});

test("one full UID range retains accounting invariants under churn", () => {
  const N = 65536;
  const rows = Array.from({ length: N }, (_, i) => row(i, "k" + i, i % 2 === 0, i));
  const changed = rows.map(({ uid }, i) => row(uid,
    i % 4 === 0 ? "new" + i : "k" + ((i + 1) % N), i % 3 === 0, i + 1));
  const diff = compare({ ...before, neurons: rows }, { ...after, neurons: changed.reverse() });
  const c = diff.counts;
  assert.equal(c.retained + c.left, N);
  assert.equal(c.retained + c.joined, N);
  assert.equal(c.joined, N / 4);
  assert.equal(c.reused, N);
  assert.equal(c.moved, c.retained);
  assert.equal(diff.changes.length, N + N / 4);
  assert.equal(new Set(diff.changes.map(change => change.hotkey)).size, diff.changes.length);
  assert.equal(diff.reused.at(-1).uid, N - 1);
  assert.throws(() => normalize({ ...after, neurons: [...rows, a] }));
});

function invoke(args, code) {
  const proc = spawnSync(process.execPath, [path.join(__dirname, "cli.js"), ...args],
    { encoding: "utf8", timeout: 10000, maxBuffer: 4 * 1024 * 1024 });
  if (proc.error) throw proc.error;
  assert.equal(proc.status, code, proc.stderr);
  if (code === 1) {
    assert.equal(proc.stdout, "");
    assert.match(proc.stderr, /SubnetDiff:/);
    return proc.stderr;
  }
  assert.equal(proc.stderr, "");
  return JSON.parse(proc.stdout);
}

function fixturePair(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subnetdiff-"));
  const files = ["before graph.json", "after graph.json"].map(f => path.join(dir, f));
  t.after(() => {
    for (const f of files) if (fs.existsSync(f)) fs.unlinkSync(f);
    fs.rmdirSync(dir);
  });
  return files;
}

test("CLI demo emits the complete report for both policy statuses", () => {
  const report = compare(demo.before, demo.after);
  assert.deepEqual(invoke(["--demo"], 0), { ...report, alerts: [] });
  const alerts = checkPolicy(report, 0, ["absent", "test_CEDAR"]);
  assert.deepEqual(invoke(["--demo", "--max-reused", "0", "--watch", "absent",
    "--watch", "test_CEDAR", "--watch", "absent"], 2), { ...report, alerts });
});

test("CLI supports UTF-8 BOM and mixed btcli/TAO inputs", t => {
  const files = fixturePair(t);
  fs.writeFileSync(files[0], "\ufeff" + JSON.stringify(raw));
  fs.writeFileSync(files[1], JSON.stringify(api));
  invoke(files, 1);
  const args = [...files, "--network", "finney", "--max-reused", "0"];
  assert.deepEqual(invoke(args, 0), { ...compare(before, after), alerts: [] });
  assert.equal(invoke([...args, "--watch", "A"], 2).alerts.length, 1);
  invoke([...files, "--network", "test"], 1);
});

test("CLI handles a large report without truncation and respects an exact threshold", t => {
  const files = fixturePair(t);
  const count = 2048;
  const oldRows = Array.from({ length: count }, (_, i) => row(i, "k" + i));
  const newRows = oldRows.map((r, i) => ({ ...r, uid: (i + 1) % count }));
  fs.writeFileSync(files[0], JSON.stringify(snap(10, ...oldRows)));
  fs.writeFileSync(files[1], JSON.stringify(snap(11, ...newRows)));
  const report = invoke(["--max-reused", String(count), "--", ...files], 0);
  assert.equal(report.reused.length, count);
  assert.equal(report.changes.length, count);
  assert.deepEqual(report.alerts, []);
});

test("CLI accepts exactly 16 MiB and rejects larger files, malformed bytes or JSON", t => {
  const files = fixturePair(t);
  fs.writeFileSync(files[0], JSON.stringify(before).padEnd(16 * 1024 * 1024));
  fs.writeFileSync(files[1], JSON.stringify(after));
  assert.equal(invoke(files, 0).to, 11);
  fs.appendFileSync(files[0], " ");
  assert.match(invoke(files, 1), /16 MiB/);
  fs.writeFileSync(files[0], JSON.stringify(before));
  fs.writeFileSync(files[1], Buffer.concat([Buffer.from('{"meta":"'), Buffer.from([255]),
    Buffer.from('",' + JSON.stringify(after).slice(1))]));
  assert.match(invoke(files, 1), /UTF-8/);
  fs.writeFileSync(files[1], "{broken");
  assert.match(invoke(files, 1), /JSON/);
  fs.unlinkSync(files[1]);
  invoke(files, 1);
});

test("CLI invalid arguments always fail without a partial report", () => {
  for (const args of [[], ["--demo", "file"], ["--demo", "--watch"], ["--fake"],
    ["--demo", "--network", "finney"], ["--demo", "--watch", "a b"],
    ["--demo", "--max-reused", "-1"], ["--demo", "--max-reused", "1.0"],
    ["--demo", "--max-reused", "9007199254740992"], ["--demo", "--network", "--watch", "x"]]) {
    invoke(args, 1);
  }
});
