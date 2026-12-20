// Downloads reference photos of the Grindelwald Terminal from Wikimedia Commons (freely
// licensed), scaled to 1600 px, with author, licence, date and camera position where given.
// They are kept in data/terminal/refs (not published): modelling reference only.
import fs from 'node:fs'

const UA = 'FirnMapReference/1.0 (modelling reference)'
const API = 'https://commons.wikimedia.org/w/api.php'
const TITLES = [
  'File:Grindelwald Terminal.jpg',
  'File:Grindelwald Terminal (main area1).jpg',
  'File:Grindelwald Terminal (main area2).jpg',
  'File:Eiger Express Talstation.jpg',
  'File:Eiger Express Ausfahrt Talstation.jpg',
  'File:Grindelwald 360 Grad 2022 (Terminal).jpg',
  'File:Grindelwald 360 Grad 2022.jpg',
  'File:Double-sided Railway Station Clock at la Grindelwald Terminal Railway Station 2025.jpg',
  'File:One-sided Railway Station Clock at la Grindelwald Terminal Railway Station 2025.jpg',
  'File:Eiger Express über Talgrund.jpg',
  'File:Seile 3S-Bahn Eiger Express.jpg',
  'File:Eiger Express 3S Bahn.jpg',
  'File:Typical ski cabines in Grindelwald, Switzerland.jpg',
  'File:Wärgistalbach Mündung und Männlichenbahn.jpg',
  'File:Wärgistalbach Mündung Schwarze Lütschine.jpg',
  'File:Grindelwald-Männlichen Gondela Bahn 03.jpg',
  'File:Switzerland Apr 2023 14 10 53 203000.jpeg',
  'File:Grindelwald village seen from train in Grindelwald 2022-10-02 01.jpg',
  'File:Grindelwald village seen from train in Grindelwald 2022-10-02 02.jpg',
  'File:2025-08-22 - Grindelwald - 004.jpg',
  'File:2025-08-22 - Grindelwald - 005.jpg',
  'File:2025-08-22 - Grindelwald - 006.jpg',
  'File:2025-08-22 - Grindelwald - 007.jpg',
  'File:Fussgänger- und Skibrücke über die Schwarze Lütschine, Grindelwald BE 20240624-jag9889.jpg',
  'File:Übersicht Jungfraubahnen.jpg',
]

const strip = (h) => String(h ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
const out = []
for (let i = 0; i < TITLES.length; i += 10) {
  const batch = TITLES.slice(i, i + 10)
  const u = new URL(API)
  for (const [k, v] of Object.entries({
    action: 'query', format: 'json', titles: batch.join('|'),
    prop: 'imageinfo|coordinates', iiprop: 'url|size|extmetadata', iiurlwidth: '1600', coprop: 'type|dim',
  })) u.searchParams.set(k, v)
  const j = await (await fetch(u, { headers: { 'User-Agent': UA } })).json()
  for (const p of Object.values(j.query.pages)) {
    const ii = p.imageinfo?.[0]
    if (!ii) { console.warn('missing', p.title); continue }
    const m = ii.extmetadata ?? {}
    const file = `${String(out.length + 1).padStart(2, '0')}.jpg`
    const res = await fetch(ii.thumburl ?? ii.url, { headers: { 'User-Agent': UA } })
    if (!res.ok) { console.warn('download failed', p.title, res.status); continue }
    fs.writeFileSync(`data/terminal/refs/${file}`, Buffer.from(await res.arrayBuffer()))
    out.push({
      file,
      title: p.title.replace(/^File:/, ''),
      page: ii.descriptionurl,
      author: strip(m.Artist?.value),
      licence: strip(m.LicenseShortName?.value),
      date: strip(m.DateTimeOriginal?.value),
      description: strip(m.ImageDescription?.value).slice(0, 200),
      camera: p.coordinates?.[0] ? { lat: p.coordinates[0].lat, lon: p.coordinates[0].lon } : null,
      size: [ii.width, ii.height],
    })
    await new Promise((r) => setTimeout(r, 400))
  }
}
fs.writeFileSync('data/terminal/refs/sources.json', JSON.stringify(out, null, 2))
console.log(out.length, 'photos')
for (const r of out) console.log(r.file, '|', r.title.slice(0, 60), '|', r.licence, '|', r.date.slice(0, 10), '|', r.camera ? 'geo' : '')
