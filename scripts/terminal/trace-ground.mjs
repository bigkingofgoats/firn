// Ground features around the Terminal hand-traced on swisstopo's aerial photo (SWISSIMAGE, about
// 0.1 m per pixel), in pixels of the gridded crops made by _aerial.mjs, converted here to LV95 and
// written to data/terminal/ground-features.json for surroundings.mjs.
// Crops (E0 N0 E1 N1, output width): see CROPS. Re-run after changing a trace.
import fs from 'node:fs'
import { pxToLL, llToLV, lvToPx } from './_aerial.mjs'

const CROPS = {
  west: [2644355, 1163845, 2644475, 1163935, 1400], // Männlichen forecourt
  lot: [2644580, 1163815, 2644640, 1163870, 1400], // Grundstrasse by the garage, car park north of it
  ne: [2644630, 1163770, 2644690, 1163820, 1400], // garage north-east corner, entrance lane
  east: [2644610, 1163720, 2644690, 1163805, 1300], // the lane down the garage's east side
}
const conv = (crop) => {
  const [E0, N0, E1, N1, W] = CROPS[crop]
  const [ax, ay] = lvToPx(E0, N1), [bx] = lvToPx(E1, N0)
  const left = Math.round(ax), top = Math.round(ay), k = W / Math.round(bx - ax)
  return (pts) => pts.map(([x, y]) => llToLV(...pxToLL(left + x / k, top + y / k)).map((v) => +v.toFixed(2)))
}
const W = conv('west'), L = conv('lot'), NE = conv('ne'), EA = conv('east')
// Garage frame (plan.parkingGarage.roof): u east along it, v north from its middle.
const GF = (u, v) => [+(2644592.4 + 0.8821 * u + 0.471 * v).toFixed(2), +(1163799 - 0.471 * u + 0.8821 * v).toFixed(2)]

const out = {
  // Paved areas (asphalt), drawn on the ground; road kerbs inside them are left out.
  paved: [
    // Forecourt west of the Männlichen hall, inside its retaining walls.
    W([[145, 20], [605, 168], [625, 350], [468, 402], [495, 748], [330, 690], [60, 575], [20, 470], [80, 255]]),
    // Car park north of Grundstrasse, and its apron down to the road's dashed edge line.
    L([[40, 310], [380, 190], [745, 190], [735, 465], [820, 520], [835, 662], [1190, 705], [1240, 1048], [1220, 1052], [60, 357]]),
    // Grundstrasse by the garage: from its dashed north edge line to the garage's ramp strip.
    L([[0, 330], [60, 357], [1220, 1052], [1400, 1160], [1400, 1308], [960, 1308], [0, 790]]),
    // Apron in front of the garage entrance, from the garage face to Grundstrasse.
    [GF(40.6, 27.3), GF(65, 27.3), GF(67, 37), GF(40.6, 37)],
    // The lane down the garage's east side to the riverside path, between the garage and the
    // building east of it (aerial photo).
    [...NE([[935, 455], [955, 585]]), ...EA([[600, 950], [650, 1000], [640, 1060], [455, 990], [445, 965], [850, 205]])],
  ],
  // Painted lines: { colour, width (m), dash [on, off] (m) or null, points }.
  lines: [
    { c: 'white', w: 0.12, dash: [1, 1], p: L([[60, 357], [1220, 1052]]) }, // Grundstrasse north edge
    { c: 'white', w: 0.12, dash: null, p: L([[0, 592], [75, 597], [335, 750]]) }, // lay-by
    // Car park bays: yellow (west, middle), white (east, perpendicular to the road).
    { c: 'yellow', w: 0.12, dash: null, p: L([[125, 380], [240, 422]]) },
    ...[[245, 398, 245, 490], [305, 400, 305, 505], [365, 410, 365, 520], [425, 420, 425, 540]].map(([a, b, c, d]) => ({ c: 'yellow', w: 0.12, dash: null, p: L([[a, b], [c, d]]) })),
    { c: 'yellow', w: 0.12, dash: null, p: L([[245, 490], [425, 540]]) },
    ...[[580, 470, 580, 585], [640, 500, 640, 600], [700, 505, 700, 620], [760, 520, 760, 635]].map(([a, b, c, d]) => ({ c: 'yellow', w: 0.12, dash: null, p: L([[a, b], [c, d]]) })),
    { c: 'yellow', w: 0.12, dash: null, p: L([[580, 585], [820, 650]]) },
    ...[830, 885, 945, 1000, 1060, 1120, 1185].map((x, i) => ({ c: 'white', w: 0.12, dash: null, p: L([[x, 665 + i * 9], [x - 15 - i, 780 + i * 10]]) })),
    { c: 'white', w: 0.12, dash: null, p: L([[810, 780], [1165, 840]]) },
    // Forecourt: yellow bus-bay lines, the dashed white turning circle in front of the hall.
    { c: 'yellow', w: 0.12, dash: null, p: W([[240, 65], [245, 125], [600, 245]]) },
    { c: 'yellow', w: 0.12, dash: null, p: W([[468, 412], [438, 412], [444, 495], [472, 492]]) },
    { c: 'white', w: 0.15, dash: [0.6, 0.6], p: W([[470, 385], [420, 410], [385, 470], [368, 540], [380, 610], [420, 670], [470, 720], [495, 735]]) },
    // Garage entrance: give-way line and the lane line into the entrance.
    { c: 'white', w: 0.3, dash: [0.5, 0.5], p: NE([[575, 315], [915, 455]]) },

  ],
  // Lane arrows: base → tip.
  arrows: [NE([[765, 405], [735, 470]]), NE([[830, 450], [795, 505]])], // pointing into the garage (photo m6)
  // Zebra crossings (yellow, Swiss style): across from a to b, bars `len` m long along the road.
  zebras: [{ ab: NE([[570, 150], [512, 275]]), len: 3 }, { ab: NE([[1365, 445], [1335, 595]]), len: 3 }],
  // Garage entrance opening in the garage's east face (LV95 corners at ground, from the plan).
  portal: null,
}
fs.writeFileSync('data/terminal/ground-features.json', JSON.stringify(out, null, 1))
console.log('paved', out.paved.length, 'lines', out.lines.length, 'arrows', out.arrows.length, 'zebras', out.zebras.length)
