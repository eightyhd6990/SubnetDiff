#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const { TextDecoder } = require("node:util");
const { compare, checkPolicy } = require("./diff.js");

const MAX_BYTES = 16 * 1024 * 1024;
const usage = `Usage: node cli.js before.json after.json [options]
       node cli.js --demo [options]

  --network NAME    Required for raw btcli exports (e.g. finney).
  --max-reused N    Alert if more than N UIDs changed occupants.
  --watch HOTKEY    Alert on an absent, inactive or moved hotkey. Repeatable.
  --help            Show this help.

Snapshots must be UTF-8 JSON files up to 16 MiB each.
Exit codes: 0 clear, 1 invalid input, 2 policy alert.`;

function parse(args) {
  const files = [], watches = [];
  let network, limit, demo = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") {
      files.push(...args.slice(i + 1));
      break;
    }
    if (!arg.startsWith("-")) {
      files.push(arg);
      continue;
    }
    if (arg === "--demo" && !demo) {
      demo = true;
      continue;
    }
    if (!["--network", "--max-reused", "--watch"].includes(arg)) {
      throw new Error("Unknown or repeated option. Use --help for usage.");
    }
    const value = args[++i];
    if (!value || value.startsWith("--")) throw new Error("Missing value for " + arg + ".");
    if (arg === "--watch") {
      watches.push(value);
    } else if (arg === "--network") {
      if (network !== undefined || !/^[A-Za-z0-9_.-]{1,128}$/.test(value)) {
        throw new Error("Supply one valid network name.");
      }
      network = value;
    } else {
      if (limit !== undefined || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
        throw new Error("Supply one nonnegative integer for --max-reused.");
      }
      limit = Number(value);
    }
  }
  if (files.length !== (demo ? 0 : 2)) {
    throw new Error("Provide two snapshot paths or --demo. Use --help for usage.");
  }
  return { files, watches, network, limit, demo };
}

function readSnapshot(file, side) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new Error(side + " must be a regular file.");
    if (stat.size > MAX_BYTES) throw new Error(side + " exceeds 16 MiB.");
    // Limit the actual read too, in case a capture is still being written.
    const bytes = Buffer.alloc(stat.size + 1);
    let used = 0;
    while (used < bytes.length) {
      const n = fs.readSync(fd, bytes, used, bytes.length - used, null);
      if (n === 0) break;
      used += n;
    }
    if (used !== stat.size) throw new Error(side + " changed size while being read.");
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, used));
      return JSON.parse(text);
    } catch {
      throw new Error(side + " must contain valid UTF-8 JSON.");
    }
  } finally {
    fs.closeSync(fd);
  }
}

function main(args) {
  if (args.length === 1 && ["-h", "--help"].includes(args[0])) {
    console.log(usage);
    return 0;
  }
  const { files, watches, network, limit, demo } = parse(args);
  const { before, after } = demo ? require("./demo.js") : {
    before: readSnapshot(files[0], "Before"),
    after: readSnapshot(files[1], "After")
  };
  const report = compare(before, after, network);
  if (network !== undefined && network !== report.network) {
    throw new Error("Selected network does not match snapshot network.");
  }
  const alerts = checkPolicy(report, limit, watches);
  process.stdout.write(JSON.stringify({ ...report, alerts }) + "\n");
  return alerts.length ? 2 : 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error("SubnetDiff: " + error.message);
  process.exitCode = 1;
}
