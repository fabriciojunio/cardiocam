"""Consenso no tempo: só vira número o ritmo que se repete.

A regra anterior decidia por janela, com a relação sinal-ruído. Em sessões sem
pulso nenhum, montadas com o ruído de uma webcam real, ela mostrou algum número
em 97% delas: com dezenas de tentativas por minuto, uma acaba passando por sorte.

O ruído troca de pico a cada janela e o pulso não. Então os espectros das últimas
janelas são combinados por média geométrica, e o ritmo só é aceito quando o maior
pico supera com folga o segundo colocado, por algumas janelas seguidas.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass

import numpy as np

from cardiocam.dominio.estimativa import Espectro

GRADE_BPM = np.arange(45.0, 180.5, 0.5)
"""Faixa de busca. Abaixo de 45 a respiração e o balanço do corpo dominam."""

JANELAS_COMBINADAS = 40
JANELAS_MINIMAS = 5
JANELAS_SEGUIDAS = 3

VIZINHANCA_BPM = 12.0
"""Distância a partir da qual outro pico conta como concorrente."""

SALTO_MAXIMO_BPM = 4.0
"""Quanto o ritmo pode mudar entre janelas sem perder a sequência."""

MARGEM_BASE = 3.1
MARGEM_INICIAL = 12.0
"""A margem exigida é `MARGEM_BASE + MARGEM_INICIAL / janelas`: com poucas janelas
o acaso produz picos mais altos, então a exigência começa maior."""


@dataclass(frozen=True, slots=True)
class Consenso:
    """O que as últimas janelas dizem em conjunto."""

    bpm: float
    margem: float
    """Quantas vezes o maior pico supera o segundo colocado."""
    exigida: float
    estavel: bool

    @property
    def confianca(self) -> str:
        if not self.estavel:
            return "aguardando"
        return "alta" if self.margem >= 2 * self.exigida else "média"


class ConsensoEspectral:
    """Acumula os espectros das janelas e diz quando existe um ritmo."""

    def __init__(self) -> None:
        self._espectros: deque[np.ndarray] = deque(maxlen=JANELAS_COMBINADAS)
        self._seguidas = 0
        self._bpm_anterior: float | None = None

    def reiniciar(self) -> None:
        self._espectros.clear()
        self._seguidas = 0
        self._bpm_anterior = None

    def adicionar(self, espectro: Espectro) -> Consenso | None:
        """Inclui uma janela. Devolve `None` enquanto não há janelas suficientes."""
        potencias = np.interp(GRADE_BPM, espectro.bpm, espectro.potencias)
        total = float(potencias.sum())
        if not np.isfinite(total) or total <= 0:
            return None
        # O logaritmo faz de uma janela com movimento forte só um voto, e não o resultado.
        self._espectros.append(np.log(potencias / total + 1e-6))
        if len(self._espectros) < JANELAS_MINIMAS:
            return None

        combinado = np.exp(np.mean(self._espectros, axis=0))
        pico = int(np.argmax(combinado))
        bpm = float(GRADE_BPM[pico])
        concorrentes = combinado[np.abs(GRADE_BPM - bpm) > VIZINHANCA_BPM]
        margem = float(combinado[pico] / concorrentes.max())
        exigida = MARGEM_BASE + MARGEM_INICIAL / len(self._espectros)

        manteve = self._bpm_anterior is not None and abs(bpm - self._bpm_anterior) <= SALTO_MAXIMO_BPM
        self._seguidas = (self._seguidas + 1 if manteve else 1) if margem >= exigida else 0
        self._bpm_anterior = bpm
        return Consenso(bpm, margem, exigida, estavel=self._seguidas >= JANELAS_SEGUIDAS)
