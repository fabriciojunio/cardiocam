/**
 * Pipeline de medição: do quadro de vídeo ao número.
 *
 * Diferença deliberada em relação à versão em Python: aqui não há detecção
 * automática de rosto. A cascata de Haar não existe no navegador, e trazer um
 * modelo de rede neural custaria alguns megabytes de download.
 *
 * A saída foi pedir que a pessoa encaixe o rosto num contorno na tela. Parece
 * um retrocesso e não é: com o rosto ancorado num lugar fixo, a região medida
 * para de tremer entre quadros, e esse tremor é justamente o que mais estraga
 * a medição na versão automática. Quem posiciona o rosto está, de graça,
 * fazendo o trabalho do estabilizador.
 */

import { ConsensoEspectral, JANELA_CALIBRADA_S, RIGOR } from './consenso.js';
import {
  desvioPadrao,
  espectroPotencia,
  estimarFrequencia,
  media,
  passaFaixa,
  reamostrarUniforme,
  removerReferencia,
} from './dsp.js';

/**
 * Filtragem do sinal do dedo. O sinal é forte o bastante para dispensar
 * qualquer combinação de canais; basta tirar a tendência e a banda.
 */
function passaFaixaDedo(canal, fps) {
  return passaFaixa(canal.map((x) => -x), fps, BANDA.minHz, BANDA.maxHz);
}
import { classificarPele, medirPele } from './pele.js';
import { extrairPulso } from './rppg.js';

export const BANDA = { minHz: 0.75, maxHz: 3.3 };

export const BPM_MINIMO = BANDA.minHz * 60;
export const BPM_MAXIMO = BANDA.maxHz * 60;

/**
 * Onde o contorno desenhado na tela fica dentro do quadro. É a caixa que o
 * rosto deve preencher, e faz o papel que a cascata de Haar faz na versão em
 * Python: definir a referência a partir da qual as sub-regiões são calculadas.
 */
export const CAIXA_ROSTO = { x: 0.27, y: 0.12, largura: 0.46, altura: 0.76 };

/**
 * Testa e bochechas, em frações da caixa do rosto. São as mesmas proporções da
 * versão em Python, então as duas implementações medem a mesma coisa.
 *
 * Boca e olhos ficam de fora de propósito: piscar e falar produzem movimento
 * exatamente na banda de frequência do coração, e esse é o tipo de artefato que
 * nenhuma filtragem posterior remove.
 */
export const REGIOES_NA_CAIXA = [
  { x: 0.24, y: 0.12, largura: 0.52, altura: 0.20 },
  { x: 0.08, y: 0.50, largura: 0.30, altura: 0.30 },
  { x: 0.62, y: 0.50, largura: 0.30, altura: 0.30 },
];

/** Regiões já convertidas para frações do quadro inteiro. */
export const REGIOES = REGIOES_NA_CAIXA.map((r) => ({
  x: CAIXA_ROSTO.x + r.x * CAIXA_ROSTO.largura,
  y: CAIXA_ROSTO.y + r.y * CAIXA_ROSTO.altura,
  largura: r.largura * CAIXA_ROSTO.largura,
  altura: r.altura * CAIXA_ROSTO.altura,
}));

/**
 * Faixas laterais usadas como referência de iluminação. Ficam fora da caixa do
 * rosto, então não têm pulso: o que oscila nelas é a luz do ambiente ou o ganho
 * da câmera se ajustando.
 */
/*
  As faixas laterais fixas que ficavam aqui foram removidas.

  Elas eram a referência de iluminação de quando o rosto estava sempre no meio
  do quadro, preso num contorno. Com o rosto rastreado, a referência passou a
  ser o quadro inteiro menos a caixa do rosto, que dá milhares de pixels em
  qualquer enquadramento. Ver `medirFundo`.
*/

