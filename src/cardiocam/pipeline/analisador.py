"""Orquestração: do quadro de vídeo até o número na tela.

A sequência completa é:

    quadro -> detecção do rosto -> estabilização da caixa -> regiões de
    interesse -> máscara de pele -> média RGB -> janela deslizante ->
    reamostragem uniforme -> algoritmo rPPG -> detrend -> passa-faixa ->
    espectro -> pico refinado -> BPM

As três primeiras etapas são processamento de imagem, as demais são
processamento de sinais, e a média RGB é a fronteira entre os dois mundos.
"""

from __future__ import annotations

from dataclasses import dataclass, field, replace
from collections import deque

import numpy as np

from cardiocam.dominio.config import ConfiguracaoAnalise
from cardiocam.dominio.erros import SinalSemQualidade
from cardiocam.dominio.estimativa import (
    Confianca,
    Espectro,
    EstimativaBPM,
    VariabilidadeCardiaca,
)
from cardiocam.dominio.resultado import Falha, Ok, Resultado
from cardiocam.dominio.sinal import SerieRGB, SinalPulso
from cardiocam.rppg import AlgoritmoRPPG, criar_algoritmo
from cardiocam.sinais import analisar as analisar_espectro
from cardiocam.sinais import variabilidade
from cardiocam.sinais.consenso import Consenso, ConsensoEspectral
from cardiocam.sinais.rectificacao import remover_referencia
from cardiocam.sinais.janela import JanelaDeslizante
from cardiocam.visao.detector_face import DetectorFace, DetectorHaar
from cardiocam.visao.extrator import AmostraQuadro, ExtratorRGB
from cardiocam.visao.geometria import Retangulo
from cardiocam.visao.rastreador import RastreadorRosto
from cardiocam.visao.continuidade import VigilanteDeQuadros


def _rectificar_pelo_fundo(serie: SerieRGB) -> SerieRGB:
    """Retira de cada canal do rosto a parte explicável pelo mesmo canal do fundo.

    A média de cada canal é reposta depois da subtração, porque os algoritmos
    cromáticos normalizam pela média temporal e precisam do nível original.
    """
    canais = serie.como_matriz()
    limpos = np.empty_like(canais)
    for indice in range(3):
        media_original = float(np.mean(canais[indice]))
        limpos[indice] = (
            remover_referencia(canais[indice], serie.fundo[indice]) + media_original
        )
    return SerieRGB(
        limpos[0], limpos[1], limpos[2], serie.fps, serie.instantes, serie.fundo
    )


@dataclass(frozen=True, slots=True)
class AnaliseCompleta:
    """Tudo que uma janela produz."""

    estimativa: EstimativaBPM
    pulso: SinalPulso
    espectro: Espectro
    hrv: VariabilidadeCardiaca
    bpm_por_picos: float
    serie: SerieRGB | None = None
    instantes_originais: np.ndarray | None = None

    @property
    def concordancia_bpm(self) -> float:
        """Diferença absoluta entre a estimativa espectral e a por contagem de
        picos. Valores pequenos reforçam a confiança no resultado."""
        if not np.isfinite(self.bpm_por_picos):
            return float("nan")
        return abs(self.estimativa.bpm - self.bpm_por_picos)


