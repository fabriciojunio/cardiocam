"""Só vira número o ritmo que se repete entre janelas."""

import numpy as np
import pytest

from cardiocam.desktop.qualidade_ao_vivo import JuizDeQualidade, aplicar_qualidade
from cardiocam.dominio.config import ConfiguracaoAnalise
from cardiocam.dominio.estimativa import Espectro
from cardiocam.fontes.sintetica import FonteSintetica, ParametrosSimulacao
from cardiocam.pipeline.analisador import MonitorCardiaco
from cardiocam.pipeline.registros import RegistroMedicao
from cardiocam.sinais.consenso import JANELAS_MINIMAS, ConsensoEspectral

FREQUENCIAS = np.linspace(0.7, 4.0, 400)


def espectro(bpm, altura, sorteio):
    pico = altura * np.exp(-0.5 * ((FREQUENCIAS * 60 - bpm) / 3) ** 2)
    return Espectro(FREQUENCIAS, sorteio.exponential(1.0, FREQUENCIAS.size) + pico)


def test_ritmo_que_se_repete_vira_numero():
    consenso, sorteio = ConsensoEspectral(), np.random.default_rng(1)
    for _ in range(15):
        resultado = consenso.adicionar(espectro(72, 30, sorteio))
    assert resultado.estavel
    assert resultado.bpm == pytest.approx(72, abs=1)
    assert resultado.confianca in ("média", "alta")


def test_pico_que_troca_de_lugar_nunca_vira_numero():
    consenso, sorteio = ConsensoEspectral(), np.random.default_rng(2)
    for _ in range(60):
        resultado = consenso.adicionar(espectro(sorteio.uniform(50, 170), 30, sorteio))
        assert resultado is None or not resultado.estavel


def test_uma_janela_com_movimento_forte_nao_derruba_o_ritmo():
    consenso, sorteio = ConsensoEspectral(), np.random.default_rng(3)
    for _ in range(20):
        consenso.adicionar(espectro(72, 30, sorteio))
    resultado = consenso.adicionar(espectro(130, 3000, sorteio))
    assert resultado.estavel
    assert resultado.bpm == pytest.approx(72, abs=1)


def test_precisa_de_janelas_suficientes_e_esquece_ao_reiniciar():
    consenso, sorteio = ConsensoEspectral(), np.random.default_rng(4)
    for _ in range(JANELAS_MINIMAS - 1):
        assert consenso.adicionar(espectro(72, 30, sorteio)) is None
    assert consenso.adicionar(espectro(72, 30, sorteio)) is not None
    consenso.reiniciar()
    assert consenso.adicionar(espectro(72, 30, sorteio)) is None


def test_espectro_sem_energia_e_ignorado():
    assert ConsensoEspectral().adicionar(Espectro(FREQUENCIAS, np.zeros_like(FREQUENCIAS))) is None


def medir(amplitude, duracao_s=30.0):
    fonte = FonteSintetica(
        ParametrosSimulacao(bpm=84.0, fps=20.0, duracao_s=duracao_s, amplitude_pulso=amplitude, semente=7)
    )
    config = ConfiguracaoAnalise.ao_vivo()
    monitor = MonitorCardiaco(fps=20.0, config=config)
    juiz = JuizDeQualidade(monitor.janela.capacidade)
    estados = []
    for quadro, instante in fonte.quadros():
        estado = monitor.processar(quadro, instante)
        aplicar_qualidade(juiz, quadro, estado)
        estados.append(estado)
    return monitor, estados


def test_da_imagem_ao_numero():
    monitor, estados = medir(0.02)
    exibidos = [e.bpm_exibido for e in estados if e.bpm_exibido is not None]
    assert exibidos
    assert exibidos[-1] == pytest.approx(84, abs=3)
    registro = RegistroMedicao.do_estado(estados[-1])
    assert registro.aceita
    assert registro.estimativa.bpm == exibidos[-1]
    monitor.reiniciar()
    assert monitor.bpm_atual is None


def test_rosto_sem_pulso_nao_mostra_numero():
    _, estados = medir(0.0)
    assert all(e.bpm_exibido is None for e in estados)