/**
 * Média RGB do fundo: tudo que não é o rosto e não parece pele.
 *
 * ## Por que o quadro inteiro, e não duas faixas laterais
 *
 * A versão anterior media duas faixas fixas nas bordas, e devolvia `null` com
 * menos de 100 pixels úteis. Isso se tornou frágil quando o rosto passou a ser
 * rastreado: as faixas que não encostam no rosto são escolhidas conforme a
 * posição dele, e com o rosto perto de uma borda sobrava faixa pequena ou
 * nenhuma.
 *
 * E o preço de um `null` é desproporcional. A rectificação exige fundo em
 * **todas** as amostras da janela, porque interpolar buraco na referência
 * introduziria justamente o artefato lento que ela existe para remover. Com
 * janela de 25 segundos a 60 quadros, **um único quadro sem fundo descarta a
 * correção de 1.500 quadros**, e em silêncio.
 *
 * Isso importa muito aqui. Medido na câmera do usuário, o ruído dominante não é
 * do sensor: com a captura em 1080p reduzida para 320, o ruído de leitura já
 * está dividido por mais de duzentos, e ainda assim a relação sinal-ruído fica
 * perto de zero. O que sobra é ruído **correlacionado**, e a maior fonte dele é
 * o controle automático da câmera, que nem sempre dá para travar. A
 * rectificação por fundo é precisamente o que cobre esse caso, então deixá-la
 * cair em silêncio é perder a defesa principal.
 *
 * Usar o quadro inteiro menos o rosto dá milhares de pixels em qualquer
 * enquadramento, e torna o `null` praticamente impossível.
 *
 * `caixaRosto` é excluída com margem, porque a borda do rosto tem pele que a
 * classificação por cor deixa passar, e pele tem pulso: contaminar a referência
 * com pulso faria a correção remover justamente o que se quer medir.
 */
export function medirFundo(contexto, largura, altura, passo = 4, caixaRosto = null, margem = 0.75) {
  let somaR = 0;
  let somaG = 0;
  let somaB = 0;
  let usados = 0;
  let estourados = 0;

  /*
    A região excluída é a **pessoa**, não só o rosto.

    A primeira versão excluía a caixa do rosto com 15% de margem, e piorou a
    medição de forma mensurável: num enquadramento com roupão claro ocupando
    metade do quadro, a dispersão entre janelas foi de 0,10 para 10,12 bpm e a
    relação sinal-ruído de -0,9 para -5,8 dB.

    A causa é direta quando se olha: ombros e roupa **se movem com a pessoa**.
    Uma referência de iluminação que contém movimento do próprio sujeito deixa
    de ser referência de iluminação. O filtro de pele não pega isso, porque
    roupa não é pele.

    A correção usa um prior geométrico banal e confiável: o corpo fica **abaixo
    e em volta** da cabeça. Exclui-se uma faixa larga em torno do rosto e tudo
    que está abaixo dele até a base do quadro. O que sobra são os cantos de
    cima e as laterais altas, que é parede e móvel.
  */
  let ex0 = -1;
  let ey0 = -1;
  let ex1 = -1;
  let ey1 = -1;
  if (caixaRosto) {
    // Três quartos da largura do rosto para cada lado cobre ombro de adulto
    // em enquadramento de meio corpo.
    const mx = caixaRosto.largura * margem;
    ex0 = Math.floor((caixaRosto.x - mx) * largura);
    ex1 = Math.ceil((caixaRosto.x + caixaRosto.largura + mx) * largura);
    // Para cima só o cabelo; para baixo, tudo, porque é onde o corpo está.
    ey0 = Math.floor((caixaRosto.y - caixaRosto.altura * 0.35) * altura);
    ey1 = altura;
  }

  const dados = contexto.getImageData(0, 0, largura, altura).data;

  for (let y = 0; y < altura; y += passo) {
    const dentroVertical = y >= ey0 && y < ey1;
    for (let x = 0; x < largura; x += passo) {
      if (dentroVertical && x >= ex0 && x < ex1) continue;

      const i = (y * largura + x) * 4;
      const r = dados[i];
      const g = dados[i + 1];
      const b = dados[i + 2];
      if (0.299 * r + 0.587 * g + 0.114 * b >= 240) estourados++;
      // Pele fora da caixa do rosto é pescoço, mão ou outra pessoa, e tem
      // pulso. Entra como contaminação, não como referência.
      if (classificarPele(r, g, b)) continue;
      somaR += r;
      somaG += g;
      somaB += b;
      usados++;
    }
  }

  if (usados < 100) return null;
  return {
    vermelho: somaR / usados,
    verde: somaG / usados,
    azul: somaB / usados,
    estourado: estourados / usados,
  };
}

