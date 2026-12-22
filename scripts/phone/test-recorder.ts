// node scripts/phone/test-recorder.ts : records whole simulated tours on the real routes.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { buildPath, resample } from '../../src/phone/follow.ts'
import type { PackIndex, Point3 } from '../../src/phone/pack.ts'
import { newTour, pieces, Recorder, toGpx } from '../../src/phone/recorder.ts'

const b = fs.readFileSync('public/phone/areas/grindelwald-first.firn')
const { data } = JSON.parse(b.subarray(8, 8 + b.readUInt32LE(4)).toString()) as PackIndex
let seed = 11
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5
// GPS error wanders slowly instead of jumping about.
let ex = 0, ey = 0
const fixAt = (p: Point3, time: number, accuracy = 8) => {
  ex = ex * 0.95 + rnd() * 3; ey = ey * 0.95 + rnd() * 3
  return { lon: p[0] + ex / 76_400, lat: p[1] + ey / 111_320, accuracy, time }
}

let worst = 0
for (const r of data.routes) {
  const path = buildPath(resample(r.lines[0], 3))
  const rec = new Recorder(newTour(r.summit ?? '', { id: r.id, part: 0, reversed: false }, 0))
  rec.path = path
  let t = 0
  for (const p of path.points) {
    rec.add(fixAt(p, (t += 3000)), p[2] + rnd() * 6)
    assert.equal(rec.off, false, `${r.summit}: false alarm`)
  }
  const { distance, up } = rec.info
  worst = Math.max(worst, Math.abs(distance / path.length - 1))
  assert.ok(Math.abs(distance / path.length - 1) < 0.08, `${r.summit}: ${distance.toFixed(0)} m recorded, ${path.length.toFixed(0)} m walked`)
  assert.ok(Math.abs(up - path.up.at(-1)!) < Math.max(40, path.up.at(-1)! * 0.12), `${r.summit}: ${up.toFixed(0)} m climbed, ${path.up.at(-1)!.toFixed(0)} m expected`)
  assert.ok(rec.arrived, `${r.summit}: not arrived`)
  // A two-hour break at the top adds next to nothing.
  const before = rec.info.distance
  for (let i = 0; i < 2400; i++) rec.add(fixAt(path.points.at(-1)!, (t += 3000)), path.points.at(-1)![2])
  assert.ok(rec.info.distance - before < 400, `${r.summit}: ${(rec.info.distance - before).toFixed(0)} m added while standing`)
  // Down the same way.
  rec.turnAround(buildPath([...path.points].reverse()))
  assert.ok(!rec.arrived)
  for (const p of [...path.points].reverse()) { rec.add(fixAt(p, (t += 1000)), p[2]); assert.equal(rec.off, false) }
  assert.ok(rec.arrived, `${r.summit}: not back`)
}

// Phone restarted half-way: totals carry on, the missing part becomes a gap.
const line = resample(data.routes[1].lines[0], 5)
const one = new Recorder(newTour('Test', null, 0))
let t = 0
for (const p of line.slice(0, 300)) one.add(fixAt(p, (t += 4000)), p[2])
const two = new Recorder(structuredClone(one.info), structuredClone(one.points))
const at = two.info.distance
two.add(fixAt(line[600], (t += 900_000)), line[600][2])
assert.ok(two.points.at(-1)!.gap && two.info.distance === at, 'a gap is not counted as walked')
for (const p of line.slice(601, 700)) two.add(fixAt(p, (t += 4000)), p[2])
assert.equal(pieces(two.points).length, 2)
assert.ok(two.info.distance > at + 350)
const gpx = toGpx({ ...two.info, name: 'A & <b>' }, two.points)
assert.equal(gpx.match(/<trkseg>/g)!.length, 2)
assert.equal(gpx.match(/<trkpt /g)!.length, two.points.length)
assert.ok(gpx.includes('A &#38; &#60;b&#62;'))

// Bad readings: too inaccurate, or a jump of kilometres.
const n = two.points.length
two.add(fixAt(line[720], (t += 1000), 200), 0)
two.add({ lon: 8.1, lat: 46.7, accuracy: 5, time: (t += 1000) }, 0)
assert.equal(two.points.length, n)
console.log(`All checks passed, ${data.routes.length} tours recorded, distance at most ${(worst * 100).toFixed(1)} % out`)
