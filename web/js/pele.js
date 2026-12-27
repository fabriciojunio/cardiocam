/**
 * Quais pixels são pele: por semelhança com o próprio rosto, para medir, e por
 * faixa de cor, só para limpar a referência de fundo.
 */

// Faixa de crominância da pele, partindo da clássica (Chai e Ngan, 1999) e
// alargada por medição em 05/10/2026. Os valores são os mesmos da versão em
// Python, em visao/pele.py, e precisam continuar sendo: as duas implementações
// medem a mesma coisa, e divergir aqui tornaria os números incomparáveis.
//
// O piso de Cr era 133, o valor do artigo. Medido num rosto real de tom médio
// sob luz fraca de ambiente interno, a mediana de Cr ficou em 130, três
// unidades abaixo do corte, e só 9,8% dos pixels do rosto passavam.
//
// Não é defeito de um caso: a faixa clássica veio de imagens bem iluminadas e
// de amostra pouco diversa, e é o tipo de limiar que funciona melhor para pele
// clara e bem iluminada. Baixar para 128 levou o acerto de 9,8% para 45,2%,
// mantendo 94,8% de rejeição do fundo e sem perder nenhum dos oito tons de
// referência nem aceitar nenhuma das seis cores que a suíte recusa.
const CR_MINIMO = 128;
const CR_MAXIMO = 173;
const CB_MINIMO = 77;
const CB_MAXIMO = 127;

// Piso de luminância. Abaixo disso a cor é ruído e o pixel não diz o que é.
const Y_MINIMO = 10;
const Y_MAXIMO = 250;

const PIXELS_MINIMOS = 30;

/**
 * Decide se um pixel tem cor de pele. Serve só para tirar pescoço e mãos da
 * referência de fundo. Quem escolhe a pele que é medida é `medirPele`, que não
 * depende de faixa de cor nenhuma.
 */
export function classificarPele(r, g, b) {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  if (y < Y_MINIMO || y > Y_MAXIMO) return false;
  const cr = (r - y) * 0.713 + 128;
  const cb = (b - y) * 0.564 + 128;
  return cr >= CR_MINIMO && cr <= CR_MAXIMO && cb >= CB_MINIMO && cb <= CB_MAXIMO;
}

/** Canal a partir do qual o sensor já não registra variação. */
const SATURACAO = 254;

/**
 * Cor que nenhuma pele tem sob luz de ambiente: parede azul, planta, pano verde.
 * A folga é grande de propósito, porque luz fria puxa pele clara para o azul.
 */
function corImpossivelParaPele(r, g, b) {
  return r < 0.85 * g || r < 0.75 * b;
}

function mediana(valores) {
  return Float64Array.from(valores).sort()[valores.length >> 1];
}

/** Quanto um pixel pode ser mais escuro ou mais claro que a cor de referência. */
const BRILHO_MINIMO = 0.5;
const BRILHO_MAXIMO = 1.6;

/** Separa brilho e cor de cada pixel, com o valor mais comum de cada um. */
function separarCor(dados) {
  const total = dados.length / 4;
  const soma = new Float64Array(total);
  const vermelho = new Float64Array(total);
  const verde = new Float64Array(total);
  for (let p = 0, i = 0; p < total; p++, i += 4) {
    soma[p] = Math.max(1, dados[i] + dados[i + 1] + dados[i + 2]);
    vermelho[p] = dados[i] / soma[p];
    verde[p] = dados[i + 1] / soma[p];
  }
  const tipica = { brilho: mediana(soma), r: mediana(vermelho), g: mediana(verde) };
  return { dados, soma, vermelho, verde, tipica };
}

/**
 * Média dos canais sobre a pele de cada região, todas dentro do mesmo rosto.
 *
 * A pele é escolhida por semelhança com a cor predominante da própria pessoa, e
 * não por uma faixa fixa de cor. A faixa fixa errava por tom e por luz: com
 * metade da luz aceitava 0% dos dois tons mais escuros da escala Monk, e sob luz
 * fria, 0% dos três mais claros. O que sai aqui é cabelo, sombra dura e reflexo.
 *
 * Quando a franja cobre metade da testa, a cor mais comum ali é a do cabelo, e é
 * o resto do rosto que diz qual das duas é pele.
 *
 * A média espacial é o que viabiliza a medição: o pulso varia de 0,1% a 1% da
 * intensidade, abaixo do ruído de um pixel, e promediar N pixels divide esse
 * ruído por raiz de N. Por isso entram todos os pixels da região: em pele escura,
 * que devolve menos luz, é o que mantém o sinal acima do ruído.
 *
 * @param {Uint8ClampedArray[]} recortes RGBA de cada região
 * @returns {Array<object|null>} uma medida por região, nula onde não há pele
 */
export function medirPele(recortes) {
  const regioes = recortes
    .filter((dados) => dados.length >= 4 * PIXELS_MINIMOS)
    .map(separarCor);
  if (!regioes.length) return [];
  const comum = (campo) => mediana(regioes.map((regiao) => regiao.tipica[campo]));
  const rosto = { brilho: comum('brilho'), r: comum('r'), g: comum('g') };
  return regioes.map((regiao) => mediaDaRegiao(regiao, rosto));
}

function mediaDaRegiao({ dados, soma, vermelho, verde, tipica }, rosto) {
  const soMudaALuz = tipica.brilho > BRILHO_MINIMO * rosto.brilho
    && tipica.brilho < BRILHO_MAXIMO * rosto.brilho;
  const { brilho, r, g } = soMudaALuz ? tipica : rosto;
  if (corImpossivelParaPele(r, g, 1 - r - g)) return null;

  const total = soma.length;
  const desvio = vermelho.map((v, p) => Math.max(Math.abs(v - r), Math.abs(verde[p] - g)));
  // Em pele escura ou com pouca luz o ruído do sensor espalha mais a cor, e a
  // tolerância acompanha esse espalhamento.
  const tolerancia = Math.max(0.05, 4 * mediana(desvio));

  const promediar = (aceitarSaturado) => {
    let [somaR, somaG, somaB, pixels] = [0, 0, 0, 0];
    for (let p = 0, i = 0; p < total; p++, i += 4) {
      if (soma[p] < BRILHO_MINIMO * brilho || soma[p] > BRILHO_MAXIMO * brilho) continue;
      if (desvio[p] > tolerancia) continue;
      if (!aceitarSaturado && Math.max(dados[i], dados[i + 1], dados[i + 2]) >= SATURACAO) continue;
      somaR += dados[i];
      somaG += dados[i + 1];
      somaB += dados[i + 2];
      pixels++;
    }
    if (pixels < PIXELS_MINIMOS) return null;
    return {
      vermelho: somaR / pixels,
      verde: somaG / pixels,
      azul: somaB / pixels,
      pixels,
      proporcao: pixels / total,
    };
  };
  // Pele clara sob luz forte pode estourar um canal no rosto inteiro. O verde e
  // o azul ainda carregam o pulso, então é melhor medir com eles do que desistir.
  const semEstouro = promediar(false);
  return semEstouro?.proporcao >= 0.2 ? semEstouro : promediar(true);
}
