# SubnetDiff

**2026 Bittensor Global Hackathon · Track 2 · Developer Tools & Infrastructure**

## One-sentence description

SubnetDiff follows a participant's public hotkey across two metagraph snapshots so operators can distinguish a real change in that key's metrics from a change of occupant in a numbered slot.

## Problem and demonstration

An operator investigates what looks like a 94.7% fall in emission at UID 7. The demo shows that HAZEL left and MAPLE took the same slot. A chart grouped only by UID would splice their histories together. In a second case two hotkeys exchange slots. The program follows DELTA to UID 5 and measures its actual change of −0.01 α.

## What works today

The local viewer explains slot changes, filters the participant history and exports JSON. The same engine runs in Node.js, where operators can watch specific hotkeys and set a threshold for changed occupants. Three import paths support public TAO.com responses, raw Bittensor v11 arrays and normalized SDK snapshots.

We tested real public subnet 1 snapshots eight blocks apart, then tested manufactured changes with known answers. The real snapshots showed no churn. The examples above are simulated. A reviewer can check the result offline without a wallet, server or installed packages. The optional SDK adapter has mock coverage.

## Who would adopt it

Start with subnet maintainers and validator operators investigating changes after an epoch or software release. Publish the local viewer, comparison engine and examples together. Invite three operators to replay past incidents and compare their existing workflow with a hotkey-based report. Ask each to measure minutes to identify the affected key, missed changes and false alarms. No pilots or customers are claimed.

## Path to a sustainable tool

Keep local comparisons free and open source. Ship a sample CI workflow and collect reproducible bug reports. Validate whether teams want a paid managed service for scheduled public snapshots, retention and shared alerts. Test willingness to pay before investing in hosting. The next technical milestones are reproducible cross-source checks, recorded SDK integration tests, and a time series view that makes gaps in history visible.

## Authorship and scope

The project was generated with OpenAI Codex on 20 December 2026, including code, tests, copy and the captioned recording. It uses published data formats and did not incorporate an earlier project. It reads public data only and makes no on-chain transactions. No testnet subnet was deployed.

