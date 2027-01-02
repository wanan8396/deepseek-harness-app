#!/usr/bin/env python3
"""Compare HEAD's native walker to the working tree, using fresh private files only."""
import argparse
import json
import os
from pathlib import Path
import platform
import statistics
import subprocess
import tempfile


def run(args, **kwargs):
    return subprocess.run(args, check=True, text=True, capture_output=True, **kwargs).stdout


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--rounds", type=int, default=5)
    parser.add_argument("--directories", type=int, default=192)
    parser.add_argument("--files-per-directory", type=int, default=64)
    args = parser.parse_args()
    if os.geteuid() != 0 or min(args.rounds, args.directories, args.files_per_directory) < 1:
        parser.error("requires real root and positive fixture sizes")
    source = Path(__file__).resolve().parents[1]
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    old = output / "baseline"
    old.mkdir(exist_ok=True)
    header = "app/android/app/src/main/cpp/root_repair.h"
    baseline = run(["git", "show", "HEAD:" + header], cwd=source)
    (old / "root_repair.h").write_text(baseline)
    cpp = source / "app/android/app/src/test/cpp/root_repair_benchmark.cpp"
    common = ["g++", "-std=c++17", "-O2", "-Wall", "-Wextra", "-Werror", "-pthread"]
    run(common + ["-I", str(old), str(cpp), "-o", str(output / "old")])
    run(common + ["-I", str(source / "app/android/app/src/main/cpp"), str(cpp), "-o", str(output / "new")])
    samples = []
    configurations = ["old", "new"]
    with tempfile.TemporaryDirectory(prefix="fixture-", dir=output) as temporary:
        fixture = Path(temporary).resolve()
        assert fixture.parent == output and fixture.name.startswith("fixture-")
        tree = fixture / "tree"
        tree.mkdir()
        files = []
        for i in range(args.directories):
            directory = tree / str(i)
            directory.mkdir()
            os.chown(directory, 10123, 10123)
            for j in range(args.files_per_directory):
                path = directory / str(j)
                path.touch(exist_ok=False)
                files.append(path)
        os.chown(tree, 10123, 10123)
        for scenario, stride in [("clean", 0), ("one-percent-root", 100), ("all-root", 1)]:
            for repeat in range(args.rounds + 1):
                pivot = repeat % len(configurations)
                order = configurations[pivot:] + configurations[:pivot]
                for binary in order:
                    for index, path in enumerate(files):
                        owner = 0 if stride and index % stride == 0 else 10123
                        os.chown(path, owner, owner, follow_symlinks=False)
                    sample = json.loads(run([str(output / binary), str(tree)], timeout=120))
                    for path in files:
                        value = path.lstat()
                        assert value.st_uid == 10123 and value.st_gid == 10123
                    sample.update(scenario=scenario, binary=binary, repeat=repeat)
                    if repeat:
                        samples.append(sample)
                    print(json.dumps(dict(sample, warmup=(repeat == 0))), flush=True)
    summary = []
    for scenario in ("clean", "one-percent-root", "all-root"):
        for binary in configurations:
            group = [s for s in samples if (s["scenario"], s["binary"]) == (scenario, binary)]
            summary.append(dict(scenario=scenario, binary=binary,
                                medianMs=statistics.median(s["totalMs"] for s in group),
                                minMs=min(s["totalMs"] for s in group),
                                maxMs=max(s["totalMs"] for s in group),
                                medianScanMs=statistics.median(s["scanMs"] for s in group),
                                medianRestoreMs=statistics.median(s["restoreMs"] for s in group)))
    result = dict(baseline=run(["git", "rev-parse", "HEAD"], cwd=source).strip(),
                  platform=platform.platform(), files=args.directories * args.files_per_directory,
                  directories=args.directories + 1, measuredRounds=args.rounds,
                  cache="warm; no global cache drops; order rotates; separate reset and verification",
                  limitation="synthetic private fixture, not a live rootfs or an App restart", samples=samples, summary=summary)
    (output / "results.json").write_text(json.dumps(result, indent=2) + "\n")
    print("SUMMARY", json.dumps(summary), flush=True)


if __name__ == "__main__":
    main()
