<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

## SDD — Desenvolvimento orientado por especificação

### A. Especificação e planejamento

- **SDD-01** Primeiro especificar, depois implementar.
- **SDD-02** Ler `AGENTS.md`, `docs/spec-v2.md` e a especificação do módulo antes de iniciar uma tarefa.
- **SDD-03** Verificar o código atual da `main` antes de afirmar que uma funcionalidade existe ou está ausente.
- **SDD-04** Toda funcionalidade nova deve possuir especificação aprovada antes da implementação.
- **SDD-05** Toda mudança de escopo deve atualizar primeiro a especificação.
- **SDD-06** Cada requisito deve possuir identificador único e critérios de aceite verificáveis.
- **SDD-07** Utilizar o formato Dado, Quando e Então para os critérios de aceite.
- **SDD-08** Registrar decisões técnicas e de produto na especificação correspondente.

### B. Execução e controle de escopo

- **SDD-09** Cada tarefa deve ter um único objetivo claramente definido.
- **SDD-10** Implementar exclusivamente os requisitos autorizados para a tarefa.
- **SDD-11** Não realizar refatorações, melhorias ou correções alheias ao escopo solicitado.
- **SDD-12** Não antecipar funcionalidades de fases posteriores.
- **SDD-13** Respeitar a ordem e as dependências entre as fases.
- **SDD-14** Em projetos de réplica, alcançar primeiro a paridade funcional antes de introduzir melhorias.
- **SDD-15** Vincular cada implementação ao identificador do requisito correspondente.
- **SDD-16** Quando houver ambiguidade relevante na especificação, solicitar esclarecimento antes de tomar uma decisão de produto.

### C. Testes e qualidade

- **SDD-17** Cada requisito funcional deve possuir teste automático correspondente.
- **SDD-18** Identificar nos testes o código do requisito que está sendo validado.
- **SDD-19** Validar os critérios de aceite, incluindo cenários de erro e condições de borda.
- **SDD-20** Executar os testes de regressão aplicáveis antes de concluir a tarefa.
- **SDD-21** Executar lint, verificação de tipos e build quando aplicáveis.
- **SDD-22** Não remover, enfraquecer ou ignorar testes para obter aprovação artificial.
- **SDD-23** Não avançar de fase com regressões, requisitos sem teste ou falhas de isolamento entre contas.
- **SDD-24** Validar os requisitos não funcionais aplicáveis com evidências mensuráveis.

### D. Segurança e banco de dados

- **SDD-25** Preservar o isolamento entre contas por `account_id` e RLS.
- **SDD-26** Testar o acesso cruzado entre duas contas independentes para cada novo recurso relevante.
- **SDD-27** Nunca expor chaves, tokens, senhas ou credenciais em mensagens, logs ou commits.
- **SDD-28** Conferir o histórico de migrations antes de criar uma nova migration.
- **SDD-29** Não modificar migrations já aplicadas em produção.
- **SDD-30** Não executar migrations em produção sem autorização explícita.
- **SDD-31** Não executar disparos reais de e-mail, WhatsApp ou campanhas durante testes.
- **SDD-32** Utilizar ambientes isolados, provedores simulados e destinatários controlados nos testes.

### E. Git, pull requests e publicação

- **SDD-33** Criar uma branch específica para cada tarefa de implementação.
- **SDD-34** Não realizar alterações diretamente na `main`.
- **SDD-35** Cada pull request deve identificar os requisitos atendidos, arquivos alterados e testes executados.
- **SDD-36** Não fazer merge sem aprovação explícita do responsável.
- **SDD-37** Não iniciar uma fase dependente antes do merge da fase anterior.
- **SDD-38** Não realizar deploy manual ou alterações em produção sem autorização explícita.
- **SDD-39** Quando houver publicação autorizada, verificar o commit publicado e o funcionamento da aplicação.

### F. Evidências e definição de concluído

- **SDD-40** Nunca declarar uma tarefa concluída sem evidência verificável.
- **SDD-41** Informar quais requisitos foram implementados e quais permanecem pendentes.
- **SDD-42** Apresentar os caminhos dos arquivos e as funções relevantes como evidência da implementação.
- **SDD-43** Informar os comandos de validação executados e seus resultados reais.
- **SDD-44** Declarar explicitamente os testes que não puderam ser executados.
- **SDD-45** Distinguir os estados especificado, implementado, testado, aprovado, integrado e publicado.
- **SDD-46** Não considerar uma funcionalidade replicada quando apenas a interface, o banco ou parte do fluxo estiver implementado.
- **SDD-47** Não apresentar estimativas de conclusão sem metodologia verificável.
- **SDD-48** Atualizar o inventário de funcionalidades e a documentação correspondente quando a implementação alterar seu estado.
