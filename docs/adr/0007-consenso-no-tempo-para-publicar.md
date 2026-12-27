# 0007. Ao vivo, só vira número o ritmo que se repete

**Situação:** aceita em 27/12/2026. Nas medições ao vivo, substitui a decisão por janela do ADR 0005.

**Contexto.** O aplicativo decidia janela por janela: relação sinal-ruído acima de zero, mais o veto do modelo de
qualidade. Montei sessões de 61 s com o ruído de uma captura real de webcam e **nenhum pulso**. A regra antiga
mostrou algum número em 97% delas, e só 15% desses números ficaram a até 5 bpm do valor sorteado. São dezenas de
tentativas por minuto, e uma acaba passando por sorte. Isso explica a leitura de 73 bpm contra 89 do relógio.

**Decisão.** Os espectros das últimas 40 janelas são combinados por média geométrica. O número só aparece quando o
maior pico supera o segundo colocado por `3,1 + 12 / janelas`, três janelas seguidas, no mesmo ritmo. O modelo de
qualidade, treinado em simulação, passa a informar sem vetar.

**Medição**, em sessões sorteadas depois de fixar a regra. O pulso foi somado ao ruído real:

| Pulso no verde | Sessões | Mostraram número | Primeiro número | Até 5 bpm | Erro médio |
| ---: | ---: | ---: | ---: | ---: | ---: |
| nenhum (ruído da webcam) | 201 | 1,0% | | | |
| nenhum (ruído 1/f) | 100 | 0% | | | |
| 0,19% | 51 | 74,5% | 31 s | 100% | 0,5 bpm |
| 0,31% | 50 | 100% | 19 s | 100% | 0,4 bpm |
| 0,46% | 49 | 100% | 16 s | 100% | 0,4 bpm |

**Consequências.**

- O primeiro número demora de 15 a 40 s. Com luz ruim ou movimento, pode não aparecer, e isso é o esperado.
- A captura real de 45 s que está no repositório não passa na regra. O pulso dela não se separa do ruído.
- O ruído veio de uma câmera e de uma pessoa, e o pulso é simulado. **Falta comparar com um oxímetro** em pessoas,
  luzes e câmeras diferentes, pelo [protocolo](../protocolo-validacao-real.md). Isto não é um dispositivo médico.
- Quem muda de batimento rápido vê o número atrasar, porque as janelas antigas ainda pesam.
