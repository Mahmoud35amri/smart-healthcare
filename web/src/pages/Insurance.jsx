import { Fragment, useEffect, useState } from 'react';
import { api, parseSoap, soap, toXml } from '../api.js';
import { Code, Panel } from '../ui.jsx';

const ACTES = [
  ['CONS-G', 'Consultation généraliste — C 1'], ['CONS-S', 'Consultation spécialiste — CS 1'], ['TELECONS', 'Téléconsultation — C 1'],
  ['VISITE-D', 'Visite à domicile — V 1'], ['ECG', 'Électrocardiogramme — K 10'], ['RADIO-TH', 'Radiographie thorax — Z 15'],
  ['BILAN-B', 'Bilan biologique — B 60'], ['SOINS-INF', 'Soins infirmiers — AMI 2'], ['URG', 'Forfait urgences — FU 1'],
  ['AMB', 'Transport ambulance — AMB 1'], ['HOSP-J', "Journée d'hospitalisation — FJ 1"],
];
const REGIMES = [['FILIERE_PUBLIQUE', 'Filière publique'], ['FILIERE_PRIVEE', 'Filière privée'], ['REMBOURSEMENT', 'Remboursement']];

const OPERATIONS = [
  { id: 'consulterDossier', label: 'Consulter le dossier', desc: 'Dossier certifié, antécédents, APCI', fields: ['patient'], build: (f) => ({ identifiantUnique: f.patient }) },
  { id: 'verifierDroitsCNAM', label: 'Vérifier les droits CNAM', desc: 'Couverture et garantie pour un acte coté', fields: ['patient', 'acte'], build: (f) => ({ identifiantUnique: f.patient, codeActe: f.acte }) },
  {
    id: 'emettreFeuilleDeSoins', label: 'Émettre une feuille de soins', desc: 'Actes enregistrés, signature RSA-SHA256', fields: ['patient', 'medecin', 'actes'],
    build: (f) => ({ identifiantUnique: f.patient, codeMedecin: f.medecin, acte: f.actes.map((codeActe) => ({ codeActe, quantite: 1 })) }),
  },
  { id: 'verifierFeuilleDeSoins', label: 'Vérifier une signature', desc: 'Authenticité et intégrité d\'une feuille', fields: ['numero', 'signature'], build: (f) => ({ numeroFeuille: f.numero, signature: f.signature }) },
  { id: 'consulterHistorique', label: 'Historique certifié', desc: 'Feuilles de soins émises', fields: ['patient'], build: (f) => ({ identifiantUnique: f.patient }) },
  {
    id: 'comparerGaranties', label: 'Comparer deux prises en charge', desc: 'Acte × régime, écart de remboursement', fields: ['patient', 'compare'],
    build: (f) => ({ identifiantUnique: f.patient, priseEnChargeA: { codeActe: f.acteA, regime: f.regimeA }, priseEnChargeB: { codeActe: f.acteB, regime: f.regimeB } }),
  },
];

const INITIAL = {
  patient: 'PAT-1001', acte: 'CONS-S', medecin: 'DOC-01', actes: ['CONS-S', 'ECG'], numero: '', signature: '',
  acteA: 'CONS-S', regimeA: 'FILIERE_PUBLIQUE', acteB: 'CONS-S', regimeB: 'REMBOURSEMENT',
};

// Altère un caractère au milieu de la signature (démonstration d'une falsification).
const tamper = (sig) => {
  const i = Math.floor(sig.length / 2);
  return sig.slice(0, i) + (sig[i] === 'A' ? 'B' : 'A') + sig.slice(i + 1);
};

