/*
Benchmark harness to compare three JSON implementations:
- Vanilla (JSON.parse/stringify)
- BigInt v1 (regex-based transform)
- BigInt v2 (LosslessJSON-style parser/stringifier in ./v2)

Metrics collected per case:
- ops/sec (iterations per second)
- p50/p95/p99 latency (ms)
- average heap used delta (MB)
- garbage collection pressure (major/minor counts) where available

Usage:
  node --expose-gc dist/bench/bench.js [--duration=1500] [--small|--medium|--large|--huge] [--space=0]
  node --cpu-prof --expose-gc dist/bench/bench.js --large   # to capture CPU profile
*/

import { performance } from 'node:perf_hooks'
import process from 'node:process'

import * as vanilla from '../json.vanilla.js'
import * as current from '../json.bigint.js'
import * as updated from '../json.bigint.v2.js'
import * as losslessJsonLib from '../json.bigint.v3.js'

// Simple CLI args
const args = new Map<string, string>(
  process.argv.slice(2).map((a: string) => {
    const [k, v] = a.includes('=') ? (a.split('=') as [string, string]) : [a, 'true']
    return [k.replace(/^--/, ''), v]
  })
)

const durationMs = Number(args.get('duration') ?? 1500)
const useSmall = args.has('small')
const useMedium = args.has('medium')
const useLarge = args.has('large')
const useHuge = args.has('huge')
const space = Number(args.get('space') ?? 0)

// Select dataset size
const size = useHuge ? 'huge' : useLarge ? 'large' : useMedium ? 'medium' : 'small'

function makeDataset(kind: 'small' | 'medium' | 'large' | 'huge') {
  const base = {
    id: 123,
    name: 'Example',
    when: new Date().toISOString(),
    active: true,
    tags: ['typescript', 'json', 'bench'],
    meta: {
      version: '1.0.0',
      author: 'bench',
      nested: {
        value: 42,
        flag: false
      }
    },
    smallBig: 123n,
    bigNumber: 9007199254740991n,
    nullish: null
  }

  const counts = { small: 100, medium: 5_000, large: 50_000, huge: 200_000 }[kind]

  const arr = Array.from({ length: counts }, (_, i) => ({
    ...base,
    id: i,
    name: `Example-${i}`,
    tags: [...base.tags, String(i % 10)],
    bigNumber: BigInt(9_007_199_254_740_991n + BigInt(i)),
    payload: makeRandomObject(i % 7)
  }))

  const object = { items: arr, note: 'dataset-' + kind }
  const objectVanilla = cloneWithBigIntAsString(object)
  return {
    object,
    objectVanilla,
    textVanilla: JSON.stringify(objectVanilla),
    textBig: current.toJson(object),
    textBig2: updated.toJson(object),
    textBig3: losslessJsonLib.toJson(object)
  }
}

function makeRandomObject(depth: number): any {
  if (depth <= 0) return { done: true, n: 1 }
  const n = depth * 3
  const obj: any = { depth, arr: [] as any[] }
  for (let i = 0; i < n; i++) {
    obj['k' + i] = i % 2 ? `v-${i}` : i * depth
    obj.arr.push(i % 3 === 0 ? { i } : i)
  }
  obj.next = makeRandomObject(depth - 1)
  return obj
}

const dataset = makeDataset(size as any)

// Cases
type Case =
  | { name: 'vanilla.stringify' | 'current.stringify' | 'updated.stringify' | 'losslessJsonLib.stringify'; fn: () => string }
  | { name: 'vanilla.parse' | 'current.parse' | 'updated.parse' | 'losslessJsonLib.parse'; fn: (text: string) => unknown; setup: () => string }

