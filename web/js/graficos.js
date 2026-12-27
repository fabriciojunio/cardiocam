/** Desenho da onda e do espectro, com as cores vindas dos tokens da página. */
import { BPM_MAXIMO, BPM_MINIMO } from './medidor.js';

const cor = (token) => getComputedStyle(document.documentElement).getPropertyValue(token).trim();

function preparar(canvas) {
  const escala = window.devicePixelRatio || 1;
  const { width, height } = canvas.getBoundingClientRect();
  if (width && (canvas.width !== Math.round(width * escala) || canvas.height !== Math.round(height * escala))) {
    canvas.width = Math.round(width * escala);
    canvas.height = Math.round(height * escala);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(escala, 0, 0, escala, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  return { ctx, largura: canvas.width / escala, altura: canvas.height / escala };
}

function tracar(ctx, pontos, token, espessura) {
  ctx.beginPath();
  pontos.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.strokeStyle = cor(token);
  ctx.lineWidth = espessura;
  ctx.lineJoin = 'round';
  ctx.stroke();
}

/** `estavel` muda o traço: tinta cheia para pulso medido, cinza para sinal ainda sem ritmo. */
export function desenharOnda(canvas, sinal, estavel) {
  const { ctx, largura, altura } = preparar(canvas);
  if (!sinal || sinal.length < 2) return;
  let min = Infinity;
  let max = -Infinity;
  for (const v of sinal) {
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  const margem = 16;
  const amplitude = max - min || 1;
  tracar(
    ctx,
    Array.from(sinal, (v, i) => [
      (i / (sinal.length - 1)) * largura,
      altura - margem - ((v - min) / amplitude) * (altura - 2 * margem),
    ]),
    estavel ? '--text' : '--border-strong',
    estavel ? 2.4 : 1.6,
  );
}

export function desenharEspectro(canvas, espectro, bpm) {
  const { ctx, largura, altura } = preparar(canvas);
  if (!espectro || espectro.length < 2) return;
  const maior = Math.max(...espectro.map((p) => p.potencia)) || 1;
  const x = (valor) => ((valor - BPM_MINIMO) / (BPM_MAXIMO - BPM_MINIMO)) * largura;
  if (Number.isFinite(bpm)) tracar(ctx, [[x(bpm), 0], [x(bpm), altura]], '--marca', 1.5);
  tracar(
    ctx,
    espectro.map((p, i) => [
      (i / (espectro.length - 1)) * largura,
      altura - 4 - (p.potencia / maior) * (altura - 12),
    ]),
    '--text',
    1.8,
  );
}
