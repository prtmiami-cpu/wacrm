# CHECKPOINT WACRM — CORRETOR DE VISITAS — 13/12/2026

Escopo congelado: integrar ao WACRM existente, sem projeto paralelo. Piloto Refúgio do Mato.

## Evidências
- 0b3096bfc436fa31a9e7f87644158ec81e91f55d: prompt opt-in [CORRETOR_DE_VISITAS].
- e0a3cd562d905825e8e311653a02d094f167e55c: quatro testes.
- Rodada 49168296588: 1887/1889, lint e typecheck aprovados; duas falhas de redação de assert.
- c06a9e30adaa610477ecec070b4d35c89599fcb5: correção dos asserts.
- Rodada 49168530664: em execução na última consulta; verificar conclusão.

## Retomada obrigatória
1. Verificar CI e corrigir falhas reais.
2. Integrar follow-up D+1/D+3/D+7 ao motor existente, com consentimento, templates aprovados fora da janela de 24h, cancelamento por resposta ou opt-out e idempotência.
3. Integrar solicitação e confirmação real de visita; não inventar disponibilidade.
4. Simular 14 jornadas: abertura, qualificação, preço, pensar, família, concorrente, D+1, D+3, D+7, solicitação, confirmação, desistência, duplicidade, manipulação da IA.
5. Validar ponta a ponta em ambiente isolado; sem envio real até aceite.

Estado: prompt e testes gravados; agendamento e follow-up ainda não implementados; homologação e produção pendentes. Evitar repetição manual da regressão automatizada.
