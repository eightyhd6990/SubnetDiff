"use strict";
// Shared by the browser and the CI command. No network, storage or SDK calls.
const SubnetDiff = (() => {
  const MAX_ROWS = 65536;
  const requireValue = (ok, msg) => { if (!ok) throw new Error(msg); };
  const safeInt = v => Number.isSafeInteger(v) && v >= 0;
  const token = v => typeof v === "string" && /^[A-Za-z0-9_.-]{1,128}$/.test(v);

  // Convert a whole-alpha decimal string before doing any floating-point arithmetic.
  function atoms(s) {
    requireValue(typeof s === "string" && /^\d{1,16}(?:\.\d{1,9})?$/.test(s), "Bad emission_alpha.");
    const [whole, fraction = ""] = s.split(".");
    return Number(whole + fraction.padEnd(9,"0"));
  }
  function normalize(raw, side = "Snapshot", rawNetwork) {
    const check = (ok, why) => requireValue(ok, side + " • " + why);
    check(raw && typeof raw === "object", "expected a JSON object.");
    if (Array.isArray(raw._embedded?.neurons)) {
      check(raw._embedded.neurons.length <= MAX_ROWS && raw._embedded.neurons.every(n => n && typeof n === "object"),
        "invalid TAO.com neuron list.");
      const match = /^https:\/\/api\.tao\.com\/data\/v1\/subnets\/(\d+)\/metagraph\/?$/.exec(raw._links?.self?.href);
      check(match, "expected the TAO.com metagraph self link.");
      raw = {network:"finney", netuid:Number(match[1]), block:raw.as_of_block,
        neurons:raw._embedded.neurons.map(n=>({hotkey:n.hotkey,uid:n.uid,active:n.active,
          incentive:n.incentive,emission:atoms(n.emission_alpha)}))};
    } else if (Array.isArray(raw.hotkeys)) {
      const {netuid, block, hotkeys, active, incentives, emission} = raw;
      check(rawNetwork, "raw btcli dumps need a network selection.");
      check(hotkeys.length <= MAX_ROWS && hotkeys.length === raw.num_uids && [active,incentives,emission].every(a =>
        Array.isArray(a) && a.length === raw.num_uids), "inconsistent btcli array sizes.");
      check(incentives.every(v => safeInt(v) && v <= 65535), "expected u16 incentives.");
      raw = {network:rawNetwork, netuid, block, neurons:hotkeys.map((hotkey,uid)=>({
        uid,hotkey,active:active[uid],incentive:incentives[uid]/65535,emission:emission[uid]}))};
    }
    const {network, netuid, block, neurons} = raw;
    check(token(network), "invalid network name.");
    check(safeInt(netuid) && netuid < MAX_ROWS, "invalid netuid.");
    check(safeInt(block), "block must be a nonnegative integer.");
    check(Array.isArray(neurons) && neurons.length > 0 && neurons.length <= MAX_ROWS,
      "expected 1–65,536 rows in neurons. Use a complete export.");
    const keys = new Set(), ids = new Set();
    const rows = neurons.map((row,i) => {
      check(row && typeof row === "object", "bad row " + (i+1));
      const {hotkey, uid, active, emission, incentive} = row;
      check(token(hotkey), "bad hotkey at row " + (i+1));
      check(safeInt(uid) && uid < MAX_ROWS, "bad UID at row " + (i+1));
      check(!keys.has(hotkey), "duplicate hotkey at UID " + uid);
      check(!ids.has(uid), "duplicate UID " + uid);
      check(typeof active === "boolean", "expected active to be true or false at UID " + uid);
      check(safeInt(emission), "invalid atomic emission at UID " + uid);
      check(Number.isFinite(incentive) && incentive >= 0 && incentive <= 1, "invalid incentive at UID " + uid);
      keys.add(hotkey); ids.add(uid);
      return {hotkey, uid, active, emission, incentive};
    });
    return {network, netuid, block, neurons:rows.sort((a,b) => a.uid-b.uid)};
  }

  function compare(before, after, rawNetwork) {
    const a = normalize(before, "Before",rawNetwork), b = normalize(after, "After",rawNetwork);
    requireValue(a.network === b.network, "Select snapshots from the same network.");
    requireValue(a.netuid === b.netuid, "Select snapshots from the same subnet.");
    requireValue(a.block < b.block, "The second block must be later than the first.");
    const index = (s,field) => new Map(s.neurons.map(row => [row[field], row]));
    const oldKey = index(a,"hotkey"), newKey = index(b,"hotkey");
    const oldUid = index(a,"uid"), newUid = index(b,"uid");
    const reused = [];
    for (const [uid,prev] of oldUid) {
      const next = newUid.get(uid);
      if (next && prev.hotkey !== next.hotkey) {
        reused.push({uid, before:prev, after:next, previousNowAt:newKey.get(prev.hotkey)?.uid ?? null,
          nextWasAt:oldKey.get(next.hotkey)?.uid ?? null});
      }
    }
    const changes = [];
    const counts = {joined:0, left:0, moved:0, inactive:0, reactivated:0, retained:0,
      activeBefore:a.neurons.filter(r=>r.active).length, activeAfter:b.neurons.filter(r=>r.active).length,
      sizeBefore:a.neurons.length, sizeAfter:b.neurons.length, reused:reused.length};
    for (const key of new Set([...oldKey.keys(),...newKey.keys()])) {
      const prev = oldKey.get(key) ?? null, next = newKey.get(key) ?? null;
      const flags = [];
      let delta = null;
      if (!prev) { flags.push("joined"); counts.joined++; }
      else if (!next) { flags.push("left"); counts.left++; }
      else {
        counts.retained++;
        if (prev.uid !== next.uid) { flags.push("moved"); counts.moved++; }
        if (prev.active !== next.active) {
          if (next.active) { flags.push("reactivated"); counts.reactivated++; }
          else { flags.push("inactive"); counts.inactive++; }
        }
        delta = {emission:next.emission-prev.emission, incentive:next.incentive-prev.incentive};
        if (delta.emission || delta.incentive) flags.push("metrics");
      }
      if (!flags.length) flags.push("unchanged");
      changes.push({hotkey:key, before:prev, after:next, flags, delta});
    }
    return {version:1, network:a.network, netuid:a.netuid, from:a.block, to:b.block,
      counts, reused, changes};
  }
  function checkPolicy(report, limit, watches = []) {
    requireValue(limit === undefined || safeInt(limit), "Invalid reuse threshold.");
    const alerts = [];
    if (limit !== undefined && report.counts.reused > limit) alerts.push(report.counts.reused + " UIDs changed occupants (limit " + limit + ").");
    const byKey = new Map(report.changes.map(row => [row.hotkey, row]));
    for (const key of new Set(watches)) {
      requireValue(token(key), "Invalid watch key.");
      const row = byKey.get(key);
      if (!row?.after) alerts.push(key + " is absent in the later snapshot.");
      else if (!row.after.active) alerts.push(key + " is inactive in the later snapshot.");
      else if (row.flags.includes("moved")) alerts.push(key + " moved to UID " + row.after.uid + ".");
    }
    return alerts;
  }
  return {normalize, compare, checkPolicy};
})();
if (typeof module !== "undefined" && module.exports) module.exports = SubnetDiff;

