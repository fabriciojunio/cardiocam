# Política de Segurança

## Como reportar uma vulnerabilidade

Não abra issue pública. Use **Report a vulnerability**, na aba Security deste repositório.

Inclua: descrição, passos para reproduzir, impacto estimado e, se possível, sugestão de correção.

## Prazos

- Confirmação de recebimento: até 3 dias úteis.
- Avaliação inicial: até 7 dias úteis.
- Correção de falhas críticas: prioridade máxima.

## Versões suportadas

Apenas a versão mais recente da branch padrão recebe correções de segurança.

## Modelo de ameaças da página

| Risco | Controle | Onde é cobrado |
| --- | --- | --- |
| Vídeo ou batimento saindo do aparelho | não há servidor; a política da página só permite o próprio endereço | `web/vercel.json`, aplicada também no teste de navegador |
| Texto digitado virando código no histórico | tabela montada só com `textContent` | `web/testes/testar_historico.mjs` |
| Script de terceiro | nenhuma dependência em produção; `script-src 'self'` | mesmo teste, que recusa código embutido |
| Página embutida para enganar | `frame-ancestors 'none'` | `web/vercel.json` |
| Medir alguém sem a pessoa saber | confirmação de consentimento antes de escolher a janela | `web/js/app.js` |
| Número falso tomado por verdade | consenso entre janelas, sem número quando não há ritmo | [ADR 0007](docs/adr/0007-consenso-no-tempo-para-publicar.md) |

Batimento cardíaco é dado de saúde, sensível pela LGPD (art. 5º, II). O CardioCam não é aparelho médico.
