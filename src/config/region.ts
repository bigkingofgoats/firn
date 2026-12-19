// The area the app covers: Interlaken in the north, the Jungfrau in the south,
// the Schilthorn in the west and First / Schwarzhorn in the east.
export const REGION = {
  west: 7.78,
  east: 8.13,
  south: 46.5,
  north: 46.72,
}

// How far the camera may wander outside the region (degrees), so the
// surrounding peaks still frame the view.
export const CAMERA_MARGIN = 0.12
export const CAMERA_MAX_HEIGHT = 45_000 // metres above the ellipsoid

export type PlaceKind = 'town' | 'hub' | 'summit'

export interface Place {
  id: string
  name: string
  kind: PlaceKind
  lat: number
  lon: number
  /** Official height in metres (LN02), shown in labels and lists. */
  elevation: number
  /** Camera pose for "fly to": heading/pitch in degrees, range in metres. */
  view?: { heading: number; pitch: number; range: number }
}

// Coordinates come from swisstopo's swissNAMES3D gazetteer.
export const PLACES: Place[] = [
  // Towns and villages
  { id: 'interlaken', name: 'Interlaken', kind: 'town', lat: 46.68687, lon: 7.86445, elevation: 566, view: { heading: 155, pitch: -22, range: 6500 } },
  { id: 'grindelwald', name: 'Grindelwald', kind: 'town', lat: 46.6243, lon: 8.0336, elevation: 1034, view: { heading: 200, pitch: -20, range: 6000 } },
  { id: 'lauterbrunnen', name: 'Lauterbrunnen', kind: 'town', lat: 46.5925, lon: 7.90959, elevation: 795, view: { heading: 175, pitch: -18, range: 5000 } },
  { id: 'wengen', name: 'Wengen', kind: 'town', lat: 46.60559, lon: 7.92071, elevation: 1274, view: { heading: 140, pitch: -20, range: 4500 } },
  { id: 'muerren', name: 'Mürren', kind: 'town', lat: 46.55962, lon: 7.89175, elevation: 1638, view: { heading: 250, pitch: -22, range: 4500 } },
  { id: 'gimmelwald', name: 'Gimmelwald', kind: 'town', lat: 46.54576, lon: 7.89141, elevation: 1363 },
  { id: 'stechelberg', name: 'Stechelberg', kind: 'town', lat: 46.55, lon: 7.90138, elevation: 910 },
  { id: 'wilderswil', name: 'Wilderswil', kind: 'town', lat: 46.66404, lon: 7.86412, elevation: 584 },

  // Ski touring hubs and lift tops
  { id: 'first', name: 'First', kind: 'hub', lat: 46.65955, lon: 8.05374, elevation: 2167, view: { heading: 10, pitch: -24, range: 5500 } },
  { id: 'bachalpsee', name: 'Bachalpsee', kind: 'hub', lat: 46.66755, lon: 8.02476, elevation: 2265 },
  { id: 'bussalp', name: 'Bussalp', kind: 'hub', lat: 46.65115, lon: 7.99218, elevation: 1800 },
  { id: 'grosse-scheidegg', name: 'Grosse Scheidegg', kind: 'hub', lat: 46.65597, lon: 8.10186, elevation: 1962 },
  { id: 'maennlichen', name: 'Männlichen', kind: 'hub', lat: 46.61206, lon: 7.94194, elevation: 2230, view: { heading: 150, pitch: -22, range: 5000 } },
  { id: 'kleine-scheidegg', name: 'Kleine Scheidegg', kind: 'hub', lat: 46.58469, lon: 7.96068, elevation: 2061, view: { heading: 120, pitch: -18, range: 5000 } },
  { id: 'birg', name: 'Birg', kind: 'hub', lat: 46.56169, lon: 7.85792, elevation: 2677 },
  { id: 'allmendhubel', name: 'Allmendhubel', kind: 'hub', lat: 46.56406, lon: 7.8877, elevation: 1907 },
  { id: 'schynige-platte', name: 'Schynige Platte', kind: 'hub', lat: 46.65244, lon: 7.91127, elevation: 1967 },
  { id: 'harder-kulm', name: 'Harder Kulm', kind: 'hub', lat: 46.69715, lon: 7.85162, elevation: 1322 },
  { id: 'jungfraujoch', name: 'Jungfraujoch', kind: 'hub', lat: 46.54801, lon: 7.97947, elevation: 3466, view: { heading: 330, pitch: -25, range: 6000 } },

  // Summits
  { id: 'schilthorn', name: 'Schilthorn', kind: 'summit', lat: 46.55728, lon: 7.83491, elevation: 2970, view: { heading: 80, pitch: -24, range: 6000 } },
  { id: 'schwarzhorn', name: 'Schwarzhorn', kind: 'summit', lat: 46.68608, lon: 8.07557, elevation: 2928, view: { heading: 330, pitch: -24, range: 5500 } },
  { id: 'faulhorn', name: 'Faulhorn', kind: 'summit', lat: 46.67484, lon: 7.99908, elevation: 2681, view: { heading: 20, pitch: -24, range: 5000 } },
  { id: 'wildgaerst', name: 'Wildgärst', kind: 'summit', lat: 46.69289, lon: 8.07434, elevation: 2891 },
  { id: 'reeti', name: 'Reeti', kind: 'summit', lat: 46.66493, lon: 8.01154, elevation: 2757 },
  { id: 'simelihorn', name: 'Simelihorn', kind: 'summit', lat: 46.66782, lon: 8.00741, elevation: 2751 },
  { id: 'lauberhorn', name: 'Lauberhorn', kind: 'summit', lat: 46.59235, lon: 7.9479, elevation: 2472 },
  { id: 'eiger', name: 'Eiger', kind: 'summit', lat: 46.57761, lon: 8.00529, elevation: 3967, view: { heading: 165, pitch: -18, range: 9000 } },
  { id: 'moench', name: 'Mönch', kind: 'summit', lat: 46.55851, lon: 7.99727, elevation: 4110 },
  { id: 'jungfrau', name: 'Jungfrau', kind: 'summit', lat: 46.53678, lon: 7.96257, elevation: 4158, view: { heading: 140, pitch: -20, range: 9000 } },
  { id: 'wetterhorn', name: 'Wetterhorn', kind: 'summit', lat: 46.63875, lon: 8.11554, elevation: 3692 },
  { id: 'schreckhorn', name: 'Schreckhorn', kind: 'summit', lat: 46.58989, lon: 8.11814, elevation: 4078 },
]

export const HOME_VIEW = {
  lat: 46.612,
  lon: 7.955,
  heading: 172,
  pitch: -27,
  range: 31_000,
}
