import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { api } from '../api.js';
import { useInterval } from '../hooks.js';
import { Panel, fmtTime } from '../ui.jsx';

const TUNIS = [36.832, 10.215];
const PHASE = {
  AVAILABLE: 'Disponible', EN_ROUTE: 'En route vers le patient', ON_SCENE: 'Prise en charge sur place',
  TRANSPORT: "Transport vers l'hôpital", RETURNING: 'Retour à la base', DONE: 'Mission terminée',
};
const ROUTE_COLOR = { EN_ROUTE: '#dc2626', ON_SCENE: '#f59e0b', TRANSPORT: '#1d4ed8', RETURNING: '#64748b' };
const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

const homeIcon = (alerted) => L.divIcon({ className: '', html: `<div class="home-marker${alerted ? ' alerted' : ''}"></div>`, iconSize: [16, 16], iconAnchor: [8, 8] });
const ambulanceIcon = (a) => L.divIcon({
  className: 'amb-icon',
  html: `<div class="amb-marker unit-${a.status}">${a.callSign.split(' ')[1] ?? a.id}</div>`,
  iconSize: [34, 34],
  iconAnchor: [17, 17],
});

export default function Regulation({ patients }) {
  const mapEl = useRef(null);
  const map = useRef(null);
  const layers = useRef({ ambulances: new Map(), routes: new Map(), homes: new Map(), status: new Map() });
  const [fleet, setFleet] = useState([]);
  const [dispatches, setDispatches] = useState([]);
  const [error, setError] = useState(null);

  // Carte créée une fois : hôpitaux et domiciles des patients télésuivis (données REST).
  useEffect(() => {
    const m = L.map(mapEl.current, { scrollWheelZoom: true }).setView(TUNIS, 12);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18, attribution: '© OpenStreetMap',
    }).addTo(m);
    map.current = m;
    Promise.all([api('GET', '/api/rest/hospitals'), api('GET', '/api/rest/patients')])
      .then(([hospitals, profiles]) => {
        for (const h of hospitals) {
          L.marker([h.location.lat, h.location.lng], {
            icon: L.divIcon({ className: '', html: '<div class="hospital-marker" aria-hidden="true">H</div>', iconSize: [30, 30], iconAnchor: [15, 15] }),
            title: h.name, alt: h.name,
          }).addTo(m).bindTooltip(h.name);
        }
        for (const p of profiles) {
          const marker = L.marker([p.location.lat, p.location.lng], { icon: homeIcon(false), title: `${p.firstName} ${p.lastName}` })
            .addTo(m).bindTooltip(`${p.firstName} ${p.lastName} — ${p.address.city}`);
          layers.current.homes.set(p.id, marker);
        }
      })
      .catch((err) => setError(err.message));
    return () => m.remove();
  }, []);

  useInterval(() => {
    Promise.all([api('GET', '/api/rest/ambulances'), api('GET', '/api/rest/ambulances/dispatches')])
      .then(([f, d]) => { setFleet(f); setDispatches(d); setError(null); })
      .catch((err) => setError(err.message));
  }, 2000);

  // Synchronise les marqueurs : la position glisse (transition CSS), l'icône n'est recréée qu'au changement de phase.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const { ambulances, routes, homes, status } = layers.current;
    for (const a of fleet) {
      const pos = [a.location.lat, a.location.lng];
      let marker = ambulances.get(a.id);
      if (!marker) {
        marker = L.marker(pos, { icon: ambulanceIcon(a), title: a.callSign, keyboard: false }).addTo(m).bindTooltip(a.callSign);
        ambulances.set(a.id, marker);
      } else {
        marker.setLatLng(pos);
        if (status.get(a.id) !== a.status) marker.setIcon(ambulanceIcon(a));
      }
      status.set(a.id, a.status);

      const dest = a.mission?.destination;
      const route = routes.get(a.id);
      if (dest && a.status !== 'AVAILABLE' && a.status !== 'ON_SCENE') {
        const points = [pos, [dest.lat, dest.lng]];
        if (route) route.setLatLngs(points).setStyle({ color: ROUTE_COLOR[a.status] });
        else routes.set(a.id, L.polyline(points, { color: ROUTE_COLOR[a.status], weight: 3, dashArray: '6 8' }).addTo(m));
      } else if (route) {
        route.remove();
        routes.delete(a.id);
      }
    }
    const targeted = new Set(fleet.filter((a) => ['EN_ROUTE', 'ON_SCENE'].includes(a.status)).map((a) => a.mission.patientId));
    homes.forEach((marker, id) => marker.setIcon(homeIcon(targeted.has(id))));
  }, [fleet]);

  const active = fleet.filter((a) => a.status !== 'AVAILABLE');

  return (
    <div className="regulation">
      <Panel
        className="map-panel"
        title="Carte de régulation · Grand Tunis"
        extra={(
          <div className="map-legend" aria-label="Légende">
            <span><i style={{ background: '#164e63' }} /> Hôpital</span>
            <span><i style={{ background: '#0e7490', borderRadius: '50%' }} /> Domicile télésuivi</span>
            <span><i style={{ background: '#dc2626', borderRadius: '50%' }} /> En route</span>
            <span><i style={{ background: '#1d4ed8', borderRadius: '50%' }} /> Transport</span>
          </div>
        )}
      >
        {error && <p className="step-error" style={{ margin: 12 }}>{error}</p>}
        <div ref={mapEl} className="map" role="application" aria-label="Carte des ambulances et des domiciles des patients" />
      </Panel>

      <div className="fleet">
        <p className="hint">Positions calculées par le service REST à partir du plan de mission, simulation accélérée ×6, trajets à vol d'oiseau.</p>
        <div className="kpis" style={{ marginBottom: 0 }}>
          <div className="kpi"><span>Ambulances</span><strong>{fleet.length}</strong></div>
          <div className={`kpi ${active.length ? 'kpi-warn' : 'kpi-ok'}`}><span>En mission</span><strong>{active.length}</strong></div>
        </div>
        {fleet.map((a) => (
          <article key={a.id} className={`unit unit-${a.status}`}>
            <header>
              <strong>{a.callSign} <span className="dim mono">· {a.base}</span></strong>
              <span className="phase">{PHASE[a.status]}</span>
            </header>
            {a.mission ? (
              <>
                <p>Patient : <b>{patients.get(a.mission.patientId)?.fullName ?? a.mission.patientId}</b> · {a.mission.dispatchId}</p>
                <div className="row-actions" style={{ justifyContent: 'space-between' }}>
                  <span className="dim">Fin de la phase dans</span>
                  <span className="eta">{mmss(a.mission.phaseRemainingSeconds)}</span>
                </div>
                <progress value={a.mission.progress} max="1" aria-label={`Progression : ${Math.round(a.mission.progress * 100)} %`} />
              </>
            ) : <p>{a.crew.join(' · ')}</p>}
          </article>
        ))}
        <Panel title="Derniers envois">
          <table className="health-table">
            <thead><tr><th>Envoi</th><th>Heure</th><th>Patient</th><th>Unité</th><th>ETA</th></tr></thead>
            <tbody>
              {dispatches.slice(0, 8).map((d) => (
                <tr key={d.id}>
                  <td className="mono">{d.id}</td>
                  <td className="mono">{fmtTime(d.createdAt)}</td>
                  <td>{patients.get(d.patientId)?.fullName ?? d.patientId}</td>
                  <td>{d.ambulance?.callSign}</td>
                  <td className="mono">{d.etaMinutes} min</td>
                </tr>
              ))}
              {!dispatches.length && <tr><td colSpan="5" className="dim">Aucun envoi. Injectez un arrêt cardiaque ou une chute depuis la surveillance.</td></tr>}
            </tbody>
          </table>
        </Panel>
      </div>
    </div>
  );
}
