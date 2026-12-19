// Copies Cesium's runtime files (web workers, assets, widgets) into public/cesium,
// where the app loads them from at runtime (see CESIUM_BASE_URL in vite.config.ts).
import { cpSync, rmSync } from 'node:fs'

const src = 'node_modules/cesium/Build/Cesium'
const dest = 'public/cesium'
rmSync(dest, { recursive: true, force: true })
for (const dir of ['Workers', 'ThirdParty', 'Assets', 'Widgets']) {
  cpSync(`${src}/${dir}`, `${dest}/${dir}`, { recursive: true })
}
console.log('Copied Cesium runtime files to', dest)
