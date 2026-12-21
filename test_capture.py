"""Offline contract tests for capture.py, using Bittensor v11's typed field names."""

import io
import json
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, mock_open, patch

if __package__:
    from . import capture
else:
    import capture


def neuron(uid=0, hotkey="5Alice", active=True, score=0.25, rao=123456789):
    return SimpleNamespace(
        uid=uid, hotkey=hotkey, active=active, incentive=score,
        emission=SimpleNamespace(rao=rao, netuid=1),
        coldkey="ExcludedFromReport", axon="ExcludedFromReport",
    )


class Graph:
    def __init__(self, *rows):
        self.neurons = rows
        self.netuid = 1
        self.block = 12000
        self.num_uids = len(rows)

    def __iter__(self):
        return iter(self.neurons)


class CaptureTests(unittest.TestCase):
    def setUp(self):
        self.graph = Graph(neuron(1, "5Bob", False, 0, 0), neuron())
        self.sdk = MagicMock(spec_set=["Subtensor"])
        self.connection = self.sdk.Subtensor.return_value
        self.query = self.connection.__enter__.return_value.subnets.metagraph
        self.query.return_value = self.graph

    def test_latest_block_and_only_report_fields(self):
        data = capture.capture(1, sdk=self.sdk)
        self.assertEqual(data, {
            "network": "finney", "netuid": 1, "block": 12000,
            "neurons": [
                {"uid": 0, "hotkey": "5Alice", "active": True,
                 "incentive": 0.25, "emission": 123456789},
                {"uid": 1, "hotkey": "5Bob", "active": False,
                 "incentive": 0, "emission": 0},
            ],
        })
        self.sdk.Subtensor.assert_called_once_with("finney")
        self.query.assert_called_once_with(netuid=1, block=None, commitments=False)
        self.connection.__exit__.assert_called_once()

    def test_historical_read_matches_mainnet(self):
        data = capture.capture(1, network="archive", block=12000, sdk=self.sdk)
        self.sdk.Subtensor.assert_called_once_with("archive")
        self.query.assert_called_once_with(netuid=1, block=12000, commitments=False)
        self.assertEqual(data["network"], "finney")
        self.assertEqual(data["block"], 12000)

    def test_exact_upper_bound(self):
        self.query.return_value = Graph(neuron(rao=2**53 - 1, score=1.0))
        row = capture.capture(1, sdk=self.sdk)["neurons"][0]
        self.assertIs(type(row["emission"]), int)
        self.assertEqual(row["emission"], 2**53 - 1)

    def test_bad_request_never_opens_connection(self):
        for request in [
            {"netuid": value} for value in (-1, 65536, False, 1.5, "1")
        ] + [
            {"netuid": 1, "block": value} for value in (-1, 2**53, True, 1.2)
        ] + [{"netuid": 1, "network": "wss://example.invalid/key"}]:
            with self.subTest(**request), self.assertRaises(ValueError):
                capture.capture(**request, sdk=self.sdk)
        self.sdk.Subtensor.assert_not_called()

    def test_missing_stale_wrong_subnet_or_partial_graph(self):
        with self.assertRaisesRegex(ValueError, "Requested block"):
            capture.capture(1, block=11999, sdk=self.sdk)
        with self.assertRaisesRegex(ValueError, "subnet"):
            capture.capture(2, sdk=self.sdk)
        self.graph.num_uids = 3
        for graph in (self.graph, None, Graph()):
            self.query.return_value = graph
            with self.subTest(graph=graph), self.assertRaises(ValueError):
                capture.capture(1, sdk=self.sdk)

    def test_malformed_values(self):
        for field, invalid in [
            ("uid", (True, -1, 65536, 0.2)),
            ("active", (1, "false", None)),
            ("hotkey", ("", "  ", "key\n", "<script>", "A" * 129, None)),
            ("incentive", (-0.1, 1.1, True, "1", float("nan"), float("inf"))),
            ("emission.rao", (-1, 2**53, 0.1, True, "0", float("nan"), float("inf"))),
            ("emission.netuid", (0, 2, True)),
            ("graph.block", (-1, False, 2**53)),
        ]:
            for value in invalid:
                row = neuron()
                graph = Graph(row)
                target = graph if field.startswith("graph.") else row
                if field.startswith("emission."):
                    target = row.emission
                setattr(target, field.split(".")[-1], value)
                self.query.return_value = graph
                with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                    capture.capture(1, sdk=self.sdk)

    def test_ambiguous_identity(self):
        for other in (neuron(0, "5Bob"), neuron(1, "5Alice")):
            self.query.return_value = Graph(neuron(), other)
            with self.assertRaisesRegex(ValueError, "Duplicate"):
                capture.capture(1, sdk=self.sdk)

    def test_cli_json_without_real_sdk_or_disk_writes(self):
        args = ["--netuid", "1", "--network", "test", "--out", "first.json"]
        with (
            patch.dict(sys.modules, {"bittensor": self.sdk}),
            patch.object(Path, "exists", return_value=False),
            patch.object(Path, "open", mock_open()) as output,
            redirect_stdout(io.StringIO()),
        ):
            capture.main(args)
        output.assert_called_once_with("x", encoding="utf-8")
        text = output.return_value.write.call_args.args[0]
        self.assertEqual(json.loads(text)["network"], "test")
        self.assertNotIn("ExcludedFromReport", text)

    def test_existing_snapshot_is_never_overwritten(self):
        with (
            patch.object(Path, "exists", return_value=True),
            patch.object(capture, "capture") as query,
            redirect_stderr(io.StringIO()),
            self.assertRaises(SystemExit),
        ):
            capture.main(["--netuid", "1", "--out", "first.json"])
        query.assert_not_called()

    def test_no_output_on_failed_read(self):
        self.query.side_effect = RuntimeError("RPC offline")
        with (
            patch.dict(sys.modules, {"bittensor": self.sdk}),
            patch.object(Path, "exists", return_value=False),
            patch.object(Path, "open") as output,
            redirect_stderr(io.StringIO()) as error,
            self.assertRaises(SystemExit),
        ):
            capture.main(["--netuid", "1", "--out", "first.json"])
        output.assert_not_called()
        self.connection.__exit__.assert_called_once()
        self.assertIn("RPC offline", error.getvalue())

    def test_helpful_missing_dependency(self):
        with patch.dict(sys.modules, {"bittensor": None}), self.assertRaisesRegex(
            RuntimeError, "bittensor 11"
        ):
            capture.capture(1)


if __name__ == "__main__":
    unittest.main()