/**
 * Retira de cada canal do rosto a parte explicável pelo mesmo canal do fundo.
 * A média original é reposta porque os algoritmos cromáticos normalizam pela
 * média temporal e precisam do nível de partida.
 */
export function rectificarPeloFundo(serie, fundo) {
  if (!fundo || !fundo.verde || fundo.verde.length !== serie.verde.length) return serie;
  const limpar = (canal, referencia) => {
    const m = media(canal);
    return removerReferencia(canal, referencia).map((x) => x + m);
  };
  return {
    vermelho: limpar(serie.vermelho, fundo.vermelho),
    verde: limpar(serie.verde, fundo.verde),
    azul: limpar(serie.azul, fundo.azul),
  };
}

/**
 * Região central usada no modo dedo. O dedo encostado cobre a lente inteira,
 * então basta evitar as bordas, onde entra luz que vazou por fora.
 */
export const REGIAO_DEDO = { x: 0.3, y: 0.3, largura: 0.4, altura: 0.4 };

/**
 * Média dos canais no modo dedo, sem classificar pele.
 *
 * Com o dedo sobre a lente e a lanterna acesa, a imagem inteira é tecido
 * iluminado por transiluminação, e o classificador de pele não serve: a cor
 * fica vermelha saturada, fora da faixa de crominância de pele vista à luz
 * ambiente. Medir tudo é o certo aqui.
 *
 * Também informa se o dedo está bem posicionado. Cobertura ruim deixa entrar
 * luz do ambiente pela borda, e aí o que se mede é a luz da sala e não o
 * sangue.
 */
export function medirDedo(contexto, largura, altura, passo = 4) {
  const rx = Math.round(REGIAO_DEDO.x * largura);
  const ry = Math.round(REGIAO_DEDO.y * altura);
  const rl = Math.max(1, Math.round(REGIAO_DEDO.largura * largura));
  const ra = Math.max(1, Math.round(REGIAO_DEDO.altura * altura));
  const dados = contexto.getImageData(rx, ry, rl, ra).data;

  let somaR = 0;
  let somaG = 0;
  let somaB = 0;
  let n = 0;
  for (let y = 0; y < ra; y += passo) {
    for (let x = 0; x < rl; x += passo) {
      const i = (y * rl + x) * 4;
      somaR += dados[i];
      somaG += dados[i + 1];
      somaB += dados[i + 2];
      n++;
    }
  }
  if (!n) return null;

  const vermelho = somaR / n;
  const verde = somaG / n;
  const azul = somaB / n;

  // O dedo iluminado por trás fica muito mais vermelho que verde e azul.
  // Sem essa dominância, não há dedo cobrindo a lente.
  const cobreALente = vermelho > 60 && vermelho > 1.6 * verde && vermelho > 1.6 * azul;
  return { vermelho, verde, azul, pixels: n, cobreALente };
}

export class Medidor {
  /**
   * @param {object} opcoes
   * @param {number} opcoes.janelaS  segundos acumulados antes de estimar
   * @param {string} opcoes.algoritmo  pos, chrom ou verde
   */
  constructor({ janelaS = JANELA_CALIBRADA_S, algoritmo = 'pos', usarFundo = true, modo = 'rosto' } = {}) {
    this.janelaS = janelaS;
    this.algoritmo = algoritmo;
    this.usarFundo = usarFundo;
    this.modo = modo;
    this.reiniciar();
  }

  reiniciar() {
    this.amostras = [];
    this.ultimaAnalise = null;
    this.historico = [];
    this.publicados = [];
    this.consensoComFundo = new ConsensoEspectral(RIGOR.comFundo);
    this.consensoSemFundo = new ConsensoEspectral(RIGOR.semFundo);
    this.quadrosSemPele = 0;
    this.inicio = null;
    this.quadrosSemFundo = 0;
  }

