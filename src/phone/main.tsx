import { createRoot } from 'react-dom/client'
import '@fontsource-variable/ibm-plex-sans'
import 'maplibre-gl/dist/maplibre-gl.css'
import './phone.css'
import App from './App'

// Keeps the app itself on the phone, so it starts without a connection (written at build time).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const scope = import.meta.env.BASE_URL + 'phone/'
  navigator.serviceWorker.register(scope + 'sw.js', { scope }).catch((err) => console.warn('Offline start unavailable', err))
}

createRoot(document.getElementById('root')!).render(<App />)
