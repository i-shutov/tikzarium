#!/usr/bin/env python3
"""Deterministic G3 source-patch/digest microbenchmark for 10k (~1 MiB) and 100k (~10 MiB) TeX buffers."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import sys
import tempfile

SHA40_RE = re.compile(r"^[0-9a-f]{40}$")
EVIDENCE_CLASS = "UNIT_EVENT_LINUX_SHINY239_NOT_WIN10_G3"

RUNNER_TS = r"""import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

interface FixtureBenchInput {
  label: '10k' | '100k';
  path: string;
  iterations: number;
}

function percentile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[idx];
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function toMb(bytes: number): number {
  return Math.round((bytes / (1024 * 1024)) * 1000) / 1000;
}

async function main(): Promise<void> {
  const [patchEnginePath, digestPath, specJson] = process.argv.slice(2);
  if (!patchEnginePath || !digestPath || !specJson) {
    throw new Error('Usage: runner <sourcePatchEngine.ts> <sourceDigest.ts> <specJson>');
  }
  const { applyCheckedSourcePatch } = await import(pathToFileURL(patchEnginePath).href);
  const { computeSourceDigest } = await import(pathToFileURL(digestPath).href);
  const inputs: FixtureBenchInput[] = JSON.parse(specJson);

  const results: Record<string, unknown> = {};
  for (const item of inputs) {
    const source = fs.readFileSync(item.path, 'utf8');
    const needle = '(0.123, 1.456)';
    const anchor = source.indexOf(needle, Math.floor(source.length / 2));
    if (anchor < 0) {
      throw new Error(`Anchor token not found in fixture ${item.label}`);
    }

    // Two unrecorded JIT warmup calls
    for (let w = 0; w < 2; w++) {
      const d = computeSourceDigest(source);
      const r = applyCheckedSourcePatch(
        source,
        {
          startOffset: anchor,
          endOffset: anchor + needle.length,
          replacement: `(0.45${w}, 1.789)`,
          descriptionRu: `G3 warmup ${item.label}`,
        },
        d
      );
      if (!r.ok) throw new Error(r.errorRu || 'Warmup patch failed');
    }

    const latencies: number[] = [];
    let peakRssBytes = process.memoryUsage().rss;
    let current = source;
    let currentDigest = computeSourceDigest(current);
    let currentLen = needle.length;
    let lastAfterDigest = '';

    // Rolling sequential mutations: beforeDigest hits the 2-slot cache for `current`,
    // while every `nextSource` is genuinely distinct so afterDigest runs a full SHA-256.
    for (let i = 0; i < item.iterations; i++) {
      const replacement = `(0.${String(i).padStart(4, '0')}, 1.456)`;
      const t0 = performance.now();
      const patchRes = applyCheckedSourcePatch(
        current,
        {
          startOffset: anchor,
          endOffset: anchor + currentLen,
          replacement,
          descriptionRu: `G3 bench ${item.label} #${i + 1}`,
        },
        currentDigest
      );
      const dt = performance.now() - t0;
      if (!patchRes.ok || !/^[0-9a-f]{64}$/.test(patchRes.afterDigest)) {
        throw new Error(patchRes.errorRu || `Patch failed on ${item.label} iter ${i}`);
      }
      if (patchRes.afterDigest === patchRes.beforeDigest) {
        throw new Error(`Expected distinct digest on ${item.label} iter ${i}`);
      }
      current = patchRes.nextSource;
      currentDigest = patchRes.afterDigest;
      currentLen = replacement.length;
      lastAfterDigest = currentDigest;
      latencies.push(dt);
      const rssNow = process.memoryUsage().rss;
      if (rssNow > peakRssBytes) peakRssBytes = rssNow;
    }

    // Cold full SHA-256 on distinct freshly built strings (cannot hit the 2-slot cache).
    const prefix = source.slice(0, anchor);
    const suffix = source.slice(anchor + needle.length);
    const digestLatencies: number[] = [];
    let lastColdDigest = '';
    for (let i = 0; i < item.iterations; i++) {
      const fresh = `${prefix}(9.${String(i).padStart(4, '0')}, 8.765)${suffix}`;
      const d0 = performance.now();
      const coldDigest = computeSourceDigest(fresh);
      const ddt = performance.now() - d0;
      if (!/^[0-9a-f]{64}$/.test(coldDigest) || coldDigest === lastColdDigest) {
        throw new Error(`Invalid cold digest on ${item.label} iter ${i}`);
      }
      lastColdDigest = coldDigest;
      digestLatencies.push(ddt);
      const rssNow = process.memoryUsage().rss;
      if (rssNow > peakRssBytes) peakRssBytes = rssNow;
    }

    const sorted = [...latencies].sort((a, b) => a - b);
    const digestSorted = [...digestLatencies].sort((a, b) => a - b);
    const mem = process.memoryUsage();
    const sum = latencies.reduce((acc, v) => acc + v, 0);
    const digestSum = digestLatencies.reduce((acc, v) => acc + v, 0);
    results[item.label] = {
      iterations: item.iterations,
      min_ms: round3(sorted[0] ?? 0),
      mean_ms: round3(sum / Math.max(1, latencies.length)),
      p50_ms: round3(percentile(sorted, 0.5)),
      p95_ms: round3(percentile(sorted, 0.95)),
      max_ms: round3(sorted[sorted.length - 1] ?? 0),
      digest_min_ms: round3(digestSorted[0] ?? 0),
      digest_mean_ms: round3(digestSum / Math.max(1, digestLatencies.length)),
      digest_p50_ms: round3(percentile(digestSorted, 0.5)),
      digest_p95_ms: round3(percentile(digestSorted, 0.95)),
      digest_max_ms: round3(digestSorted[digestSorted.length - 1] ?? 0),
      rss_mb: toMb(mem.rss),
      heap_used_mb: toMb(mem.heapUsed),
      heap_total_mb: toMb(mem.heapTotal),
      peak_rss_mb: toMb(peakRssBytes),
      last_after_digest: lastAfterDigest,
      last_cold_digest: lastColdDigest,
    };
  }

  process.stdout.write(JSON.stringify({ node_version: process.version, results }));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
"""


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def build_deterministic_tex_fixture(body_lines: int) -> bytes:
    header = [
        "\\documentclass[tikz,border=2pt]{standalone}",
        "\\usepackage{tikz}",
        "\\begin{document}",
        "\\begin{tikzpicture}",
    ]
    footer = [
        "\\end{tikzpicture}",
        "\\end{document}",
    ]
    rows: list[str] = list(header)
    for idx in range(1, body_lines + 1):
        rows.append(
            f"\\draw[semithick, blue!75!black] (0.123, 1.456) -- (2.789, 3.012); "
            f"% tikzarium:n1:id={idx:06d} g3-bench-padding-line-{idx:012d}"
        )
    rows.extend(footer)
    return ("\n".join(rows) + "\n").encode("utf-8")


def resolve_tsx_command(app_dir: Path, runner_path: Path) -> list[str]:
    bin_name = "tsx.cmd" if os.name == "nt" else "tsx"
    local_bin = app_dir / "node_modules" / ".bin" / bin_name
    if local_bin.is_file():
        return [str(local_bin), str(runner_path)]

    cli_mjs = app_dir / "node_modules" / "tsx" / "dist" / "cli.mjs"
    node_bin = shutil.which("node")
    if cli_mjs.is_file() and node_bin:
        return [node_bin, str(cli_mjs), str(runner_path)]

    global_tsx = shutil.which("tsx")
    if global_tsx:
        return [global_tsx, str(runner_path)]

    raise RuntimeError(
        f"tsx runner not found under {app_dir / 'node_modules'} or PATH; run npm ci in apps/tikzarium-studio-tauri first"
    )


def write_manifest_sha256(out_dir: Path) -> None:
    lines: list[str] = []
    files = sorted(
        (p for p in out_dir.rglob("*") if p.is_file() and p.name != "manifest.sha256"),
        key=lambda p: p.relative_to(out_dir).as_posix(),
    )
    for p in files:
        rel = p.relative_to(out_dir).as_posix()
        lines.append(f"{sha256_file(p)}  {rel}\n")
    (out_dir / "manifest.sha256").write_bytes("".join(lines).encode("utf-8"))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--source-sha", required=True)
    parser.add_argument("--app", type=Path, required=False, default=None)
    args = parser.parse_args()

    if not SHA40_RE.fullmatch(args.source_sha):
        parser.error(f"Invalid --source-sha {args.source_sha!r}; expected 40 lowercase hex chars")

    workspace = args.workspace.resolve(strict=True)
    app_dir = (workspace / "apps" / "tikzarium-studio-tauri").resolve(strict=True)
    patch_engine_ts = (app_dir / "src" / "domain" / "sourcePatchEngine.ts").resolve(strict=True)
    source_digest_ts = (app_dir / "src" / "domain" / "sourceDigest.ts").resolve(strict=True)

    app_info: dict[str, str] | None = None
    if args.app is not None:
        resolved_app = args.app.resolve(strict=True)
        app_info = {
            "path": str(resolved_app),
            "sha256": sha256_file(resolved_app),
        }

    out_dir = args.out.resolve()
    fixtures_dir = out_dir / "fixtures"
    fixtures_dir.mkdir(parents=True, exist_ok=True)

    fixture_specs = [
        ("10k", 10_000, 50, fixtures_dir / "fixture_10k_1mib.tex"),
        ("100k", 100_000, 20, fixtures_dir / "fixture_100k_10mib.tex"),
    ]

    fixtures_meta: dict[str, object] = {}
    bench_inputs: list[dict[str, object]] = []
    for label, body_lines, iterations, target_path in fixture_specs:
        payload = build_deterministic_tex_fixture(body_lines)
        target_path.write_bytes(payload)
        fixtures_meta[label] = {
            "path": target_path.relative_to(out_dir).as_posix(),
            "lines": payload.count(b"\n"),
            "bytes": len(payload),
            "mib": round(len(payload) / (1024 * 1024), 4),
            "sha256": hashlib.sha256(payload).hexdigest(),
        }
        bench_inputs.append({
            "label": label,
            "path": str(target_path),
            "iterations": iterations,
        })

    report: dict[str, object] = {
        "schema_version": 1,
        "evidence_class": EVIDENCE_CLASS,
        "status": "NOT_RUN",
        "source_sha": args.source_sha,
        "platform": platform.platform(),
        "python_version": sys.version.split()[0],
        "workspace": str(workspace),
        "fixtures": fixtures_meta,
    }
    if app_info is not None:
        report["app"] = app_info

    try:
        with tempfile.TemporaryDirectory(prefix="tz-g3-bench-") as tmp_dir:
            runner_path = Path(tmp_dir) / "g3_bench_runner.ts"
            runner_path.write_bytes(RUNNER_TS.encode("utf-8"))
            cmd = resolve_tsx_command(app_dir, runner_path) + [
                str(patch_engine_ts),
                str(source_digest_ts),
                json.dumps(bench_inputs),
            ]
            proc = subprocess.run(
                cmd,
                cwd=str(app_dir),
                capture_output=True,
                text=True,
                check=True,
                timeout=120,
            )
        parsed = json.loads(proc.stdout)
        results = parsed["results"]
        report["node_version"] = parsed.get("node_version")
        p95_10k = float(results["10k"]["p95_ms"])
        results["10k"]["budget_p95_ms"] = 50.0
        results["10k"]["within_unit_budget"] = p95_10k <= 50.0
        report["benchmarks"] = results
        report["status"] = "PASS"
    except Exception as exc:
        report["status"] = "FAIL"
        report["error"] = repr(exc)
        (out_dir / "g3-bench-report.json").write_bytes(
            (json.dumps(report, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        )
        write_manifest_sha256(out_dir)
        raise

    (out_dir / "g3-bench-report.json").write_bytes(
        (json.dumps(report, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    )
    write_manifest_sha256(out_dir)


if __name__ == "__main__":
    main()
