"""Export a public Bittensor v11 metagraph for SubnetDiff.

Example: python capture.py --netuid 1 --out first.json

Use --network archive for older Finney blocks. The SDK normalizes incentive
to [0, 1]. Emission stays in the subnet's integer base units (Balance.rao).
See https://www.bittensor.com/docs/concepts/client and
https://www.bittensor.com/docs/concepts/money.
"""

import argparse
import json
import re
from pathlib import Path


NETWORKS = ("finney", "archive", "test", "local")
MAX_SAFE_INTEGER = (1 << 53) - 1  # Browser JSON numbers must preserve exact integers.


def _uint(value, field, maximum=MAX_SAFE_INTEGER):
    if type(value) is not int or not 0 <= value <= maximum:
        raise ValueError(f"Invalid {field}: {value!r}")
    return value


def _neurons(graph, netuid):
    rows = []
    uids, hotkeys = set(), set()
    for neuron in graph:
        uid = _uint(neuron.uid, "uid", 65535)
        key = neuron.hotkey
        if not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9_.-]{1,128}", key):
            raise ValueError(f"Invalid public hotkey at UID {uid}")
        if uid in uids or key in hotkeys:
            raise ValueError(f"Duplicate UID or hotkey at UID {uid}")
        uids.add(uid)
        hotkeys.add(key)
        if type(neuron.active) is not bool:
            raise ValueError(f"Invalid active flag at UID {uid}")
        score = neuron.incentive
        if type(score) not in (float, int) or not 0 <= score <= 1:
            raise ValueError(f"Invalid incentive at UID {uid}")
        if _uint(neuron.emission.netuid, "emission netuid") != netuid:
            raise ValueError(f"Wrong emission unit at UID {uid}")
        rows.append({
            "uid": uid,
            "hotkey": key,
            "active": neuron.active,
            "incentive": score,
            "emission": _uint(neuron.emission.rao, "emission"),
        })
    if not rows or len(rows) != _uint(graph.num_uids, "num_uids"):
        raise ValueError("Empty or incomplete metagraph")
    return sorted(rows, key=lambda row: row["uid"])


def capture(netuid, *, block=None, network="finney", sdk=None):
    """Read one snapshot without opening a wallet or fetching commitments."""
    _uint(netuid, "netuid", 65535)
    if block is not None:
        _uint(block, "block")
    if network not in NETWORKS:
        raise ValueError("Expected a public network name or local")
    if sdk is None:
        try:
            import bittensor as sdk
        except ImportError as exc:
            raise RuntimeError("Live capture requires the optional bittensor 11.x SDK") from exc

    with sdk.Subtensor(network) as client:
        graph = client.subnets.metagraph(netuid=netuid, block=block, commitments=False)
    if graph is None:
        raise ValueError(f"Subnet {netuid} is unavailable at the requested block")
    # The head may advance during a read. Use the block embedded in the result.
    height = _uint(graph.block, "snapshot block")
    if block is not None and height != block:
        raise ValueError(f"Requested block {block}, received {height}")
    if _uint(graph.netuid, "snapshot netuid") != netuid:
        raise ValueError("Returned subnet does not match request")
    return {
        "network": "finney" if network == "archive" else network,
        "netuid": netuid,
        "block": height,
        "neurons": _neurons(graph, netuid),
    }


def main(argv=None):
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--netuid", type=int, required=True, help="Subnet number")
    parser.add_argument("--network", choices=NETWORKS, default="finney")
    parser.add_argument("--block", type=int, help="Block number (default: current head)")
    parser.add_argument("--out", type=Path, required=True, help="New JSON file")
    args = parser.parse_args(argv)
    try:
        if args.out.exists():
            parser.error(f"{args.out} already exists. Choose a new file.")
        data = capture(args.netuid, block=args.block, network=args.network)
        payload = json.dumps(data, indent=2, allow_nan=False) + "\n"
        with args.out.open("x", encoding="utf-8") as output:
            output.write(payload)
    except Exception as exc:
        parser.exit(1, f"Capture failed: {exc}\n")
    print(f"Saved {len(data['neurons'])} neurons from block {data['block']} to {args.out}")


if __name__ == "__main__":
    main()