  /** O sinal foi perdido: o que vier depois não pode herdar o consenso de antes. */
  _descartarSinal() {
    this.amostras = [];
    this.ultimaAnalise = null;
    this.consensoComFundo.reiniciar();
    this.consensoSemFundo.reiniciar();
  }

  get duracaoAcumulada() {
    if (this.amostras.length < 2) return 0;
    return this.amostras[this.amostras.length - 1].t - this.amostras[0].t;
  }

  /**
   * Luminância média da pele medida, de 0 a 255.
   *
   * Serve para a interface avisar quando a imagem está escura demais para a
   * medição ter chance. Não é estética: a variação que carrega o pulso é de
   * 0,1% a 1% da intensidade, então numa região com luminância 20 o pulso vale
   * entre 0,02 e 0,2 níveis, e o sensor quantiza em números inteiros. O sinal
   * fica abaixo do passo de quantização, e só sobrevive porque a média
   * espacial sobre milhares de pixels recupera parte dele. Dobrar a
   * luminância dobra o sinal antes de qualquer processamento, e é a
   * providência mais eficaz que existe do lado de quem mede.
   *
   * Usa os coeficientes de luminância da recomendação BT.601, que são os
   * mesmos usados na conversão para YCrCb da segmentação de pele.
   */
  get luminanciaMedia() {
    if (this.amostras.length === 0) return NaN;
    let soma = 0;
    for (const a of this.amostras) {
      soma += 0.299 * a.r + 0.587 * a.g + 0.114 * a.b;
    }
    return soma / this.amostras.length;
  }

  /** Luminância do ambiente em volta do rosto, ou 0 quando ele não aparece. */
  get luminanciaDoFundo() {
    const fundo = this.amostras[this.amostras.length - 1]?.fundo;
    return fundo ? 0.299 * fundo.vermelho + 0.587 * fundo.verde + 0.114 * fundo.azul : 0;
  }

  /** Fração do fundo no branco total: lâmpada ou janela aparecendo atrás. */
  get fundoEstourado() {
    return this.amostras[this.amostras.length - 1]?.fundo?.estourado ?? 0;
  }

  get progresso() {
    return Math.min(1, this.duracaoAcumulada / this.janelaS);
  }

  /** Taxa real de quadros, medida pelos carimbos de tempo e não pela nominal. */
  get fpsEfetivo() {
    if (this.amostras.length < 10) return 30;
    const intervalos = [];
    for (let i = 1; i < this.amostras.length; i++) {
      const d = this.amostras[i].t - this.amostras[i - 1].t;
      if (d > 0) intervalos.push(d);
    }
    if (!intervalos.length) return 30;
    intervalos.sort((a, b) => a - b);
    const mediana = intervalos[Math.floor(intervalos.length / 2)];
    return mediana > 0 ? 1 / mediana : 30;
  }

