# Benchmarking JSON parsers/serializers

This repo contains three implementations:

- `json.vanilla.ts` – delegates to built-in `JSON.parse`/`JSON.stringify`.
- `json.bigint.ts` – regex-assisted BigInt support.
- `json.bigint.v2.ts` – wrapper around `./v2` Lossless-style parser/stringifier.

This doc explains how to benchmark them and capture CPU profiles to investigate spikes.

## What we measure

- Throughput (ops/second)
- Latency distribution: p50, p95, p99
- Heap usage snapshot per case (rough indicator of memory pressure)

Notes:
- Ensure a few hundred ms warmup to JIT functions.
- Use `--expose-gc` to reduce noise between cases by forcing a GC cycle.
- Run multiple times to account for variance.

## Quick start

1) Build TypeScript

```sh
pnpm run build
```

2) Quick run (small dataset, short duration)

```sh
pnpm run bench:quick
```

3) Standard run

```sh
pnpm run bench
```

4) Large run with CPU profiling

```sh
pnpm run bench:profile
```

This generates a `isolate-*.cpuprofile` file in the project root. You can open it in Chrome DevTools (Performance tab) or VS Code to inspect hot functions and see where CPU time is spent.

## CLI options

- `--duration=<ms>`: per-case duration (default 1500 ms)
- Size flags: `--small` | `--medium` | `--large` | `--huge` (default small)
- `--space=<n>`: pretty-print indentation passed to stringify (default 0)

Examples:

```sh
node --expose-gc dist/bench/bench.js --duration=3000 --large
node --cpu-prof --expose-gc dist/bench/bench.js --large --space=2
```

## Reading results

For each group (stringify/parse), rows are sorted by ops/sec descending. Compare:
- ops/s: overall throughput
- p95/p99: tail latency; high variance can cause spikes under load
- heapUsed: monitor for unusually high memory usage that may contribute to GC churn

## Investigating CPU spikes

1. Reproduce the workload: build a dataset representative of your production payloads (size, nesting, BigInt frequency, whitespace in stringify, revivers, custom number parsers in v2, etc.).
2. Capture a CPU profile with `--cpu-prof` and inspect the flame graph. Look for:
   - Hot regex replaces (e.g., BigInt v1)
   - String concatenation hotspots in `v2/stringify.ts`
   - Tight loops over large arrays/objects in `v2/parse.ts`
3. Compare with `json.vanilla` to isolate overhead introduced by each implementation.
4. Check GC activity: if heapUsed grows during cases, or ops/sec oscillate, consider object churn and large temporary strings.
5. Experiment:
   - Toggle `--space=2` to see impact of pretty printing.
   - Vary dataset size (`--medium`, `--large`, `--huge`).
   - Add/remove BigInt fields to see regex/v2 impact.

## Extending the bench

- Add real-world samples: drop JSON files under a new `bench/samples/` folder and load them in the harness.
- Add revivers or custom number parsers for `v2.parse` by extending the cases list.
- Record memory deltas before/after to get more accurate per-iteration memory usage.
