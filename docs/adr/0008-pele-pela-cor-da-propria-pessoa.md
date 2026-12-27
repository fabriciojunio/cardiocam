# ADR 0008: escolher a pele pela cor da própria pessoa

- Situação: aceita
- Data: 27/12/2026

## Contexto

Os pixels medidos eram filtrados por uma faixa fixa de crominância (Chai e Ngan, 1999) e por um piso de
brilho. A ideia era que a cor da pele fica numa faixa estreita em qualquer tom. Medido com os dez tons da
escala Monk e ruído de webcam, isso não se sustenta:

| Luz | Tons em que a faixa aceitava menos de 20% da pele |
| --- | --- |
| Neutra | 10 |
| Metade da luz | 8, 9 e 10 |
| Fria | 1, 2, 3, 4 e 10 |
| 30% da luz | 7, 8, 9 e 10 |

Na página isso virava uma tela presa em "Encaixe o rosto no contorno". O sistema decidia quem podia ser medido.

## Decisão

Dentro do rosto já localizado, a referência é a **mediana de cor da própria pessoa**. Fica o que se parece
com ela; saem cabelo, sombra dura e reflexo. A tolerância acompanha o ruído medido no recorte.

Na página, quando o detector de rosto não encontra ninguém, a medição continua por um contorno desenhado na
tela. A cascata de Haar também falha mais em pele escura com pouca luz, e não pode ser ela a decidir.

## Consequências

Do pixel ao número, em simulação, com 5 luzes e 10 tons (`npm run test:tons`):

| Regra | Medidos com erro de até 3 bpm |
| --- | --- |
| Faixa fixa | 34 de 50 |
| Cor da pessoa | 50 de 50, com erro máximo de 0,5 bpm |

Sem pulso na imagem, nenhum dos dez tons mostrou número.

## Limites

- A simulação enfraquece o pulso com o tom, mas não reproduz pele real. **Falta validar com voluntários de
  tons variados**, no [protocolo](../protocolo-validacao-real.md) já escrito.
- No programa de computador o rosto precisa ser encontrado. Em simulação, a cascata falhou nos tons 9 e 10
  com luz neutra e do 5 ao 10 com 30% da luz.
