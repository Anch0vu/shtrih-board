import { createRoot } from 'react-dom/client'
import '@fontsource-variable/montserrat'
import '@fontsource-variable/open-sans'
import '@fontsource-variable/caveat'
import './styles.css'
import { App } from './App.tsx'
createRoot(document.getElementById('root')!).render(<App />)
