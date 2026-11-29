// Flux temps réel (SSE) : connexions longues que la limitation de débit ne voit pas (elle compte les requêtes).
// Sans plafond, un script ouvrirait des centaines de flux et épuiserait la mémoire de la gateway.
// Plafond par IP (les comptes de démonstration sont partagés) et global. Un onglet du client en ouvre 3 au plus.
export const isStream = (req) =>
  req.path === '/telemetry/stream' || req.path === '/workflows/stream'
  || (req.path.startsWith('/graphql') && /text\/event-stream|multipart\/mixed/.test(req.get('accept') ?? ''));

export function limitStreams({ perIp, total, onLimit }) {
  const open = new Map(); // ip -> flux ouverts
  let count = 0;
  return (req, res, next) => {
    if (!isStream(req)) return next();
    const mine = open.get(req.ip) ?? 0;
    if (mine >= perIp || count >= total) return onLimit(res);
    open.set(req.ip, mine + 1);
    count += 1;
    res.once('close', () => {
      count -= 1;
      const left = open.get(req.ip) - 1;
      if (left > 0) open.set(req.ip, left);
      else open.delete(req.ip);
    });
    return next();
  };
}