def estimar_de_serie(
    serie: SerieRGB,
    config: ConfiguracaoAnalise | None = None,
    algoritmo: AlgoritmoRPPG | None = None,
) -> Resultado[AnaliseCompleta]:
    """Analisa uma janela de série RGB e devolve a estimativa completa.

    É a função pura do sistema: mesma entrada, mesma saída, sem estado nem I/O.
    Tanto o modo ao vivo quanto o processamento de arquivo passam por aqui.
    """
    config = config or ConfiguracaoAnalise()
    algoritmo = algoritmo or criar_algoritmo(config.algoritmo)
    serie_original = serie

    # Rectificação por referência de fundo, aplicada canal a canal antes do
    # algoritmo. A ordem importa: o balanço de branco automático age sobre cada
    # canal separadamente, então é aí que a correção pertence. Depois do
    # algoritmo já não há como desfazer, porque a combinação cromática mistura
    # os canais.
    if config.usar_fundo and serie.fundo is not None:
        serie = _rectificar_pelo_fundo(serie)

    extracao = algoritmo.extrair(serie, config)
    if extracao.falhou:
        return Falha(extracao.erro)
    pulso = extracao.desempacotar()

    # Guarda contra entrada degenerada. Se a região medida não varia nada (uma
    # parede lisa no lugar do rosto, ou uma imagem estourada em que todos os
    # pixels saturaram em 255), o que sobra depois da filtragem é apenas erro de
    # arredondamento. O espectro disso tem um pico como qualquer outro, e sem
    # esta verificação o sistema anunciaria um valor com confiança máxima. Um
    # medidor que não sabe dizer "não sei" é pior que inútil.
    escala_entrada = float(np.mean(np.abs(serie.como_matriz())))
    limiar = 1e-9 * max(escala_entrada, 1.0)
    if float(np.std(pulso.amostras)) < limiar:
        return Falha(SinalSemQualidade(float("-inf"), config.snr_minimo_db))

    espectral = analisar_espectro(pulso, config.banda)
    if espectral.falhou:
        return Falha(espectral.erro)
    analise = espectral.desempacotar()

    estimativa = EstimativaBPM.criar(
        frequencia_hz=analise.frequencia_hz,
        snr_db=analise.snr_db,
        algoritmo=algoritmo.nome,
        janela_s=serie.duracao_s,
    )

    if not config.exigir_consenso and estimativa.snr_db < config.snr_minimo_db:
        return Falha(SinalSemQualidade(estimativa.snr_db, config.snr_minimo_db))

    indices = variabilidade(
        pulso, config.banda, frequencia_esperada_hz=analise.frequencia_hz
    )
    from cardiocam.sinais.picos import bpm_por_picos as _bpm_por_picos

    return Ok(
        AnaliseCompleta(
            estimativa=estimativa,
            pulso=pulso,
            espectro=analise.espectro,
            hrv=indices,
            bpm_por_picos=_bpm_por_picos(
                pulso, config.banda, frequencia_esperada_hz=analise.frequencia_hz
            ),
            serie=serie_original,
            instantes_originais=serie_original.instantes,
        )
    )


@dataclass
class EstadoQuadro:
    """O que aconteceu ao processar um quadro. Alimenta a interface."""

    caixa: Retangulo | None = None
    amostra: AmostraQuadro | None = None
    analise: AnaliseCompleta | None = None
    bpm_exibido: float | None = None
    mensagem: str = ""
    progresso: float = 0.0
    """Fração da janela já preenchida, de 0 a 1."""
    instante: float | None = None
    instante_analise: float | None = None
    nova_analise: bool = False
    contexto_reiniciado: bool = False
    codigo_falha: str | None = None
    inicio_janela: float | None = None
    janela_emitida: bool = False
    qualidade: float | None = None
    recusada: bool = False
    exige_consenso: bool = False
    consenso: Consenso | None = None
    caracteristicas_ausentes: tuple[str, ...] = ()

    @property
    def idade_analise_s(self) -> float | None:
        if self.instante is None or self.instante_analise is None:
            return None
        return max(0.0, self.instante - self.instante_analise)

    @property
    def tem_rosto(self) -> bool:
        return self.caixa is not None


