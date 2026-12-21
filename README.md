# SubnetDiff

**Track a hotkey through a slot change.** SubnetDiff compares two Bittensor metagraph snapshots locally. It explains changes for each UID, matches public hotkeys across blocks and exports a report for review or automated checks.

[Watch the 47-second captioned demo](https://raw.githubusercontent.com/eightyhd6990/SubnetDiff/main/SubnetDiff-Demo.mp4) · [Read the Track 2 pitch](PITCH.md) · [Download the project](https://github.com/eightyhd6990/SubnetDiff/archive/refs/heads/main.zip)

## Try it in a minute

Extract the project and open **index.html** in a modern browser. The demo requires no server, package, account, wallet or network connection.

1. Inspect UID 7. The simulated emission falls from 0.95 to 0.05 α in that slot. The apparent 94.7% drop compares two different keys. Select **Joined or left** to see why neither has a delta.
2. Select UID 3 and choose **Moved**. DELTA moved from UID 3 to 5. Its own reading went from 0.23 to 0.22 α. FLINT moved the other way.
3. Choose **Active flag changed**. Two changes cancel in the aggregate count.
4. Use **Export JSON** to save the full result. Filters affect only the display.

The invented hotkeys in this exercise are intentionally short. No live participant is depicted in the training case.

## Compare public snapshots

Use complete snapshots of the same subnet, chain and data source. Each input must be UTF-8 JSON, up to 16 MiB. **Import snapshots** accepts three shapes.

### 1. Public TAO.com Data API

Download the [latest subnet 1 metagraph](https://api.tao.com/data/v1/subnets/1/metagraph) twice, several minutes apart. Save each full response to its own new JSON file. Check that the second `as_of_block` is greater. Cached blocks may repeat. The API has no historical selector here. Respect [rate limits](https://docs.tao.com/data/). A download contacts TAO.com. The viewer itself makes no network requests.

The adapter uses the API self link for netuid, labels the chain finney and reads `_embedded.neurons`. It converts decimal `emission_alpha` strings into exact integer atomic values before computing differences. See the [API schema](https://docs.tao.com/data/api/).

### 2. Bittensor v11 raw JSON

In a shell with the [v11 CLI](https://www.bittensor.com/docs/query/metagraph), save the output at two heights using different filenames. This example uses PowerShell 7.

```powershell
btcli query metagraph --netuid 1 --json | Set-Content -Encoding utf8 first.json
# Wait for a later block before the second capture.
btcli query metagraph --netuid 1 --json | Set-Content -Encoding utf8 second.json
node cli.js first.json second.json --network finney
```

Specify the correct network for raw dumps. The array format does not independently prove the chain. The parser expects block, netuid, num_uids, hotkeys, active, incentives (u16) and emission (integer atoms). UID is the array index. This path targets the v11 raw schema. Older tabular exports may be incompatible.

### 3. Normalized snapshots

With the optional [Bittensor 11.x SDK](https://pypi.org/project/bittensor/11.3.15/) in a separate Python environment, capture two available blocks. For historical blocks, use an archive endpoint with suitable retention. Pick previously unused file paths.

```console
python capture.py --network archive --netuid 1 --block 9765407 --out a.json
python capture.py --network archive --netuid 1 --block 9765415 --out b.json
node cli.js a.json b.json --max-reused 0
```

The adapter queries a public metagraph. No wallet is opened. A normalized file looks like this minimal fictional example.

```json
{"network":"demo","netuid":17,"block":101,"neurons":[{"uid":7,"hotkey":"test_HAZEL","active":true,"incentive":0.25,"emission":950000000}]}
```

Use nonnegative safe integers for block and atomic emission, 16-bit unsigned integers for netuid and uid and a score from 0 through 1 for incentive. Identifiers are case sensitive. Each snapshot must have unique UIDs and unique hotkeys.

## Run in automation

Node.js 22 or newer is recommended. No npm install is required.

```console
node cli.js --demo
node cli.js --demo --max-reused 0 --watch test_HAZEL
node cli.js --help
node --test diff.test.js
python -B -m unittest discover -s . -p test_capture.py
```

The second command deliberately exits 2. A watched key triggers an alert if it is missing, inactive or has moved. Repeat `--watch` to track multiple keys. Set `--max-reused N` to alert only when more than N UIDs change occupants. Exit 0 means the policy passed. Exit 1 indicates invalid inputs or a read error. Both 0 and 2 write the complete JSON report to standard output. Preserve the report even when a check flags changes.

## Interpretation and limitations

* The shared engine builds two indexes per snapshot, one by UID and one by hotkey. It sorts by UID for stable ordering. Storage is linear in the number of keys. Parsing and sorting take O(n log n). After sorting, the joins are linear.
* The report contains counts, reassigned UIDs and per-key records. New and departed keys have a null delta. A two-way swap contributes two reassignments and two moved keys, with no joins or departures. Counts overlap when a key both moves and changes activity.
* [Registration and eviction](https://www.bittensor.com/docs/guides/mining) can change who occupies a UID. A hotkey identifies a public key, not a person. Two snapshots alone cannot establish why an occupant changed or rule out intermediate changes. A partial export can mimic departures. Treat the same netuid across a subnet reset with caution.
* The active flag is a raw chain field. Inactive rows can have positive emissions. Emission is a snapshot value, not a wallet balance or payment during the interval. Deltas stay in atomic units in JSON. The viewer displays 10⁹ atoms per α for alpha-denominated subnets. Use a non-root subnet. Displayed incentive differences are rounded.
* Always compare exports from the same source and network. The parser checks labels and rejects malformed rows. It cannot authenticate a file. Public keys appear in reports. Review them before sharing.

## Verification and project history

On 20 December 2026 the browser and JavaScript importer were checked against public TAO.com subnet 1 snapshots at blocks 9,765,407 and 9,765,415. Both contained 256 hotkeys. All 256 matched with zero replacements. The included synthetic case exercises changes absent in that pair. Node tests include the 65,536 UID boundary, unit conversions, swapped occupants, policy exits and invalid files. Python tests use a simulated SDK. Neither the optional live Python SDK nor the raw CLI executable was run in this verification.

This prototype was created on 20 December 2026 for the 2026 Bittensor Global Hackathon developer tools track. OpenAI Codex generated the implementation, tests, demonstration and documentation. No previous competition project or pre-existing project code was imported.

The code is available under the [MIT License](LICENSE).

