/**
 * Consenso no tempo: só vira número o ritmo que se repete.
 *
 * É a mesma regra da versão em Python (`src/cardiocam/sinais/consenso.py`). O ruído troca de pico a cada janela e o pulso não, então
 * os espectros das últimas janelas são combinados por média geométrica e o ritmo
 * só é aceito quando o maior pico supera com folga o segundo colocado, por
 * algumas janelas seguidas.
 */

const BPM_INICIAL = 45;
const BPM_FINAL = 180;
const PASSO_BPM = 0.5;

const JANELAS_COMBINADAS = 40;
const JANELAS_MINIMAS = 5;
const JANELAS_SEGUIDAS = 3;

/** Distância a partir da qual outro pico conta como concorrente. */
const VIZINHANCA_BPM = 12;

/** Quanto o ritmo pode mudar entre janelas sem perder a sequência. */
const SALTO_MAXIMO_BPM = 4;

/** Com poucas janelas o acaso produz picos mais altos: a exigência começa maior. */
const MARGEM_BASE = 3.1;
const MARGEM_INICIAL = 12;

/**
 * Quanto a margem é multiplicada na página, medido em 360 sessões só com ruído
 * de webcam e 80 com ruído 1/f. Corrigindo pela luz do fundo, 0% e 5% delas
 * mostraram número. Sem fundo a luz oscilando se parece mais com pulso, e só com
 * exigência maior o acaso caiu para 1,4% e 2,5%.
 */
export const RIGOR = { comFundo: 1.15, semFundo: 1.5 };

/** Janela de análise com que as margens foram calibradas. */
export const JANELA_CALIBRADA_S = 10;

const GRADE_BPM = Array.from(
  { length: (BPM_FINAL - BPM_INICIAL) / PASSO_BPM + 1 },
  (_, i) => BPM_INICIAL + i * PASSO_BPM,
);

/** Interpolação linear das potências na grade fixa de batimentos. */
function naGrade(frequencias, potencias) {
  const ultimo = frequencias.length - 1;
  let k = 0;
  return GRADE_BPM.map((bpm) => {
    const f = bpm / 60;
    if (f <= frequencias[0]) return potencias[0];
    if (f >= frequencias[ultimo]) return potencias[ultimo];
    while (frequencias[k + 1] < f) k++;
    const peso = (f - frequencias[k]) / (frequencias[k + 1] - frequencias[k]);
    return potencias[k] + peso * (potencias[k + 1] - potencias[k]);
  });
}

export class ConsensoEspectral {
  constructor(rigor = 1) {
    this.rigor = rigor;
    this.reiniciar();
  }

  reiniciar() {
    this.espectros = [];
    this.seguidas = 0;
    this.bpmAnterior = null;
  }

  /**
   * Inclui o espectro de uma janela.
   *
   * @returns {{bpm: number, margem: number, exigida: number, estavel: boolean,
   *   confianca: string} | null} `null` enquanto não há janelas suficientes.
   */
  adicionar(frequencias, potencias) {
    if (frequencias.length < 2) return null;
    const naFaixa = naGrade(frequencias, potencias);
    const total = naFaixa.reduce((soma, p) => soma + p, 0);
    if (!Number.isFinite(total) || total <= 0) return null;

    // O logaritmo faz de uma janela com movimento forte só um voto, e não o resultado.
    this.espectros.push(naFaixa.map((p) => Math.log(p / total + 1e-6)));
    if (this.espectros.length > JANELAS_COMBINADAS) this.espectros.shift();
    const janelas = this.espectros.length;
    if (janelas < JANELAS_MINIMAS) return null;

    const combinado = GRADE_BPM.map((_, i) => (
      Math.exp(this.espectros.reduce((soma, e) => soma + e[i], 0) / janelas)
    ));
    const pico = combinado.indexOf(Math.max(...combinado));
    const bpm = GRADE_BPM[pico];
    const concorrente = Math.max(
      ...combinado.filter((_, i) => Math.abs(GRADE_BPM[i] - bpm) > VIZINHANCA_BPM),
    );
    const margem = combinado[pico] / concorrente;
    const exigida = this.rigor * (MARGEM_BASE + MARGEM_INICIAL / janelas);

    const manteve = this.bpmAnterior !== null
      && Math.abs(bpm - this.bpmAnterior) <= SALTO_MAXIMO_BPM;
    if (margem < exigida) this.seguidas = 0;
    else this.seguidas = manteve ? this.seguidas + 1 : 1;
    this.bpmAnterior = bpm;

    const estavel = this.seguidas >= JANELAS_SEGUIDAS;
    let confianca = 'aguardando';
    if (estavel) confianca = margem >= 2 * exigida ? 'alta' : 'média';
    return { bpm, margem, exigida, estavel, confianca };
  }
}
