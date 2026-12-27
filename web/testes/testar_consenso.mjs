/**
 * O número só pode aparecer quando existe um ritmo.
 *
 * As sessões são séries de cor simuladas, com ruído e luz oscilando devagar, e o
 * pulso é somado só em parte delas. O sorteio tem semente fixa.
 */
import { ConsensoEspectral } from '../js/consenso.js';
import { Medidor } from '../js/medidor.js';

let falhas = 0;
function verificar(nome, passou, detalhe = '') {
  console.log(`  ${passou ? 'ok ' : 'FALHOU'} ${nome}${passou ? '' : `: ${detalhe}`}`);
  if (!passou) falhas++;
}

function sorteador(semente) {
  let a = semente;
  const uniforme = () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(1 - uniforme())) * Math.cos(2 * Math.PI * uniforme());
  return { uniforme, normal };
}

const FPS = 20;

/** Uma medição de 60 s pela mesma porta da página, com a cor já promediada. */
function medir({ semente, bpm = 72, amplitude = 0, harmonica = 0.25, modo = 'rosto', fundo = true, irregular = false, medidor }) {
  const { uniforme, normal } = sorteador(semente);
  const m = medidor ?? new Medidor({ modo });
  const fase = 2 * Math.PI * uniforme();
  let luz = 0;
  const exibidos = [];
  let primeiro = null;
  for (let i = 0; i < 60 * FPS; i++) {
    // O navegador atrasa um quadro em cada quatro, sem mudar a taxa média.
    const t = (i + (irregular && i % 4 === 3 ? 0.6 : 0) + (irregular ? 0.05 * (i % 3) : 0)) / FPS;
    luz = 0.98 * luz + 0.0004 * normal();
    const angulo = (2 * Math.PI * bpm * t) / 60 + fase;
    const pulso = amplitude * (Math.sin(angulo) + harmonica * Math.sin(2 * angulo));
    const cor = (base, ganho) => base * (1 + luz) * (1 - ganho * pulso) + 0.05 * normal();
    if (m.inicio === null) m.inicio = t;
    m.amostras.push({
      t,
      r: cor(150, 0.33),
      g: cor(110, 0.77),
      b: cor(90, 0.53),
      fundo: fundo
        ? { vermelho: 120 * (1 + luz), verde: 120 * (1 + luz), azul: 120 * (1 + luz) }
        : null,
    });
    while (t - m.amostras[0].t > m.janelaS * 1.3) m.amostras.shift();
    if (i % FPS === 0) {
      const exibido = m.analisar()?.bpmExibido;
      if (exibido) {
        exibidos.push(exibido);
        primeiro ??= t;
      }
    }
  }
  return { exibidos, primeiro, final: m.resultadoFinal() };
}

console.log('\nSem pulso, a página não mostra número');
for (const fundo of [true, false]) {
  const sessoes = Array.from({ length: 40 }, (_, i) => medir({ semente: 1000 + i, fundo }));
  const mostraram = sessoes.filter((s) => s.final).length;
  verificar(`no máximo 3 de 40 sessões ${fundo ? 'com' : 'sem'} fundo`, mostraram <= 3, `${mostraram} mostraram`);
}

console.log('\nCom pulso, o número aparece e está certo');
for (const bpm of [52, 72, 95, 130]) {
  const s = medir({ semente: 7 + bpm, bpm, amplitude: 0.004 });
  verificar(`${bpm} bpm aparece em até 30 s`, s.primeiro !== null && s.primeiro <= 30, `${s.primeiro}`);
  verificar(`${bpm} bpm medido com erro de até 2 bpm`, Math.abs(s.final?.bpm - bpm) <= 2, `${s.final?.bpm}`);
}

console.log('\nQuadros em intervalos desiguais');
{
  const s = medir({ semente: 21, bpm: 75, amplitude: 0.004, irregular: true });
  verificar('a frequência não muda com a cadência do navegador', Math.abs(s.final?.bpm - 75) <= 1, `${s.final?.bpm}`);
}

console.log('\nModo dedo');
{
  const s = medir({ semente: 5, bpm: 66, amplitude: 0.02, harmonica: 0.4, modo: 'dedo', fundo: false });
  verificar('mede com a segunda harmônica forte, comum no dedo', Math.abs(s.final?.bpm - 66) <= 2, `${s.final?.bpm}`);
}

console.log('\nO consenso não atravessa interrupção');
{
  const medidor = new Medidor();
  medir({ semente: 9, amplitude: 0.004, medidor });
  medidor._descartarSinal();
  verificar('perder o rosto zera o consenso',
    medidor.consensoComFundo.espectros.length === 0 && medidor.consensoSemFundo.espectros.length === 0);
  medidor.reiniciar();
  verificar('reiniciar apaga o resultado final', medidor.resultadoFinal() === null);
}

console.log('\nEntrada degenerada');
{
  const c = new ConsensoEspectral();
  verificar('espectro vazio, zerado ou não finito não vira número',
    c.adicionar([], []) === null
    && c.adicionar([0, 5], [0, 0]) === null
    && c.adicionar([0, 5], [NaN, 1]) === null);
}

console.log(falhas ? `\n${falhas} falharam` : '\nConsenso: tudo passou');
process.exit(falhas ? 1 : 0);
