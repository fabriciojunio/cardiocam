/**
 * A página mede qualquer pessoa com a mesma competência?
 *
 * Os dez tons da escala Monk passam pelo caminho inteiro, do pixel ao número,
 * sob cinco luzes. A imagem tem ruído de sensor e é arredondada para inteiros,
 * que é onde a pele escura perde mais sinal, e o pulso enfraquece com o tom,
 * porque a melanina absorve parte da luz que voltaria.
 */
import { Medidor } from '../js/medidor.js';

const MONK = [
  'f6ede4', 'f3e7db', 'f7ead0', 'eadaba', 'd7bd96',
  'a07e56', '825c43', '604134', '3a312a', '292420',
].map((h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)));

const LUZES = {
  'luz neutra': [1, 1, 1],
  'luz fria': [0.88, 1, 1.18],
  'luz quente': [1.12, 1, 0.75],
  'metade da luz': [0.5, 0.5, 0.5],
  'pouca luz': [0.3, 0.3, 0.3],
};

const GANHO = [0.33, 0.77, 0.53];
const LARGURA = 160;
const ALTURA = 120;
const FPS = 20;
const SEGUNDOS = 45;
// A página usa 320x240. Aqui cada pixel vale por quatro, então o ruído cai à metade.
const RUIDO_DO_SENSOR = 0.75;

let semente = 12345;
const sorteio = () => {
  semente = (Math.imul(semente, 1664525) + 1013904223) >>> 0;
  return semente / 4294967296;
};
const RUIDO = Float32Array.from({ length: 65537 }, () => (
  RUIDO_DO_SENSOR * Math.sqrt(-2 * Math.log(1 - sorteio())) * Math.cos(2 * Math.PI * sorteio())
));

/** Rosto no contorno, com bochecha sombreada e uma franja de cabelo na testa. */
function contextoDoRosto(cor, parede) {
  let k = Math.floor(sorteio() * RUIDO.length);
  return {
    getImageData(x0, y0, largura, altura) {
      const data = new Uint8ClampedArray(largura * altura * 4);
      let i = 0;
      for (let y = y0; y < y0 + altura; y++) {
        for (let x = x0; x < x0 + largura; x++, i += 4) {
          const noRosto = x > 0.25 * LARGURA && x < 0.75 * LARGURA && y > 0.1 * ALTURA && y < 0.9 * ALTURA;
          const cabelo = noRosto && y < 0.24 * ALTURA;
          const base = noRosto ? cor : parede;
          let sombra = noRosto ? 1 - 0.25 * Math.abs(x / LARGURA - 0.5) : 1;
          if (cabelo) sombra = 0.2;
          for (let c = 0; c < 3; c++) {
            k = (k + 1) % RUIDO.length;
            data[i + c] = base[c] * sombra + RUIDO[k];
          }
          data[i + 3] = 255;
        }
      }
      return { data };
    },
  };
}

function medir(tom, luz, indice, comPulso = true) {
  const bpm = 60 + 5 * indice;
  // De 0,5% no tom mais claro a 0,25% no mais escuro.
  const amplitude = comPulso ? 0.005 * (1 - indice / 18) : 0;
  const medidor = new Medidor();
  for (let i = 0; i < SEGUNDOS * FPS; i++) {
    const t = i / FPS;
    const angulo = (2 * Math.PI * bpm * t) / 60;
    const pulso = Math.sin(angulo) + 0.25 * Math.sin(2 * angulo);
    const ambiente = 1 + 0.004 * Math.sin(2 * Math.PI * 0.11 * t);
    const cor = tom.map((v, c) => v * luz[c] * ambiente * (1 - amplitude * GANHO[c] * pulso));
    const parede = luz.map((v) => 170 * v * ambiente);
    medidor.processarQuadro(contextoDoRosto(cor, parede), LARGURA, ALTURA, t);
    if (i % FPS === 0) medidor.analisar();
  }
  return { bpm, amostras: medidor.amostras.length, final: medidor.resultadoFinal() };
}

let falhas = 0;
console.log(`\n${'erro em bpm por tom de Monk'.padEnd(16)}`);
for (const [nome, luz] of Object.entries(LUZES)) {
  const linha = MONK.map((tom, i) => {
    const r = medir(tom, luz, i);
    const erro = r.final ? Math.abs(r.final.bpm - r.bpm) : NaN;
    if (!(erro <= 3)) falhas++;
    if (!r.amostras) return '  sem pele';
    return Number.isNaN(erro) ? '        --' : erro.toFixed(1).padStart(10);
  });
  console.log(`${nome.padEnd(14)}${linha.join('')}`);
}

const semPulso = MONK.filter((tom, i) => medir(tom, LUZES['luz neutra'], i, false).final).length;
console.log(`\nsem pulso, tons que mostraram número: ${semPulso} de ${MONK.length}`);
if (semPulso > 1) falhas++;

console.log(falhas ? `\ntons de pele: ${falhas} falharam` : '\nTons de pele: tudo passou');
process.exit(falhas ? 1 : 0);
