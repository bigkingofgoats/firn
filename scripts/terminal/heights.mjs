// Ground heights (swissALTI3D 2 m) at reference points around the Terminal.
import fs from 'node:fs'
import { fromFile } from 'geotiff'

const dir = 'data/raw/alti2'
const files = fs.readdirSync(dir)
async function h(E, N) {
  const key = `${Math.floor(E / 1000)}-${Math.floor(N / 1000)}`
  const f = files.find((x) => x.includes(key))
  if (!f) return null
  const img = await (await fromFile(`${dir}/${f}`)).getImage()
  const [x0, , , y1] = img.getBoundingBox()
  const res = img.getResolution()[0]
  const px = Math.floor((E - x0) / res), py = Math.floor((y1 - N) / res)
  const r = await img.readRasters({ window: [px, py, px + 1, py + 1] })
  return +r[0][0].toFixed(1)
}
const P = {
  'forecourt west (bus/taxi)': [2644385, 1163905],
  'Männlichen hall riverside': [2644425, 1163860],
  'Eiger hall riverside': [2644480, 1163815],
  'Eiger cable gantry': [2644465, 1163808],
  'river bed (south of Eiger hall)': [2644470, 1163795],
  'meadow north of concourse': [2644470, 1163930],
  'BOB platform': [2644340, 1163985],
  'garage entrance road': [2644560, 1163880],
  'garage south (river side)': [2644600, 1163760],
}
const out = {}
for (const [k, [e, n]] of Object.entries(P)) out[k] = await h(e, n)
const plan = JSON.parse(fs.readFileSync('data/terminal/plan.json'))
plan.groundPoints = Object.fromEntries(Object.entries(P).map(([k, v]) => [k, { lv95: v, z: out[k] }]))
fs.writeFileSync('data/terminal/plan.json', JSON.stringify(plan, null, 2))
console.log(out)
