import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Polices du design system (Atkinson Hyperlegible + Fira Code), embarquées : identiques hors connexion.
import '@fontsource/atkinson-hyperlegible-next/latin-400';
import '@fontsource/atkinson-hyperlegible-next/latin-700';
import '@fontsource/atkinson-hyperlegible-next/latin-800';
import '@fontsource/fira-code/latin-400';
import '@fontsource/fira-code/latin-600';
import 'leaflet/dist/leaflet.css';
import './styles.css';
import App from './App.jsx';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Application installable (PWA) : le service worker ne met en cache que l'interface, jamais les données /api.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => console.warn('Service worker non enregistré :', err));
  });
}