class MonitorCardiaco:
    """Mantém o estado da medição ao longo do tempo.

    Existe para separar a lógica de acompanhamento (janela, suavização, perda de
    rosto) da interface gráfica e da linha de comando, que apenas consomem
    `EstadoQuadro`.
    """

    def __init__(
        self,
        fps: float,
        config: ConfiguracaoAnalise | None = None,
        detector: DetectorFace | None = None,
        extrator: ExtratorRGB | None = None,
        rastreador: RastreadorRosto | None = None,
        algoritmo: AlgoritmoRPPG | None = None,
        detectar_congelamento: bool = True,
        limite_historico: int | None = 3600,
    ) -> None:
        self.config = config or ConfiguracaoAnalise()
        self.algoritmo = algoritmo or criar_algoritmo(self.config.algoritmo)
        self.extrator = extrator or ExtratorRGB()
        # Detectar a cada dois quadros divide por dois o custo dominante do
        # laço sem prejuízo perceptível: em 33 ms um rosto humano praticamente
        # não sai do lugar, e o rastreador reaproveita a caixa no quadro
        # intermediário.
        self.rastreador = rastreador or RastreadorRosto(
            detector or DetectorHaar(), intervalo_deteccao=2
        )
        self.janela = JanelaDeslizante(fps, self.config)
        self._consenso = ConsensoEspectral() if self.config.exigir_consenso else None
        self._ultimo_consenso: Consenso | None = None

        self._bpm_suavizado: float | None = None
        self._ultima_analise: AnaliseCompleta | None = None
        if limite_historico is not None and limite_historico < 1:
            raise ValueError("O limite do histórico precisa ser positivo.")
        self._historico: deque[EstimativaBPM] = deque(maxlen=limite_historico)
        self._total_estimativas = 0
        self._quadros_processados = 0
        self._instante_analise: float | None = None
        self._ultimo_instante: float | None = None
        self._vigilante = VigilanteDeQuadros() if detectar_congelamento else None

    @property
    def bpm_atual(self) -> float | None:
        return self._bpm_suavizado

    @property
    def ultima_analise(self) -> AnaliseCompleta | None:
        return self._ultima_analise

    @property
    def historico(self) -> list[EstimativaBPM]:
        return list(self._historico)

    @property
    def quadros_processados(self) -> int:
        return self._quadros_processados

    @property
    def total_estimativas(self) -> int:
        return self._total_estimativas

    def _suavizar(self, bpm: float) -> float:
        """Média exponencial do BPM exibido.

        Sem isso o número pisca alguns batimentos para cima e para baixo a cada
        atualização, o que passa a impressão de instabilidade mesmo quando a
        medição está correta.
        """
        peso = float(np.clip(self.config.suavizacao_bpm, 0.0, 1.0))
        if self._bpm_suavizado is None or peso >= 1.0:
            self._bpm_suavizado = bpm
        else:
            self._bpm_suavizado = (1.0 - peso) * self._bpm_suavizado + peso * bpm
        return self._bpm_suavizado

    def reiniciar(self) -> None:
        """Zera a medição. Usado quando o rosto se perde por tempo demais."""
        self._limpar_janela()
        self.rastreador.reiniciar()
        self._ultimo_instante = None
        if self._vigilante is not None:
            self._vigilante.reiniciar()

    def _limpar_janela(self) -> None:
        """Descarta o sinal acumulado, e com ele o consenso que dependia dele."""
        self.janela.limpar()
        self.extrator.reiniciar()
        if self._consenso is not None:
            self._consenso.reiniciar()
        self._invalidar_leitura()

    def _aplicar_consenso(self, estado: EstadoQuadro, analise: AnaliseCompleta) -> None:
        consenso = self._consenso.adicionar(analise.espectro)
        self._ultimo_consenso = estado.consenso = consenso
        if consenso is not None and consenso.estavel:
            self._bpm_suavizado = estado.bpm_exibido = consenso.bpm
            estado.mensagem = "Ritmo estável."
            return
        self._bpm_suavizado = estado.bpm_exibido = None
        estado.mensagem = "Procurando um ritmo que se repita. Fique parado e com luz no rosto."

    def _invalidar_leitura(self) -> None:
        self._bpm_suavizado = None
        self._ultima_analise = None
        self._instante_analise = None
        self._ultimo_consenso = None

    def processar(self, quadro: np.ndarray, instante: float) -> EstadoQuadro:
        """Consome um quadro e devolve o estado atualizado."""
        self._quadros_processados += 1
        estado = EstadoQuadro(instante=instante, exige_consenso=self._consenso is not None)
        if not np.isfinite(instante):
            self.reiniciar()
            estado.contexto_reiniciado = True
            estado.codigo_falha = "tempo_invalido"
            estado.mensagem = "O quadro não possui um instante válido."
            return estado
        limite_pausa = max(1.0, 2.0 * self.config.passo_s)
        if self._ultimo_instante is not None:
            intervalo = instante - self._ultimo_instante
            if intervalo == 0:
                # Um quadro duplicado é descartado, sem perder os segundos de
                # sinal válido já coletados. Não inventamos um instante novo.
                self._invalidar_leitura()
                estado.codigo_falha = "tempo_nao_monotonico"
                estado.mensagem = "O instante do quadro foi repetido. Quadro descartado."
                return estado
            if intervalo < 0:
                self.reiniciar()
                estado.contexto_reiniciado = True
                estado.codigo_falha = "tempo_nao_monotonico"
                estado.mensagem = "O instante do quadro foi repetido ou retrocedeu."
                return estado
            if intervalo > limite_pausa:
                self.reiniciar()
                estado.contexto_reiniciado = True
        self._ultimo_instante = instante
        if quadro is None or quadro.size == 0 or quadro.ndim != 3 or quadro.shape[2] != 3:
            self.reiniciar()
            estado.contexto_reiniciado = True
            estado.codigo_falha = "quadro_invalido"
            estado.mensagem = "O quadro precisa ser uma imagem BGR válida."
            return estado
        if self._vigilante is not None and self._vigilante.congelado(quadro, instante):
            self._limpar_janela()
            estado.contexto_reiniciado = True
            estado.codigo_falha = "video_congelado"
            estado.mensagem = "O vídeo está congelado. Aguardando novos quadros."
            return estado
        if (self._instante_analise is not None
                and instante - self._instante_analise > limite_pausa):
            self._invalidar_leitura()
        estado.bpm_exibido = self._bpm_suavizado
        estado.instante_analise = self._instante_analise

        deteccao = self.rastreador.atualizar(quadro)
        if deteccao.falhou:
            if self.rastreador.perdeu_o_rosto:
                self._limpar_janela()
                estado.contexto_reiniciado = True
            estado.bpm_exibido = None
            estado.instante_analise = None
            estado.codigo_falha = "rosto_nao_encontrado"
            estado.mensagem = "Rosto não encontrado. Olhe para a câmera."
            return estado

        estado.caixa = deteccao.desempacotar()
        if getattr(self.rastreador, "contexto_alterado", False):
            self._limpar_janela()
            estado.bpm_exibido = None
            estado.instante_analise = None
            estado.contexto_reiniciado = True

        extracao = self.extrator.extrair(quadro, estado.caixa)
        if extracao.falhou:
            self._invalidar_leitura()
            estado.bpm_exibido = None
            estado.instante_analise = None
            estado.codigo_falha = extracao.erro.codigo
            estado.mensagem = str(extracao.erro)
            return estado

        amostra = extracao.desempacotar()
        estado.amostra = amostra
        self.janela.adicionar(
            amostra.vermelho, amostra.verde, amostra.azul, instante, amostra.fundo
        )
        estado.progresso = self.janela.progresso
        estado.inicio_janela = self.janela.inicio

        if not self.janela.deve_emitir():
            if not self.janela.cheia:
                segundos = max(0.0, self.config.janela_s - self.janela.duracao_s)
                estado.mensagem = f"Coletando sinal, faltam {segundos:.0f} s."
            else:
                estado.mensagem = "Medindo."
            estado.analise = self._ultima_analise
            estado.consenso = self._ultimo_consenso
            return estado

        self.janela.marcar_emissao()
        estado.janela_emitida = True
        resultado = estimar_de_serie(self.janela.serie(), self.config, self.algoritmo)

        if resultado.falhou:
            self._invalidar_leitura()
            estado.bpm_exibido = None
            estado.instante_analise = None
            estado.codigo_falha = resultado.erro.codigo
            estado.mensagem = str(resultado.erro)
            return estado

        analise = replace(
            resultado.desempacotar(),
            instantes_originais=self.janela.serie(uniformizar=False).instantes,
        )
        self._ultima_analise = analise
        self._instante_analise = instante
        self._historico.append(analise.estimativa)
        self._total_estimativas += 1
        estado.analise = analise
        estado.instante_analise = instante
        estado.nova_analise = True
        if self._consenso is not None:
            self._aplicar_consenso(estado, analise)
            return estado
        estado.bpm_exibido = self._suavizar(analise.estimativa.bpm)
        estado.mensagem = f"Confiança {analise.estimativa.confianca.value}."
        return estado