  /**
   * Consome um quadro já desenhado num canvas.
   *
   * `regioes` e `faixasDeFundo` são opcionais e, quando omitidos, caem nas
   * constantes do contorno fixo. É assim que as duas formas de medir convivem
   * no mesmo medidor: com o rastreador de rosto ligado, quem chama passa as
   * regiões ancoradas nos olhos e elas acompanham a pessoa; sem ele, valem as
   * posições fixas e a pessoa é que se encaixa no contorno.
   *
   * O padrão continua sendo o fixo de propósito. Assim o medidor não depende
   * de rede nem de modelo baixado para funcionar, e o modo automático é um
   * acréscimo em cima de algo que já funciona sozinho.
   *
   * @returns {object} estado para a interface
   */
  processarQuadro(
    contexto,
    largura,
    altura,
    instanteS,
    regioes = REGIOES,
    caixaRosto = null,
  ) {
    if (this.inicio === null) this.inicio = instanteS;

    if (this.modo === 'dedo') return this._processarDedo(contexto, largura, altura, instanteS);

    let somaR = 0;
    let somaG = 0;
    let somaB = 0;
    let pesoTotal = 0;
    let proporcaoPele = 0;

    const recortes = [];
    for (const regiao of regioes) {
      const rx = Math.round(regiao.x * largura);
      const ry = Math.round(regiao.y * altura);
      const rl = Math.max(1, Math.round(regiao.largura * largura));
      const ra = Math.max(1, Math.round(regiao.altura * altura));
      if (rx + rl > largura || ry + ra > altura) continue;

      recortes.push(contexto.getImageData(rx, ry, rl, ra).data);
    }

    for (const medida of medirPele(recortes)) {
      if (!medida) continue;
      somaR += medida.vermelho * medida.pixels;
      somaG += medida.verde * medida.pixels;
      somaB += medida.azul * medida.pixels;
      pesoTotal += medida.pixels;
      proporcaoPele = Math.max(proporcaoPele, medida.proporcao);
    }

    if (!pesoTotal) {
      this.quadrosSemPele++;
      // Uma ausência breve não invalida o que já foi acumulado: a pessoa pode
      // ter piscado ou virado de leve. Só descartamos depois de insistir.
      if (this.quadrosSemPele > 45) {
        this._descartarSinal();
      }
      // A mensagem depende de quem escolheu a região: no modo automático pedir
      // para "encaixar no contorno" confunde, porque não há contorno na tela.
      const automatico = regioes !== REGIOES;
      return {
        temPele: false,
        mensagem: automatico
          ? 'Rosto não localizado. Olhe para a câmera.'
          : 'Encaixe o rosto no contorno.',
        progresso: this.progresso,
      };
    }

    this.quadrosSemPele = 0;
    const fundo = this.usarFundo
      // No contorno fixo o rosto é maior no quadro, e a margem cheia não deixaria
      // fundo nenhum. Sem excluir o contorno, a referência levaria pele junto.
      ? medirFundo(contexto, largura, altura, 4, caixaRosto ?? CAIXA_ROSTO, caixaRosto ? 0.75 : 0.2)
      : null;
    if (!fundo) this.quadrosSemFundo += 1;
    this.amostras.push({
      t: instanteS,
      r: somaR / pesoTotal,
      g: somaG / pesoTotal,
      b: somaB / pesoTotal,
      fundo,
    });

    // Mantém só o necessário para a janela, com folga.
    const limite = this.janelaS * 1.3;
    while (this.amostras.length > 2 && instanteS - this.amostras[0].t > limite) {
      this.amostras.shift();
    }

    return {
      temPele: true,
      proporcaoPele,
      progresso: this.progresso,
      mensagem: this.progresso < 1
        ? `Coletando sinal, faltam ${Math.ceil(this.janelaS - this.duracaoAcumulada)} s.`
        : 'Medindo.',
    };
  }

  _processarDedo(contexto, largura, altura, instanteS) {
    const medida = medirDedo(contexto, largura, altura);

    if (!medida || !medida.cobreALente) {
      this.quadrosSemPele++;
      if (this.quadrosSemPele > 45) {
        this._descartarSinal();
      }
      return {
        temPele: false,
        progresso: this.progresso,
        mensagem: 'Cubra a lente com a ponta do dedo, sem apertar.',
      };
    }

    this.quadrosSemPele = 0;
    this.amostras.push({
      t: instanteS,
      r: medida.vermelho,
      g: medida.verde,
      b: medida.azul,
      fundo: null,
    });

    const limite = this.janelaS * 1.3;
    while (this.amostras.length > 2 && instanteS - this.amostras[0].t > limite) {
      this.amostras.shift();
    }

    return {
      temPele: true,
      progresso: this.progresso,
      mensagem: this.progresso < 1
        ? `Segure assim, faltam ${Math.ceil(this.janelaS - this.duracaoAcumulada)} s.`
        : 'Medindo.',
    };
  }

