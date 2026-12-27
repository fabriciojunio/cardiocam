"""O laço de medição, rodando fora da linha da interface.

Separado em thread própria por um motivo que não é de organização: a cascata de
Haar custa dezenas de milissegundos por quadro, e qualquer coisa que demore isso
na linha da interface congela a janela e a sobreposição. Sobreposição que trava
é pior que sobreposição nenhuma, porque passa a impressão de que o computador
inteiro travou.

A comunicação de volta é por sinal do Qt, que é a forma segura de atravessar
thread: a interface nunca lê o estado do medidor diretamente.

A captura começa na resolução nativa da tela. A área escolhida é recortada e
reduzida com média espacial quando ultrapassa o teto de largura do pipeline.
"""

from __future__ import annotations

import time
from threading import Event
from dataclasses import dataclass

import cv2
import numpy as np
from PySide6.QtCore import QThread, Signal

from cardiocam.desktop.janelas import JanelaDaTela, reler, area_coberta
from cardiocam.desktop.sobreposicao import LeituraNaTela
from cardiocam.desktop.qualidade_ao_vivo import JuizDeQualidade, aplicar_veredito
from cardiocam.dominio.config import ConfiguracaoAnalise
from cardiocam.pipeline.analisador import MonitorCardiaco
from cardiocam.fontes.captura_tela import criar_captura

# A taxa que o laço tenta sustentar. Vinte é o mesmo alvo da versão web, e pelo
# mesmo motivo medido: a banda cardíaca vai a 3,3 Hz, então vinte são três vezes
# Nyquist, e pedir mais custa processamento sem comprar resolução que o pulso
# use.
QUADROS_POR_SEGUNDO = 20.0

# De quanto em quanto tempo a posição da janela capturada é relida. A pessoa
# move e redimensiona a janela da reunião no meio da conversa, e capturar o
# retângulo antigo passaria a medir o que estiver por baixo, sem nada avisar.
INTERVALO_DE_RELEITURA_S = 1.0

# Largura máxima do quadro entregue ao pipeline, na captura de tela.
#
# Reduzir aqui **não piora a imagem**: com `INTER_AREA` cada pixel de saída é a
# média dos de entrada, e média espacial reduz ruído de leitura. É o mesmo passo
# que a medição já fazia internamente. O que ela compra é tempo de detecção, que
# cresce com a área: medido numa janela de 1920x1032, a captura inteira rendeu
# 11,2 quadros por segundo e a mesma reduzida a 1280 rendeu 13,7, com a mesma
# proporção de quadros em que o rosto foi encontrado.
#
# O teto é 1280 e não 960 porque abaixo disso o rosto começa a sumir: a 960 a
# detecção caiu de 94% dos quadros para 86%, e rosto não encontrado é janela
# perdida.
LARGURA_MAXIMA_DA_TELA = 1280

# A cascata de Haar roda a cada N quadros, e o rastreador reaproveita a caixa
# nos intermediários. O padrão do pipeline é 2, pensado para webcam. Na captura
# de tela o quadro é bem maior e a detecção domina o custo: medido, passar de 2
# para 4 levou de 6,6 para 10,9 quadros por segundo **e melhorou** a proporção
# de quadros com rosto, de 85% para 97%, porque sobra tempo para não atrasar. A
# 6 a taxa sobe mais e o rosto começa a se perder.
#
# O custo é legítimo: num tile de reunião o rosto quase não se move entre
# quadros, que é a mesma razão pela qual o padrão já é maior que 1.
DETECCAO_A_CADA_N_QUADROS = 4

def confianca_de(snr_db: float | None) -> str:
    """Os mesmos limiares da versão web, para as duas dizerem a mesma coisa."""
    if snr_db is None:
        return "aguardando"
    if snr_db >= 6:
        return "alta"
    if snr_db >= 2:
        return "média"
    if snr_db >= 0:
        return "baixa"
    return "descartada"


@dataclass
class Origem:
    """De onde os quadros vêm. Uma das duas, nunca as duas."""

    camera: int | None = None
    janela: JanelaDaTela | None = None
    area_relativa: tuple[float, float, float, float] | None = None

    def __post_init__(self):
        if self.area_relativa is not None:
            x0, y0, x1, y1 = self.area_relativa
            if not (0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1):
                raise ValueError("A área do participante precisa estar dentro da janela.")

    def recortar(self, quadro):
        if self.area_relativa is None:
            return quadro
        altura, largura = quadro.shape[:2]
        x0, y0, x1, y1 = self.area_relativa
        a, b = int(x0 * largura), int(y0 * altura)
        c, d = int(x1 * largura), int(y1 * altura)
        return np.ascontiguousarray(quadro[b:max(b + 1, d), a:max(a + 1, c)])

    @property
    def descricao(self) -> str:
        if self.janela is not None:
            return self.janela.titulo
        return "Câmera do computador"


