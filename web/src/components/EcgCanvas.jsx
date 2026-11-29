import { useEffect, useRef } from 'react';

// Tracé ECG à balayage, comme sur un moniteur de réanimation : le curseur avance à vitesse constante
// et efface devant lui. Un tampon d'environ 0,6 s absorbe la gigue réseau (paquets de 250 échantillons/s).
export default function EcgCanvas({ subscribe, color = '#0369a1', seconds = 5, sampleRate = 250 }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    let queue = [];
    let playing = false;
    let x = 0;
    let lastY = null;
    let carry = 0;
    let last = performance.now();
    let width = 0;
    let height = 0;
    let frame;

    const unsubscribe = subscribe((samples) => {
      queue = queue.concat(samples);
      if (queue.length > sampleRate * 3) queue = queue.slice(-sampleRate); // rattrape un retard (onglet en arrière-plan)
    });

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      x = 0;
      lastY = null;
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    const yOf = (uv) => height * 0.6 - (uv / 1400) * height * 0.52;
    const GAP = 16;

    const draw = (now) => {
      const dt = Math.min((now - last) / 1000, 0.25);
      last = now;
      if (!playing && queue.length >= sampleRate * 0.6) playing = true;
      if (playing && width > 0) {
        carry += dt * sampleRate;
        let n = Math.floor(carry);
        carry -= n;
        if (n > queue.length) {
          n = queue.length;
          playing = false;
        }
        const step = width / (seconds * sampleRate);
        const span = n * step + GAP;
        ctx.clearRect(x, 0, span, height);
        if (x + span > width) ctx.clearRect(0, 0, x + span - width, height);

        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        if (lastY !== null) ctx.moveTo(x, lastY);
        for (const uv of queue.splice(0, n)) {
          const y = yOf(uv);
          x += step;
          if (x > width) {
            ctx.stroke();
            ctx.beginPath();
            x = 0;
            ctx.moveTo(0, y);
          } else if (lastY === null) {
            ctx.moveTo(x, y);
          } else {
            ctx.lineTo(x, y);
          }
          lastY = y;
        }
        ctx.stroke();
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      unsubscribe();
    };
  }, [subscribe, color, seconds, sampleRate]);

  return <canvas ref={canvasRef} className="ecg-canvas" role="img" aria-label="Tracé ECG en direct, dérivation II" />;
}