  /** Roda a análise sobre o que já foi acumulado. Devolve null se não der. */
  analisar() {
    if (this.progresso < 1 || this.amostras.length < 64) return null;

    const fps = this.fpsEfetivo;
    const instantes = this.amostras.map((a) => a.t);
    const canal = (ler) => reamostrarUniforme(instantes, this.amostras.map(ler), fps);
    const serie = {
      vermelho: canal((a) => a.r),
      verde: canal((a) => a.g),
      azul: canal((a) => a.b),
    };

    if (desvioPadrao(serie.verde) < 1e-6) return null;

    // No modo dedo o algoritmo é sempre o do canal verde. Os métodos
    // cromáticos existem para separar pulso de variação de iluminação, e aqui
    // não há iluminação ambiente para separar: a lanterna é fixa e o dedo tapa
    // a lente. Combinar canais só acrescentaria o ruído do vermelho, que está
    // saturado, e do azul, que quase não recebe luz através do tecido.
    if (this.modo === 'dedo') {
      // A lanterna é fixa, então o dedo dispensa o rigor maior de quem não tem
      // referência de luz.
      const pulso = passaFaixaDedo(serie.verde, fps);
      const dedo = this._avaliar(pulso, fps, this.consensoComFundo);
      return dedo.resultado ? this._registrar(dedo, fps) : null;
    }

    // A rectificação vem antes do algoritmo de propósito: o balanço de branco
    // automático age sobre cada canal separadamente, então é aí que a correção
    // pertence. Depois da combinação cromática já não há como desfazer.
    // A rectificação exige fundo em **todas** as amostras da janela, porque
    // interpolar buraco na referência introduziria o artefato lento que ela
    // existe para remover. O custo de um buraco é alto, e por isso o resultado
    // passou a dizer se ela foi aplicada: antes, uma janela sem correção era
    // indistinguível de uma com, e a diferença entre as duas foi medida em
    // 1 acerto em 16 contra 16 em 16 sob balanço de branco oscilante.
    const temFundo = this.usarFundo && this.amostras.every((a) => a.fundo);

    /*
      A correção é **medida**, não assumida.

      Ela foi criada para cancelar o controle automático da câmera, e nisso
      funciona: em 400 casos simulados com balanço de branco oscilando, os
      acertos foram de 178 para 400. Mas ela depende de a referência ser de fato
      iluminação, e isso não se garante por construção.

      Num enquadramento com roupão claro ocupando metade do quadro, aplicá-la
      **piorou**: dispersão de 0,10 para 10,12 bpm e relação sinal-ruído de -0,9
      para -5,8 dB. A causa era a referência conter ombro e roupa, que se movem
      com a pessoa.

      Em vez de escolher um dos dois lados e esperar que a cena colabore, as
      duas versões são calculadas e cada uma busca o próprio consenso. Escolher a
      de melhor relação sinal-ruído a cada janela, como era antes, é dar ao acaso
      duas chances por segundo: 15% das sessões sem pulso mostravam número.
    */
    const semFundo = this._avaliar(
      extrairPulso(serie, fps, this.algoritmo, BANDA.minHz, BANDA.maxHz),
      fps,
      this.consensoSemFundo,
    );
    const comFundo = temFundo
      ? this._avaliar(
        extrairPulso(rectificarPeloFundo(serie, {
          vermelho: canal((a) => a.fundo.vermelho),
          verde: canal((a) => a.fundo.verde),
          azul: canal((a) => a.fundo.azul),
        }), fps, this.algoritmo, BANDA.minHz, BANDA.maxHz),
        fps,
        this.consensoComFundo,
      )
      : null;

    const snr = (avaliacao) => avaliacao?.resultado?.snrDb ?? -Infinity;
    let escolhida = snr(comFundo) > snr(semFundo) ? comFundo : semFundo;
    if (semFundo.consenso?.estavel) escolhida = semFundo;
    if (comFundo?.consenso?.estavel) escolhida = comFundo;
    if (!escolhida.resultado) return null;

    return this._registrar(escolhida, fps, {
      fundoAplicado: escolhida === comFundo,
      quadrosSemFundo: this.quadrosSemFundo,
      // Quanto a correção melhorou, em dB. Negativo diz que a referência de
      // iluminação está contaminada pela própria pessoa.
      ganhoDoFundo: comFundo ? snr(comFundo) - snr(semFundo) : NaN,
    });
  }

  _avaliar(pulso, fps, consenso) {
    const { frequencias, potencias } = espectroPotencia(pulso, fps);
    return {
      pulso,
      resultado: estimarFrequencia(pulso, fps, BANDA.minHz, BANDA.maxHz),
      consenso: consenso.adicionar(frequencias, potencias),
    };
  }

