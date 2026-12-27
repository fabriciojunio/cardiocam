"""O desconto do fundo diante do balanço de branco automático.

O ganho de cada canal é sorteado. Com os canais em sentidos opostos o POS se
corrige sozinho, então um cenário escolhido a dedo mostraria o resultado que se
quisesse mostrar.
"""

import numpy as np
import pytest

from cardiocam.dominio.config import ConfiguracaoAnalise
from cardiocam.dominio.sinal import SerieRGB
from cardiocam.fontes.sintetica import GANHO_CANAL, onda_de_pulso
from cardiocam.pipeline.analisador import _rectificar_pelo_fundo
from cardiocam.rppg.pos import Pos
from cardiocam.sinais.espectro import periodograma

FPS = 20
CASOS = 400
PULSO = 0.003
BALANCO = 0.02
RUIDO = 0.05
TOLERANCIA_BPM = 3
PELE = {"vermelho": 205.0, "verde": 175.0, "azul": 150.0}


def _ritmo(serie: SerieRGB) -> float:
    pulso = Pos().extrair(serie, ConfiguracaoAnalise()).desempacotar()
    frequencias, potencias = periodograma(pulso.amostras, pulso.fps)
    banda = (frequencias >= 0.7) & (frequencias <= 4)
    return float(frequencias[banda][potencias[banda].argmax()] * 60)


def _caso(gerador: np.random.Generator) -> tuple[SerieRGB, float]:
    """Dez segundos de rosto e fundo sob o mesmo balanço de branco."""
    while True:
        alvo, luz = gerador.uniform(50, 150, 2)
        if abs(alvo - luz) > 12:
            break
    t = np.arange(10 * FPS) / FPS
    pulso = onda_de_pulso(t, alvo / 60, (1.0, 0.35, 0.12), gerador.uniform(0, 2 * np.pi))
    oscilacao = np.sin(2 * np.pi * luz / 60 * t + gerador.uniform(0, 2 * np.pi))
    ganhos = [1 + g * oscilacao for g in gerador.uniform(-BALANCO, BALANCO, 3)]
    rosto = [
        base * ganho * (1 + PULSO * GANHO_CANAL[canal] * pulso) + gerador.normal(0, RUIDO, t.size)
        for (canal, base), ganho in zip(PELE.items(), ganhos, strict=True)
    ]
    fundo = np.array([120 * ganho + gerador.normal(0, RUIDO, t.size) for ganho in ganhos])
    return SerieRGB(*rosto, FPS, t, fundo), float(alvo)


@pytest.fixture(scope="module")
def acertos() -> tuple[int, int]:
    gerador = np.random.default_rng(3)
    sem = com = 0
    for _ in range(CASOS):
        serie, alvo = _caso(gerador)
        sem += abs(_ritmo(serie) - alvo) <= TOLERANCIA_BPM
        com += abs(_ritmo(_rectificar_pelo_fundo(serie)) - alvo) <= TOLERANCIA_BPM
    print(f"sem o fundo {sem} de {CASOS}, com o fundo {com} de {CASOS}")
    return sem, com


def test_sem_o_fundo_o_balanco_de_branco_engana_o_pos(acertos):
    assert acertos[0] < 0.6 * CASOS


def test_com_o_fundo_o_ritmo_volta(acertos):
    assert acertos[1] >= 0.98 * CASOS
