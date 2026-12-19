# Replika CRM v2 — Marketing | levantamento funcional

Base da [especificação](spec.md) e do [inventário](features.csv). Pesquisa em páginas públicas, sem autenticação. As referências comprovam capacidades, não a estrutura interna. Rotas, sequência dos cliques, controles, estados e regras numéricas abaixo são propostas próprias para o Replika. Não houve inspeção de bundles nem uso de APIs privadas.

## Evidência

| Ref. | Fonte pública | O que sustenta e limite |
| --- | --- | --- |
| R1 | https://www.rdstation.com/produtos/marketing/ | Captação, segmentação, nutrição, relatórios e passagem a vendas. Não determina a identidade no CRM. |
| R2 | https://www.rdstation.com/planos/marketing/ | Teste de assuntos, condições, rastreamento, domínios, dupla confirmação e recursos por plano. CSV de relatório não comprova importador. |
| R3 | https://www.rdstation.com/produtos/marketing/nutricao/email-marketing/ | Editor, modelos, agendamento, listas, abertura, clique e entregabilidade. Sem pressupor fórmula de atribuição. |
| R4 | https://www.rdstation.com/produtos/marketing/nutricao/automacao-de-marketing/ | Gatilhos, jornadas e mensagens. Catálogo exato e reentrada inferidos. |
| R5 | https://www.rdstation.com/produtos/marketing/conversao/landing-page/ | Edição por arraste, modelos, campos, SEO, pop-ups e conversão. |
| R6 | https://www.rdstation.com/produtos/marketing/gestao/lead-scoring/ | Perfil e interesse, visitas e interações. Pesos próprios. |
| R7 | https://www.rdstation.com/produtos/marketing/nutricao/mensagem-de-whatsapp/ | Canal de nutrição e modelos. O envio seguirá o contrato Meta do CRM. |

## Aplicação no Replika

