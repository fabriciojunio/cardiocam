"""Configuração da análise, em um único objeto imutável."""

from __future__ import annotations

from dataclasses import dataclass, replace

from cardiocam.dominio.sinal import BandaCardiaca


@dataclass(frozen=True, slots=True)
class ConfiguracaoAnalise:
    """Parâmetros que governam a extração e a estimativa.

    Os padrões foram escolhidos para webcam comum de notebook: 30 fps nominais,
    rosto a cerca de meio metro e iluminação de ambiente interno.
    """

    janela_s: float = 10.0
    """Comprimento da janela deslizante. Janela maior estabiliza a estimativa e
    melhora a resolução em frequência, mas atrasa a resposta a mudanças."""

    passo_s: float = 1.0
    """De quanto em quanto tempo uma nova estimativa é emitida."""

    banda: BandaCardiaca = BandaCardiaca()

    ordem_filtro: int = 4
    """Ordem do Butterworth passa-faixa aplicado antes da análise espectral."""

    lambda_detrend: float = 100.0
    """Regularização do detrend por priores de suavidade (Tarvainen, 2002).
    Valores altos removem tendências mais lentas."""

    snr_minimo_db: float = 0.0
    """Abaixo disso a janela é descartada em vez de reportar um número duvidoso."""

    suavizacao_bpm: float = 0.3
    """Peso do valor novo na média exponencial do BPM exibido. 1.0 desliga a
    suavização."""

    algoritmo: str = "pos"

    usar_fundo: bool = True
    """Remove do sinal do rosto a parte explicável pela variação do fundo.

    Cobre o que a projeção cromática não cobre. CHROM e POS cancelam variação de
    intensidade comum aos três canais, mas o balanço de branco automático aplica
    ganho diferente por canal e escapa dessa projeção. Como o fundo não tem
    pulso, ele mede a perturbação diretamente."""

    exigir_consenso: bool = False
    """Publica só o ritmo que se repete entre janelas, no lugar do corte de cada
    janela pela relação sinal-ruído. É o modo das medições ao vivo; os experimentos
    continuam avaliando janela por janela."""

    modelo_qualidade: str | None = None
    """Modelo optativo verificado; None conserva o modelo distribuído."""

    @classmethod
    def ao_vivo(cls, **alteracoes: object) -> "ConfiguracaoAnalise":
        """Configuração em que a regra de consenso foi calibrada."""
        return cls(janela_s=10.0, passo_s=1.0, exigir_consenso=True).com(**alteracoes)

    def amostras_por_janela(self, fps: float) -> int:
        return max(2, int(round(self.janela_s * fps)))

    def amostras_por_passo(self, fps: float) -> int:
        return max(1, int(round(self.passo_s * fps)))

    def com(self, **alteracoes: object) -> "ConfiguracaoAnalise":
        """Cópia com campos trocados, para não mutar a configuração original."""
        return replace(self, **alteracoes)  # type: ignore[arg-type]