@dataclass
class RelatorioSessao:
    """Resumo de uma sessão inteira de medição."""

    estimativas: list[EstimativaBPM] = field(default_factory=list)
    quadros_processados: int = 0
    quadros_com_rosto: int = 0
    ultima_analise: AnaliseCompleta | None = None
    registros: list = field(default_factory=list)
    historico_limitado: bool = False

    @property
    def total_estimativas(self) -> int:
        return len(self.estimativas)

    @property
    def taxa_deteccao(self) -> float:
        if self.quadros_processados == 0:
            return 0.0
        return self.quadros_com_rosto / self.quadros_processados

    @property
    def bpm_mediano(self) -> float:
        """Mediana das janelas aproveitáveis.

        Preferimos a mediana à média porque uma única janela contaminada por
        movimento pode ir parar longe, e a mediana ignora esse tipo de excursão.
        """
        validos = [e.bpm for e in self.estimativas if e.aproveitavel]
        if not validos:
            return float("nan")
        return float(np.median(validos))

    @property
    def desvio_bpm(self) -> float:
        validos = [e.bpm for e in self.estimativas if e.aproveitavel]
        if len(validos) < 2:
            return float("nan")
        return float(np.std(validos))

    @property
    def snr_mediano_db(self) -> float:
        valores = [e.snr_db for e in self.estimativas if np.isfinite(e.snr_db)]
        if not valores:
            return float("nan")
        return float(np.median(valores))

    @property
    def confianca_predominante(self) -> Confianca:
        if not self.estimativas:
            return Confianca.DESCARTADA
        contagem: dict[Confianca, int] = {}
        for estimativa in self.estimativas:
            contagem[estimativa.confianca] = contagem.get(estimativa.confianca, 0) + 1
        return max(contagem.items(), key=lambda par: par[1])[0]