  _registrar({ pulso, resultado, consenso }, fps, extras = {}) {
    // O histórico guarda a estimativa **por janela**, crua: a dispersão entre
    // janelas é indicador de qualidade, e o consenso já é estável por construção.
    this.historico.push(resultado.bpm);
    if (this.historico.length > 60) this.historico.shift();
    if (consenso?.estavel) this.publicados.push(consenso.bpm);

    this.ultimaAnalise = {
      ...resultado,
      bpmExibido: consenso?.estavel ? consenso.bpm : null,
      confianca: consenso?.confianca ?? 'aguardando',
      pulso,
      fps,
      duracaoS: this.amostras[this.amostras.length - 1].t - this.inicio,
      janelas: this.historico.length,
      dispersao: desvioPadrao(this.historico),
      ...extras,
    };
    return this.ultimaAnalise;
  }

  /**
   * Valor final da sessão: a mediana do que o consenso publicou. Devolve `null`
   * quando nenhum ritmo se firmou, porque aí não existe valor a informar.
   */
  resultadoFinal() {
    if (!this.publicados.length) return null;
    const ordenado = [...this.publicados].sort((a, b) => a - b);
    const meio = Math.floor(ordenado.length / 2);
    return {
      bpm: ordenado.length % 2 ? ordenado[meio] : (ordenado[meio - 1] + ordenado[meio]) / 2,
      dispersao: desvioPadrao(this.historico),
      janelas: this.historico.length,
      snrDb: this.ultimaAnalise?.snrDb ?? -Infinity,
    };
  }
}

/**
 * Analisa um vídeo já gravado, do começo ao fim, o mais rápido que o navegador
 * conseguir decodificar.
 */
export async function analisarVideo(video, { algoritmo = 'pos', aoProgredir } = {}) {
  const largura = 320;
  const altura = Math.max(1, Math.round((video.videoHeight / video.videoWidth) * largura)) || 240;
  const canvas = document.createElement('canvas');
  canvas.width = largura;
  canvas.height = altura;
  const contexto = canvas.getContext('2d', { willReadFrequently: true });

  const duracao = video.duration;
  if (!Number.isFinite(duracao) || duracao <= 0) {
    throw new Error('Não foi possível ler a duração do vídeo.');
  }

  const fpsAlvo = 20;
  const passo = 1 / fpsAlvo;
  const medidor = new Medidor({ algoritmo });
  let analise = null;
  let confianca = null;
  let analisadoEm = -Infinity;

  const irPara = (tempo) => new Promise((resolve, reject) => {
    const aoBuscar = () => {
      video.removeEventListener('seeked', aoBuscar);
      resolve();
    };
    video.addEventListener('seeked', aoBuscar, { once: true });
    video.addEventListener('error', reject, { once: true });
    video.currentTime = Math.min(tempo, duracao - 1e-3);
  });

  for (let t = 0; t < duracao; t += passo) {
    await irPara(t);
    contexto.drawImage(video, 0, 0, largura, altura);

    const estado = medidor.processarQuadro(contexto, largura, altura, t);
    if (estado.temPele && estado.progresso >= 1 && t - analisadoEm >= 1) {
      analisadoEm = t;
      analise = medidor.analisar() ?? analise;
      if (analise?.bpmExibido) confianca = analise.confianca;
    }
    if (aoProgredir) aoProgredir(t / duracao);
  }

  if (!analise) {
    throw new Error(
      'Não foi possível medir este vídeo. Ele precisa ter pelo menos 20 segundos, '
      + 'com o rosto parado onde o contorno indica, ocupando boa parte da imagem.',
    );
  }

  const final = medidor.resultadoFinal();
  if (!final) {
    throw new Error(
      'O vídeo foi lido, mas nenhum ritmo se repetiu com clareza, então não há '
      + 'número confiável a mostrar. Grave com mais luz no rosto e sem se mexer.',
    );
  }
  return { ...final, confianca, fps: analise.fps, espectro: analise.espectro, pulso: analise.pulso, duracaoS: duracao };
}