Cada conta usa seus próprios domínios. No exemplo, news.example.com identifica as campanhas e lp.example.com serve páginas, pop-ups e medição na Vercel. O envio SMTP próprio depende de autorização contratual e comprovação dos serviços da VPS. Testar com simulador enquanto bloqueado. A [política de envio](https://suporte.hostgator.com.br/hc/pt-br/articles/30822248903827-Quais-s%C3%A3o-as-regras-para-envio-de-e-mails) impede campanhas em massa nas condições publicadas.

## Loop principal

O visitante chega pelo anúncio, permite medição, envia o formulário e confirma o e-mail. A equipe encontra a conversão na ficha, nutre o contato e encaminha a oportunidade ao vendedor. A conversa no WhatsApp leva à venda. A origem e os eventos de entrega voltam ao relatório para ajustar o próximo público. Sem consentimento para medição, a captura continua sem histórico de navegação.

## Telas

Todas as rotas são do Replika. Em cada linha, o último campo detalha a adaptação móvel. Em erro, preservar rascunho local sem dados pessoais e oferecer nova tentativa. Acesso negado nunca mostra conteúdo anterior.

| ID | Rota | Objetivo e componentes | Vazio | Carregando | Preenchido | Erro | Sem permissão | Mobile |
|---|---|---|---|---|---|---|---|---|
| S01 | /marketing/forms | Montar captura com campos, termo e destino | Novo formulário | Esqueleto | Prévia e incorporar | Campo inválido | Só consulta | Ordenar por botões |
| S02 | /f/[slug] | Captar no site ou iframe com aviso e aceite | Campos em branco | Aguardar versão | Confirmação | Erro por campo | 404 se privado | Uma coluna |
| S03 | /contacts | Selecionar público, importar CSV e filtrar | Importar | Linhas cinzas | Grade paginada | Arquivo recusado | 403 | Cartões |
| S04 | /contacts?contact=[id] | Consultar ficha, eventos, tags e score | Sem eventos | Linha parcial | Histórico ordenado | Recarregar bloco | 404 entre contas | Abas |
| S05 | /marketing/audiences | Definir lista ou regras e contar | Novo público | Calculando | Contagem e amostra | Regra inválida | Leitura | Grupos dobráveis |
| S06 | /marketing/email | Compor com biblioteca, blocos e prévia | Escolher modelo | Abrindo versão | Rascunho salvo | Revisão em conflito | Prévia | Mover acima ou abaixo |
| S07 | /marketing/email/[id]/send | Revisar assunto A/B, destinatários, fuso | Falta público | Estimativa | Resumo e envio | Cota ou contrato bloqueado | Envio bloqueado | Resumo fixo |
| S08 | /marketing/reports | Medir por campanha, variante e período | Sem dados | Calculando | Aceites, devoluções e cobertura | Dados atrasados | 403 | Tabela rolável |
| S09 | /automations | Desenhar gatilho, ramos e saída | Novo fluxo | Carregar grafo | Versão ativa | Nó inválido | Somente leitura | Passos em lista |
| S10 | /automations?report=[id] | Inspecionar etapa, espera e falhas | Sem execuções | Consultando | Contagem por nó | Falha com motivo | Ocultar detalhes | Acordeão |
| S11 | /pipelines | Receber negócio, atribuir e ganhar | Configurar etapa | Colunas parciais | Cartão com dono | Etapa removida | Leitura | Uma etapa |
| S12 | /inbox | Atender no WhatsApp com modelos e histórico | Sem conversa | Sincronizando | Mensagem e recibo | Modelo rejeitado | Sem envio | Conversa cheia |
| S13 | /marketing/pages | Editar página, pop-up, SEO e obrigado | Escolher modelo | Prévia pendente | URL publicada | Slug ocupado | Só prévia | Prévia estreita |
| S14 | /p/[slug] | Visitar página, abrir pop-up e concluir | Conteúdo sem oferta | HTML inicial | Formulário e obrigado | Alternativa sem script | 404 | Fechar acessível |
| S15 | /settings/marketing | Verificar DNS, instalação, reputação e bloqueios | Conectar domínio | Verificando | Indicadores e status | DNS, SMTP ou IMAP indisponível | 403 | Copiar registro |
| S16 | /marketing/scoring | Definir pesos, limites e destino | Criar regra | Simulando | Distribuição | Peso inválido | Leitura | Controles numéricos |
| S17 | /preferences/[token] | Confirmar ou revogar finalidade | Escolher ação | Validando | Recibo genérico | Link vencido | Sem dados pessoais | Botões largos |

## Fluxos

| ID | Telas | Caminho feliz, em ordem | Bordas |
|---|---|---|---|
| F01 | S01 → S02 → S17 → S04 → S11 | Novo → adicionar campos → escolher etapa e boas-vindas → publicar → incorporar → enviar → confirmar → abrir ficha → ver cartão | Reenvio, telefone ausente, conflito entre identidades, aceite recusado |
| F02 | S03 → S04 → S05 | Importar → mapear → validar → confirmar → abrir ficha → selecionar → salvar lista | CSV inválido, contato suprimido, duplicata |
| F03 | S05 → S04 | Criar segmento → combinar regras → prévia → salvar → conferir membro | Grupo vazio, campo removido, membro sai |
| F04 | S06 → S07 → S08 | Escolher modelo → arrastar blocos → prévia → selecionar público → dividir assuntos → agendar → comparar | Horário ambíguo, cancelamento, público vazio |
| F05 | S09 → S10 → S04 | Novo → escolher entrada → esperar → se/senão → e-mail e tag → definir saída → ativar → inspecionar | Ciclo, pausa, dupla entrada, consentimento retirado |
| F06 | S09 → S11 → S12 → S10 | Selecionar funil → etapa → responsável → modelo aprovado → ativar → atender → marcar ganho → ver execução | Dono saiu, mais de um negócio, modelo suspenso |
| F07 | S15 → S13 → S14 → S02 | Verificar domínio → escolher modelo → editar SEO e obrigado → configurar pop-up → publicar → abrir → enviar | DNS pendente, bloqueador, colisão de slug |
| F08 | S15 → S14 → S04 → S08 | Copiar script → permitir medição → visitar → converter → conferir origem | Sem cookies, rejeição, retorno direto |
| F09 | S16 → S04 → S11 → S12 | Ajustar pesos → simular → publicar → conferir qualificação → abrir oportunidade → registrar ganho | Eventos repetidos, limiar revisto, cliente recorrente |
| F10 | S15 → S07 → S17 → S08 | Validar contrato, DNS e reputação → verificar SMTP e caixa de retorno → disparar → descadastrar → consultar exclusões | DSN repetido, denúncia sem identificação, scanner, destino adulterado |
| F11 | S04 → S15 → S08 | Localizar titular → validar pedido → executar exclusão → consultar contagens | Retenção obrigatória, reimportação, outra conta |

## Entidades inferidas e esforço

Confiança alta indica função explícita, média indica relação deduzida e palpite indica decisão local sem confirmação pública. S significa ajuste isolado, M combina tela e persistência, L cruza serviços e XL exige controle distribuído. Nenhuma inferência descreve tabelas privadas.

| Entidade | Evidência observável | Confiança | Porte |
|---|---|---|---|
| Contato | R1, R6 perfil individual | alta | M |
| Campo | R5 dados do formulário | alta | S |
| Formulário | R1, R5 captura | alta | M |
| Conversão | R1, R5 eventos por oferta | alta | M |
| Lista fixa | R3 listas, persistência da seleção inferida | média | M |
| Segmento | R2, R3 regras | alta | L |
| Modelo de conteúdo | R3, R5 biblioteca | alta | M |
| Campanha | R3 programação | alta | L |
| Variante | R2 comparação de assuntos | alta | M |
| Entrega individual | R3 taxas por envio | média | XL |
| Evento de entrega | R3 cliques e aberturas | média | L |
| Consentimento | R2 dupla confirmação | alta | L |
| Supressão | R3 entregabilidade, política interna desconhecida | palpite | L |
| Domínio | R2, R3 configuração | alta | L |
| Fluxo | R4 jornada | alta | XL |
| Passo | R2, R4 condições | alta | L |
| Inscrição versionada | R4 continuidade da jornada | palpite | XL |
| Modelo WhatsApp | R7 mensagens | alta | M |
| Página | R5 publicação | alta | L |
| Pop-up | R5 oferta | alta | M |
| Visita | R2 tracking | alta | L |
| Atribuição | R1 conversões por origem, janela inferida | média | M |
| Regra de score | R6 perfil e interesse | alta | L |
| Estágio | R1, R6 passagem para vendas | média | M |
| Negócio | R1 integração comercial | média | M |

## Limites

Estimativa total XL. A continuidade de uma jornada por semanas, a prevenção de disparo duplicado e a reputação entre contas concentram o risco. Não há base pública para reproduzir pesos secretos, heurísticas de spam, identidade entre dispositivos, algoritmos de otimização ou métricas internas exatas. Marca, ilustrações, textos, código, layouts e endpoints privados ficam excluídos. O produto usa o tema, a navegação e o vocabulário próprios do CRM.