def analisar_fonte(
    fonte,
    config: ConfiguracaoAnalise | None = None,
    detector: DetectorFace | None = None,
    extrator: ExtratorRGB | None = None,
    rastreador: RastreadorRosto | None = None,
    algoritmo: AlgoritmoRPPG | None = None,
    limite_quadros: int | None = None,
) -> RelatorioSessao:
    """Processa uma fonte de vídeo do início ao fim.

    Caminho usado para analisar arquivos gravados e para os testes de ponta a
    ponta, onde a frequência verdadeira é conhecida.
    """
    config = config or ConfiguracaoAnalise()
    monitor = MonitorCardiaco(
        fps=getattr(fonte, "fps", 30.0) or 30.0,
        config=config,
        detector=detector,
        extrator=extrator,
        rastreador=rastreador,
        algoritmo=algoritmo,
        limite_historico=None,
    )

    relatorio = RelatorioSessao()
    from cardiocam.pipeline.registros import RegistroMedicao
    from cardiocam.desktop.qualidade_ao_vivo import JuizDeQualidade, aplicar_qualidade
    juiz = JuizDeQualidade(monitor.janela.capacidade, caminho_modelo=config.modelo_qualidade)
    for indice, (quadro, instante) in enumerate(fonte.quadros()):
        if limite_quadros is not None and indice >= limite_quadros:
            break
        estado = monitor.processar(quadro, instante)
        aplicar_qualidade(juiz, quadro, estado)
        if estado.janela_emitida or estado.codigo_falha is not None:
            # Evita repetir um mesmo erro a cada quadro; janelas emitidas
            # continuam entrando individualmente, mesmo quando falham.
            if (estado.janela_emitida or not relatorio.registros
                    or relatorio.registros[-1].codigo_falha != estado.codigo_falha):
                relatorio.registros.append(RegistroMedicao.do_estado(estado))
        relatorio.quadros_processados += 1
        if estado.tem_rosto:
            relatorio.quadros_com_rosto += 1

    relatorio.estimativas = monitor.historico
    relatorio.ultima_analise = monitor.ultima_analise
    return relatorio