class LacoDeMedicao(QThread):
    """Lê quadros, alimenta o pipeline e devolve o que mostrar."""

    leitura_pronta = Signal(object)
    falhou = Signal(str)

    def __init__(self, origem: Origem, config: ConfiguracaoAnalise | None = None) -> None:
        super().__init__()
        self.origem = origem
        self.config = config or ConfiguracaoAnalise.ao_vivo()
        self._rodando = False
        self._parada = Event()

    def parar(self) -> None:
        self._parada.set()
        self.requestInterruption()
        self._rodando = False

    # ------------------------------------------------------------------ laço
    def run(self) -> None:  # noqa: N802  (nome da API do Qt)
        if self._parada.is_set():
            return
        self._rodando = True
        if self._parada.is_set():
            self._rodando = False
            return
        try:
            if self.origem.janela is not None:
                self._medir_janela()
            else:
                self._medir_camera()
        except Exception as erro:  # noqa: BLE001
            # Qualquer falha aqui precisa chegar à interface. Thread que morre
            # calada deixa o botão dizendo "ligado" com nada acontecendo.
            self.falhou.emit(str(erro))
        finally:
            self._rodando = False

    def _medir_camera(self) -> None:
        from cardiocam.fontes.webcam import abrir_webcam

        abertura = abrir_webcam(indice=self.origem.camera or 0)
        if abertura.falhou:
            self.falhou.emit(str(abertura.erro))
            return
        fonte = abertura.desempacotar()
        try:
            if not self._rodando:
                return
            monitor = MonitorCardiaco(fps=fonte.fps, config=self.config)
            juiz = JuizDeQualidade(self.config.amostras_por_janela(fonte.fps), caminho_modelo=self.config.modelo_qualidade)
            for quadro, instante in fonte.quadros():
                if not self._rodando:
                    break
                estado = monitor.processar(quadro, instante)
                juiz.registrar_quadro(quadro, estado)
                self._publicar(estado, juiz)
            if self._rodando:
                self.falhou.emit("A câmera parou de fornecer quadros. Verifique a conexão.")
        finally:
            fonte.fechar()

    @staticmethod
    def _encolher(quadro: np.ndarray) -> np.ndarray:
        """Reduz a largura ao teto, promediando. Nunca amplia."""
        largura = quadro.shape[1]
        if largura <= LARGURA_MAXIMA_DA_TELA:
            return quadro
        altura = round(quadro.shape[0] * LARGURA_MAXIMA_DA_TELA / largura)
        return cv2.resize(
            quadro,
            (LARGURA_MAXIMA_DA_TELA, max(1, altura)),
            interpolation=cv2.INTER_AREA,
        )

    def _medir_janela(self) -> None:
        import mss

        from cardiocam.visao.detector_face import DetectorHaar
        from cardiocam.visao.rastreador import RastreadorRosto

        janela = self.origem.janela
        assert janela is not None

        # A janela agora é temporal: o FPS nominal define apenas o alvo da
        # captura, sem exigir uma medição que desconsidere o custo da análise.
        taxa = QUADROS_POR_SEGUNDO

        monitor = MonitorCardiaco(
            fps=taxa,
            config=self.config,
            rastreador=RastreadorRosto(
                DetectorHaar(), intervalo_deteccao=DETECCAO_A_CADA_N_QUADROS
            ),
        )
        juiz = JuizDeQualidade(self.config.amostras_por_janela(taxa), caminho_modelo=self.config.modelo_qualidade)
        intervalo = 1.0 / taxa
        inicio = time.perf_counter()
        ultima_releitura = 0.0

        with criar_captura(mss) as captura:
            while self._rodando:
                agora = time.perf_counter()

                if agora - ultima_releitura >= INTERVALO_DE_RELEITURA_S:
                    ultima_releitura = agora
                    atual = reler(janela)
                    if atual is None:
                        self.falhou.emit(
                            f'A janela "{janela.titulo}" foi fechada ou minimizada.'
                        )
                        return
                    janela = atual
                    if area_coberta(janela, self.origem.area_relativa):
                        self.falhou.emit("A área selecionada está coberta por outra janela. Deixe o participante visível.")
                        return

                bruto = np.asarray(captura.grab(janela.regiao))
                # O mss entrega BGRA; o pipeline inteiro trabalha em BGR. A
                # conversão descarta só o canal alfa, que é constante.
                quadro = self._encolher(self.origem.recortar(cv2.cvtColor(bruto, cv2.COLOR_BGRA2BGR)))
                estado = monitor.processar(quadro, agora - inicio)
                juiz.registrar_quadro(quadro, estado)
                self._publicar(estado, juiz)

                resto = intervalo - (time.perf_counter() - agora)
                if resto > 0:
                    time.sleep(resto)

    # ------------------------------------------------------------- publicar
    def _publicar(self, estado, juiz: JuizDeQualidade) -> None:
        analise = monitor_analise(estado)
        snr = analise.estimativa.snr_db if analise is not None else None
        veredito = aplicar_veredito(juiz, estado)
        # `analise.pulso` é um `SinalPulso`, não uma lista: o sinal mora em
        # `.amostras`. Fatiar o objeto direto levantava `not subscriptable` e
        # derrubava a thread **na primeira janela emitida**, que é o pior
        # instante possível: o laço rodava bonito até o momento em que teria
        # algo a dizer.
        pulso = (
            [float(v) for v in analise.pulso.amostras[-240:]]
            if analise is not None
            else []
        )
        # O modelo tem a última palavra sobre mostrar o número, e não sobre o
        # selo: o selo diz o que a relação sinal-ruído mostra, e a recusa diz o
        # que o modelo de qualidade decidiu. São duas informações diferentes, e
        # juntá-las numa só esconderia qual das duas reprovou a janela.
        recusado = estado.recusada
        if estado.exige_consenso:
            confianca = estado.consenso.confianca if estado.consenso else "aguardando"
        else:
            confianca = "descartada" if recusado else confianca_de(snr)
        self.leitura_pronta.emit(
            LeituraNaTela(
                bpm=None if recusado else estado.bpm_exibido,
                confianca=confianca,
                snr_db=snr,
                progresso=estado.progresso,
                mensagem=estado.mensagem,
                pulso=pulso,
                qualidade=None if veredito is None else veredito.probabilidade,
                instante_analise=estado.instante_analise,
                idade_analise_s=estado.idade_analise_s,
            )
        )


def monitor_analise(estado):
    """A análise do quadro, quando houve uma.

    Fica em função própria porque o estado só traz análise nos quadros em que a
    janela emitiu, e o resto do código não deveria precisar saber disso.
    """
    return getattr(estado, "analise", None)
