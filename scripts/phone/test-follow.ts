// node scripts/phone/test-follow.ts : checks the route-following maths, also on the real routes.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { buildPath, direction, left, locate, OffRoute, resample } from '../../src/phone/follow.ts'
import { distance } from '../../src/phone/geo.ts'
import type { PackIndex, Point3 } from '../../src/phone/pack.ts'

const M = 1 / 111_320 // one metre of latitude in degrees
const K = Math.cos((46.65 * Math.PI) / 180)
const at = (x: number, y: number, h = 0): Point3 => [8 + (x * M) / K, 46.65 + y * M, h]
const pos = (x: number, y: number) => at(x, y).slice(0, 2) as [number, number]
const close = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a}, expected ${b} ± ${tol}`)

// A straight climb.
const up = buildPath([at(0, 0, 1000), at(0, 500, 1200), at(0, 1000, 1500)])
close(up.length, 1000, 2, 'length')
const half = locate(up, pos(30, 500), 10, null)
close(half.off, 30, 0.5, 'distance to the route')
close(half.along, 500, 2, 'place along the route')
close(left(up, half.along).up, 300, 1, 'climb left')
close(left(up, half.along).distance, 500, 2, 'distance left')
close(left(up, up.length).up, 0, 0.01, 'climb left at the goal')
close(left(up, 0).up, 500, 0.01, 'climb left at the start')

// Hairpins 25 m apart: walking up must never jump to another bend, even with GPS noise.
const zig = buildPath(resample([at(0, 0, 0), at(300, 0, 50), at(300, 25, 55), at(0, 25, 100), at(0, 50, 105), at(300, 50, 150)], 15).map(([x, y], i) => [x, y, i * 2]))
let last: number | null = null, worst = 0, seed = 7
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 16
for (let d = 0; d < zig.length; d += 10) {
  const i = zig.along.findIndex((a) => a >= d), p = zig.points[i]
  const hit = locate(zig, [p[0] + (noise() * M) / K, p[1] + noise() * M], 10, last)
  worst = Math.max(worst, Math.abs(hit.along - zig.along[i]))
  last = hit.along
}
assert.ok(worst < 40, `hairpins: ${worst.toFixed(0)} m out`)

// Leaving the route.
const alarm = new OffRoute()
assert.equal(alarm.update(5000, 10), false, 'no alarm before the route was reached')
alarm.update(10, 10)
assert.equal(alarm.update(200, 10), false, 'one bad reading')
assert.equal(alarm.update(12, 10), false)
alarm.update(60, 10); alarm.update(70, 10)
assert.equal(alarm.update(80, 10), true, 'three readings off the route')
assert.equal(alarm.update(30, 10), true, 'not back yet')
assert.equal(alarm.update(15, 10), false, 'back on the route')
alarm.update(60, 60); alarm.update(60, 60)
assert.equal(alarm.update(60, 60), false, 'poor GPS raises the limit')
assert.equal(direction(pos(0, 0), pos(100, 100)), 'north-east')
assert.equal(direction(pos(0, 0), pos(-100, 0)), 'west')

// Every real route, walked with 8 m of GPS noise.
const b = fs.readFileSync('public/phone/areas/grindelwald-first.firn')
const { data } = JSON.parse(b.subarray(8, 8 + b.readUInt32LE(4)).toString()) as PackIndex
let lines = 0
for (const r of data.routes) for (const [n, line] of r.lines.entries()) for (const dir of [line, [...line].reverse()]) {
  const path = buildPath(resample(dir, 20).map(([x, y]) => [x, y, 0]))
  let prev: number | null = 0, bad = 0, steps = 0
  const track = new OffRoute()
  for (let i = 0; i < path.points.length; i++) {
    const p = path.points[i]
    const hit = locate(path, [p[0] + (noise() * M) / K, p[1] + noise() * M], 10, prev)
    prev = hit.along
    steps++
    if (Math.abs(hit.along - path.along[i]) > 60) bad++
    assert.equal(track.update(hit.off, 10), false, `${r.summit}: false alarm`)
  }
  if (bad) console.log(`${r.summit} part ${n + 1}: ${bad} of ${steps} places more than 60 m out`)
  assert.ok(bad / steps < 0.02 && distance(path.points.at(-1)!, dir.at(-1)!) < 1, `${r.summit} part ${n + 1}: position jumps`)
  lines++
}
console.log(`All checks passed, ${lines} route directions walked`)
