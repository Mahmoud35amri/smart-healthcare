import { useEffect, useRef, useState } from 'react';

export function useHashRoute() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  return { page: path.split('/')[0], params: new URLSearchParams(query) };
}

export const navigate = (to) => { window.location.hash = to; };

// Abonnement SSE : `handlers` = { nomEvénement: (donnéesJSON) => ... } ; reconnexion automatique du navigateur.
export function useEventSource(url, handlers) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const [state, setState] = useState('connecting');
  useEffect(() => {
    if (!url) return undefined;
    const source = new EventSource(url, { withCredentials: true });
    source.onopen = () => setState('open');
    source.onerror = () => setState(source.readyState === EventSource.CLOSED ? 'closed' : 'reconnecting');
    for (const name of Object.keys(handlersRef.current)) {
      source.addEventListener(name, (event) => {
        try {
          handlersRef.current[name]?.(JSON.parse(event.data));
        } catch (err) {
          console.error(`SSE ${name} :`, err);
        }
      });
    }
    return () => source.close();
  }, [url]);
  return state;
}

export function useInterval(fn, ms) {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    fnRef.current();
    const id = setInterval(() => fnRef.current(), ms);
    return () => clearInterval(id);
  }, [ms]);
}
