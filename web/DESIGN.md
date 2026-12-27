# Design da página do CardioCam

Os valores ficam só em [`estilos/tokens.css`](estilos/tokens.css). Aqui está o porquê.

## Contexto

- **Produto:** mede os batimentos do coração pela câmera, sem encostar em nada.
- **Quem usa:** qualquer pessoa, no computador ou no celular, sem saber o que é relação sinal-ruído.
- **Tarefa principal:** tocar em "Medir agora" e entender o resultado, ou entender por que ele não saiu.
- **É:** claro, preciso, calmo. **Não é:** painel de hospital de filme, app de academia, laudo.

## De onde vem o visual

O **papel milimetrado de eletrocardiograma**: base branca, retícula rosada, traço de tinta preta.

- **Assinatura:** a tira, onde o número e a onda dividem o mesmo papel. É o único elemento que chama atenção.
- **Função:** a página é clara porque a tela ilumina o rosto. "Iluminar com a tela" leva isso ao limite.
- **Ficou de fora:** fundo preto com traço verde neon, coração pulsando, anel de progresso, cartões iguais.

| Ativo | Origem | Situação |
| --- | --- | --- |
| Marca (traço com complexo QRS) | desenho próprio | oficial do projeto |
| Fonte Archivo | Omnibus-Type, licença OFL em `fontes/` | servida do próprio domínio |
| Cores | retícula e tinta do papel de ECG | estimadas, não são padrão clínico |

## Cores

| Token | Para que serve | Nunca usar para |
| --- | --- | --- |
| `primary` (tinta) | ação principal e traço medido | estado |
| `marca` (carmim) | marca, foco, seção atual, marcador do gráfico | erro |
| `grade-fina`, `grade-forte` | retícula da tira | texto |
| `success`, `warning`, `danger` | estado, sempre com palavra | decoração |

Só tema claro, pelo motivo acima. Combinações aprovadas em [`estilos/contraste.json`](estilos/contraste.json).

## Tipografia

Uma família só. A largura da Archivo faz o papel de segunda fonte: condensada no número e nos títulos,
como a impressão das tiras, e normal no texto. Números sempre `tabular-nums`.

## Voz

| Situação | Assim | Assim não |
| --- | --- | --- |
| Botão | Medir agora | Iniciar |
| Sem resultado | Falta luz no rosto. Fique de frente para uma lâmpada. | SNR abaixo do limiar |
| Contraluz | A luz está atrás de você. | Erro de iluminação |

A página nunca culpa a pessoa. "Luz fraca" é julgada pelo ambiente, porque pele escura devolve menos
luz na mesma sala. O que é técnico fica em "Detalhes técnicos da medição".

## Telas

| Tela | Pergunta que responde | Ação principal |
| --- | --- | --- |
| Medir | Quantos batimentos agora? | Medir agora |
| Histórico | O que já guardei neste aparelho? | Exportar CSV |
| Como funciona | Posso confiar nisto? | nenhuma |
| Diagnóstico de câmera | Por que a câmera não abre? | Rodar diagnóstico |

Conferido em 320, 390 e 1440 px, com axe (WCAG 2.2 AA) sem violação.