export default function Insurance({ patients }) {
  const [opId, setOpId] = useState(OPERATIONS[0].id);
  const [form, setForm] = useState(INITIAL);
  const [doctors, setDoctors] = useState([]);
  const [exchange, setExchange] = useState(null);
  const [busy, setBusy] = useState(false);
  const op = OPERATIONS.find((o) => o.id === opId);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  useEffect(() => { api('GET', '/api/rest/doctors').then(setDoctors).catch(() => {}); }, []);

  const call = async (e) => {
    e.preventDefault();
    setBusy(true);
    const t0 = performance.now();
    try {
      const r = await soap(op.id, toXml(op.build(form)));
      const parsed = parseSoap(r.response);
      setExchange({ ...r, ...parsed, op: op.id, ms: Math.round(performance.now() - t0) });
      const feuille = parsed.result?.feuille;
      if (op.id === 'emettreFeuilleDeSoins' && feuille) set({ numero: feuille.numeroFeuille, signature: feuille.signature });
    } catch (err) {
      setExchange({ op: op.id, error: err.message });
    } finally {
      setBusy(false);
    }
  };

  const patientOptions = [...patients.values()];

  return (
    <div className="insurance">
      <aside className="ops">
        <p className="eyebrow">Service legacy · SOAP 1.1 · document/literal</p>
        <ol>
          {OPERATIONS.map((o) => (
            <li key={o.id}>
              <button type="button" className={o.id === opId ? 'active' : ''} onClick={() => { setOpId(o.id); setExchange(null); }}>
                <code>{o.id}</code>
                <span>{o.label}</span>
                <small>{o.desc}</small>
              </button>
            </li>
          ))}
        </ol>
        <a className="btn btn-ghost btn-small" href="/api/docs/dossier-cnam.wsdl" target="_blank" rel="noreferrer">Ouvrir le WSDL</a>
      </aside>

      <div className="soap-main">
        <Panel title={op.label} className="soap-form">
          <form onSubmit={call}>
            {op.fields.includes('patient') && (
              <label>Patient (identifiant unique)
                <select value={form.patient} onChange={(e) => set({ patient: e.target.value })}>
                  {patientOptions.map((p) => <option key={p.id} value={p.id}>{p.id} — {p.fullName}</option>)}
                </select>
              </label>
            )}
            {op.fields.includes('acte') && (
              <label>Acte coté
                <select value={form.acte} onChange={(e) => set({ acte: e.target.value })}>
                  {ACTES.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                </select>
              </label>
            )}
            {op.fields.includes('medecin') && (
              <label>Médecin
                <select value={form.medecin} onChange={(e) => set({ medecin: e.target.value })}>
                  {doctors.map((d) => <option key={d.id} value={d.id}>{d.id} — Dr. {d.firstName} {d.lastName}</option>)}
                </select>
              </label>
            )}
            {op.fields.includes('actes') && (
              <fieldset className="checks">
                <legend>Actes réalisés</legend>
                {ACTES.map(([code, label]) => (
                  <label key={code} className="check">
                    <input type="checkbox" checked={form.actes.includes(code)}
                      onChange={(e) => set({ actes: e.target.checked ? [...form.actes, code] : form.actes.filter((c) => c !== code) })} />
                    {label}
                  </label>
                ))}
              </fieldset>
            )}
            {op.fields.includes('numero') && (
              <label>Numéro de feuille
                <input value={form.numero} onChange={(e) => set({ numero: e.target.value })} placeholder="FS-2026-000001" required />
              </label>
            )}
            {op.fields.includes('signature') && (
              <label>Signature (base64)
                <textarea rows={4} value={form.signature} onChange={(e) => set({ signature: e.target.value })} required />
                <span className="row-actions">
                  <button type="button" className="btn btn-small btn-ghost" disabled={!form.signature} onClick={() => set({ signature: tamper(form.signature) })}>Altérer 1 caractère</button>
                  <span className="dim">Astuce : émettez d'abord une feuille, ses numéro et signature sont repris ici.</span>
                </span>
              </label>
            )}
            {op.fields.includes('compare') && (
              <div className="compare">
                {[['A', 'acteA', 'regimeA'], ['B', 'acteB', 'regimeB']].map(([name, acteKey, regimeKey]) => (
                  <fieldset key={name}>
                    <legend>Prise en charge {name}</legend>
                    <select value={form[acteKey]} onChange={(e) => set({ [acteKey]: e.target.value })} aria-label={`Acte ${name}`}>
                      {ACTES.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                    </select>
                    <select value={form[regimeKey]} onChange={(e) => set({ [regimeKey]: e.target.value })} aria-label={`Régime ${name}`}>
                      {REGIMES.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                    </select>
                  </fieldset>
                ))}
              </div>
            )}
            <button type="submit" className="btn btn-primary" disabled={busy || (op.id === 'emettreFeuilleDeSoins' && !form.actes.length)}>
              {busy ? 'Appel SOAP…' : `Invoquer ${op.id}`}
            </button>
          </form>
        </Panel>

        {exchange?.op === op.id && (
          <>
            <Panel
              className="soap-result"
              title={exchange.fault ? 'SOAP Fault' : exchange.error ? 'Erreur' : 'Résultat'}
              extra={exchange.status ? <span className="mono dim">HTTP {exchange.status} · {exchange.ms} ms</span> : null}
            >
              {exchange.error && <p className="step-error">{exchange.error}</p>}
              {exchange.fault && <p className="step-error">{exchange.fault.faultstring} <span className="mono">({exchange.fault.detail?.erreurDossier?.code})</span></p>}
              {exchange.result && <Verdict op={op.id} result={exchange.result} />}
              {exchange.result && <Tree data={exchange.result} />}
            </Panel>
            {exchange.request && (
              <div className="soap-xml">
                <Panel title="Enveloppe envoyée"><Code text={exchange.request} kind="xml" /></Panel>
                <Panel title="Enveloppe reçue"><Code text={exchange.response} kind="xml" /></Panel>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Verdict({ op, result }) {
  if (op === 'verifierFeuilleDeSoins') {
    const ok = result.valide === 'true';
    return <p className={`verdict ${ok ? 'ok' : 'crit'}`}>{result.message}</p>;
  }
  if (op === 'verifierDroitsCNAM') {
    const ok = result.couvert === 'true';
    return <p className={`verdict ${ok ? 'ok' : 'crit'}`}>{ok ? `Couvert à ${result.garantie.tauxRemboursement} %` : 'Non couvert'} — {result.motif}</p>;
  }
  if (op === 'comparerGaranties') return <p className="verdict ok">{result.recommandation}</p>;
  return null;
}

function Tree({ data }) {
  if (data == null || typeof data !== 'object') {
    const text = String(data ?? '');
    return <span className={text === 'true' ? 'ok-text' : text === 'false' ? 'crit-text' : text.length > 60 ? 'mono wrap' : ''}>{text}</span>;
  }
  if (Array.isArray(data)) return <ol className="kv-list">{data.map((d, i) => <li key={i}><Tree data={d} /></li>)}</ol>;
  return (
    <dl className="kv">
      {Object.entries(data).map(([k, v]) => (
        <Fragment key={k}>
          <dt>{k}</dt>
          <dd><Tree data={v} /></dd>
        </Fragment>
      ))}
    </dl>
  );
}