const cases: Case[] = [
  {
    name: 'vanilla.stringify',
    fn: () => vanilla.toJson(dataset.objectVanilla, undefined, space)
  },
  {
    name: 'current.stringify',
    fn: () => current.toJson(dataset.object, undefined, space)
  },
  {
    name: 'updated.stringify',
    fn: () => updated.toJson(dataset.object, undefined, space)
  },
  {
    name: 'losslessJsonLib.stringify',
    fn: () => losslessJsonLib.toJson(dataset.object, undefined, space)
  },
  {
    name: 'vanilla.parse',
    setup: () => dataset.textVanilla,
    fn: (text: string) => vanilla.fromJson(text)
  },
  {
    name: 'current.parse',
    setup: () => dataset.textBig,
    fn: (text: string) => current.fromJson(text)
  },
  {
    name: 'updated.parse',
    setup: () => dataset.textBig2,
    fn: (text: string) => updated.fromJson(text)
  },
  {
    name: 'losslessJsonLib.parse',
    setup: () => dataset.textBig3,
    fn: (text: string) => losslessJsonLib.fromJson(text)
  },
]

type Sample = {
  dur: number
}

function runCase(name: string, fn: (input?: any) => any, setup?: () => any) {
  // Warmup
  const warmupUntil = performance.now() + 300
  let input = setup?.()
  while (performance.now() < warmupUntil) {
    fn(input)
    if (setup) input = setup()
  }

  // Benchmark loop
  const start = performance.now()
  const deadline = start + durationMs
  const samples: Sample[] = []

  // Optional GC to reduce noise between cases
  ;(globalThis as any).gc?.()
  let count = 0
  while (performance.now() < deadline) {
    const t0 = performance.now()
    fn(input)
    const t1 = performance.now()
    samples.push({ dur: t1 - t0 })
    count++
    if (setup) input = setup()
  }
  const end = performance.now()

  // Memory snapshot
  const mem = process.memoryUsage()

  const durations = samples.map((s) => s.dur).sort((a, b) => a - b)
  const total = durations.reduce((a, b) => a + b, 0)
  const p = (q: number) => durations[Math.min(durations.length - 1, Math.floor(q * durations.length))]

  const elapsed = end - start
  const ops = (count / elapsed) * 1000

  return {
    name,
    count,
    ms: elapsed,
    ops,
    p50: p(0.5),
    p95: p(0.95),
    p99: p(0.99),
    memMB: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10
  }
}

function main() {
  console.log(`Dataset: ${size}, duration: ${durationMs}ms, space=${space}`)
  const results = cases.map((c) =>
    'setup' in c ? runCase(c.name, c.fn as any, c.setup as any) : runCase(c.name, c.fn as any)
  )
  const byGroup = groupResults(results)
  printTable(byGroup)
}

function cloneWithBigIntAsString<T>(value: T): T {
  if (typeof value === 'bigint') return (value.toString() as unknown) as T
  if (Array.isArray(value)) return (value.map((v) => cloneWithBigIntAsString(v)) as unknown) as T
  if (value && typeof value === 'object') {
    const out: any = Array.isArray(value) ? [] : {}
    for (const [k, v] of Object.entries(value as any)) {
      out[k] = cloneWithBigIntAsString(v)
    }
    return out
  }
  return value
}

function groupResults(results: ReturnType<typeof runCase>[]) {
  const groups: Record<string, ReturnType<typeof runCase>[]> = {}
  for (const r of results) {
    const [impl, kind] = r.name.split('.')
    const g = groups[kind] || (groups[kind] = [])
    g.push(r)
  }
  for (const k of Object.keys(groups)) {
    groups[k].sort((a, b) => b.ops - a.ops)
  }
  return groups
}

function pad(s: string, n: number) {
  return (s + ' '.repeat(n)).slice(0, n)
}

function fmt(n: number) {
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 })
}

function printTable(groups: Record<string, ReturnType<typeof runCase>[]>) {
  for (const kind of Object.keys(groups)) {
    console.log(`\n== ${kind.toUpperCase()} ==`)
    console.log(
      pad('name', 18),
      pad('ops/s', 12),
      pad('p50 (ms)', 10),
      pad('p95 (ms)', 10),
      pad('p99 (ms)', 10),
      pad('heapUsed (MB)', 14)
    )
    for (const r of groups[kind]) {
      console.log(
        pad(r.name, 18),
        pad(fmt(r.ops), 12),
        pad(fmt(r.p50), 10),
        pad(fmt(r.p95), 10),
        pad(fmt(r.p99), 10),
        pad(fmt(r.memMB), 14)
      )
    }
  }
}

main()
