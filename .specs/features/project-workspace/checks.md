# Projetos · critérios de verificação do piloto interno

Profile: light
Plan: [Plano aprovado](plan.md)

Os 37 critérios de aceite e as sete decisões de persistência dão origem a 56 verificações em cinco grupos. Cada seletor abaixo nomeia um cenário a escrever antes do código que o atende. O comando de uma verificação deve encontrar e executar seu cenário. Na verificação final, o mesmo conjunto pode rodar em uma única execução de Playwright, conferindo nomes e resultados individualmente.

Usar o executor `e2e` do projeto. Para regras de domínio, os testes exercitam PHP e MariaDB no ambiente descartável por meio de `tests/e2e/helpers.js`. Para contratos HTTP, usam sessões distintas, o roteador real e o estado persistido. Para comportamentos de interface, usam o navegador, inclusive a largura móvel onde indicada. Relatórios programados usam captura local de e-mail. As leituras de S3 usam lançamentos preparados na base de teste, o que permite comprovar a privacidade antes de habilitar a criação por cartão. “D” representa uma data fixa do cenário.

## Checks

### S1 · Habilitação e acesso ao projeto

**C1** - Em uma cópia com um quadro antigo, duas colunas, dois cartões, um membro e um anexo, executar a migração duas vezes conserva seus IDs, relações, arquivo e URL do quadro. Conferir os mesmos vínculos antes e depois no MariaDB e abrir a URL salva (AC 15).
Proof: `npm run e2e -- --grep "@pw001-identidade"`

Concluída no lote S1.

**C2** - Instalação nova, upgrade e atualização pelo inicializador PHP começam com o piloto desativado. Habilitar apenas A exige revisar empresa (inclusive Sem empresa), gestor, papéis, membros e selecionar a coluna final. B continua no fluxo anterior. A coluna legada chamada “Concluído” por si só gera zero marcações finais, entregas, tickets, horas e membros privados (AC 15).
Proof: `npm run e2e -- --grep "@pw002-ativacao"`

Concluída no lote S1.

**C3** - Com a mesma sessão, quem tem papel de gestão em A e leitura em B consegue alterar o objetivo e o papel de outra pessoa em A. As mesmas escritas em B deixam os valores originais. O administrador global consegue as duas alterações nos dois projetos (AC 10).
Proof: `npm run e2e -- --grep "@pw003-papeis"`

Concluída no lote S1.

**C4** - Nas operações de leitura, execução e gestão de um projeto habilitado, o conjunto autorizado por papel é respectivamente {ler}, {ler, executar} e {ler, executar, gerenciar}. Exercitar cada família de formulário e as escritas existentes em cartão, detalhes, anexo e coluna pela sessão de cada papel e conferir o efeito persistido (AC 10–12).
Proof: `npm run e2e -- --grep "@pw004-matriz"`

Concluída no lote S1.

**C5** - Um agente com acesso por empresa, inclusive com linha de membro criada pela sincronização, lê a parte comum e a frente compartilhada. Para uma frente restrita, lê zero itens antes do convite, o item após o convite e zero após a revogação. A gestão local e o administrador conseguem ler a frente (AC 11–12, 15).
Proof: `npm run e2e -- --grep "@pw005-empresa"`

Concluída no lote S1.

**C6** - Após revogar a frente na mesma sessão, o título, nome da frente, arquivo e contagem exclusivos dela desaparecem de Trabalho, Geral, Quadro, busca, feed e notificações pendentes. Uma tarefa comum de controle continua presente. Conferir lista, total e link anterior em cada superfície aplicável (AC 12).
Proof: `npm run e2e -- --grep "@pw006-revogacao"`

Concluída no lote S1.

**C7** - O download pelo link salvo devolve os bytes do anexo ou documento restrito somente enquanto a pessoa tem acesso à origem. Depois de revogar, zero bytes do arquivo chegam ao leitor e o upload pelo cartão é recusado. Um documento comum continua disponível à equipe (AC 9, 12).
Proof: `npm run e2e -- --grep "@pw007-arquivos"`

Concluída no lote S1.

**C8** - Para sessão de equipe com leitura, GET do projeto (Geral e Quadro) dá 200 e GET do detalhe autorizado dá 200. No projeto oculto ou para o cliente, a página redireciona com 302. No detalhe, cliente recebe 403 e cartões ocultos ou inexistentes dão 404 com o mesmo formato de erro (AC 10–13, Surface).
Proof: `npm run e2e -- --grep "@pw008-rotas-leitura"`

Concluída no lote S1.

**C9** - Ao associar cartão, frente e entrega, o estado persistido admite zero ou uma frente e zero ou uma entrega do próprio projeto. Uma associação com entidade de B enviada para um cartão de A preserva a associação anterior. Dois cartões de A podem contribuir para a mesma entrega (Relations).
Proof: `npm run e2e -- --grep "@pw009-escopo-entidades"`

Concluída no lote S1.

### S2 · Entregas, impedimentos e tarefas pessoais

**C10** - Projetos lista só projetos ativos visíveis, agrupados por empresa, com Alfa antes de Zeta na mesma empresa e projetos visíveis sem associação em “Sem empresa”. Conferir também um projeto arquivado e um de empresa fora do escopo (AC 1).
Proof: `npm run e2e -- --grep "@pw010-carteira"`

Concluída no lote S2.

**C11** - Para entregas D−1 aberta, D+1 aberta e D−2 entregue, a lista e a Geral mostram o mesmo nome, data, responsável e impedimentos visíveis de D−1. O prazo de um cartão isolado em D−3 não altera a escolha (AC 2, 7).
Proof: `npm run e2e -- --grep "@pw011-proxima"`

Concluída no lote S2.

**C12** - Entre duas entregas abertas na mesma data, a Geral exibe a de menor ID, inclusive se a de maior ID vier antes na ordem alfabética (AC 3).
Proof: `npm run e2e -- --grep "@pw012-empate"`

Concluída no lote S2.

**C13** - Com zero entregas abertas, a Geral mostra “Nenhuma entrega planejada”. A ação de cadastrar a primeira aparece para gestão e fica ausente para leitura e execução (AC 4).
Proof: `npm run e2e -- --grep "@pw013-sem-entrega"`

Concluída no lote S2.

**C14** - Após marcar a entrega destacada como entregue e recarregar, a próxima aberta passa a ser o destaque. O cartão sem entrega conserva a associação vazia (AC 5).
Proof: `npm run e2e -- --grep "@pw014-entregue"`

Concluída no lote S2.

**C15** - Marcar Aguardando mantém o ID da coluna original e produz um único impedimento ativo com o motivo, o responsável pela próxima ação e a data de início informados ou registrados. Uma segunda tentativa não deixa dois ativos (AC 6, Relations).
Proof: `npm run e2e -- --grep "@pw015-aguardando"`

Concluída no lote S2.

**C16** - Com um bloqueio na próxima entrega, um em outra entrega e um privado, a pessoa com leitura comum vê só o primeiro no destaque, com link para o cartão, e encontra o segundo na lista geral. Ao resolver o primeiro, o cartão identifica autor e instante da resolução, e o destaque mostra “Nenhum impedimento visível” (AC 7–8).
Proof: `npm run e2e -- --grep "@pw016-impedimentos"`

Concluída no lote S2.

**C17** - Após salvar e reabrir a Geral, a equipe lê o objetivo, gestor e documentos comuns de título + link ou arquivo. Materiais de uma frente restrita aparecem somente no escopo autorizado da frente. Usar um upload admitido e um recusado pela política de tipo ou tamanho do helpdesk (AC 9).
Proof: `npm run e2e -- --grep "@pw017-documentacao"`

Concluída no lote S2.

**C18** - Selecionar Back-end no Quadro retorna exatamente os cartões visíveis dessa frente. Limpar o filtro volta a incluir cartão sem frente e cartão da outra frente autorizada, respeitando a visibilidade do leitor (Flow, AC 9–12).
Proof: `npm run e2e -- --grep "@pw018-filtro-frente"`

Concluída no lote S2.

**C19** - Com seis tarefas próprias abertas e outra atribuída a um colega, Trabalho mantém a prévia de cinco por prazo crescente, com prazo ausente ao final. Em Ver todas, buscar a sexta por título abre seu detalhe em Trabalho com projeto, frente e prazo. Fechar preserva filtro, lista e foco na ação de origem (AC 16).
Proof: `npm run e2e -- --grep "@pw019-sexta"`

Concluída no lote S2.

**C20** - GET project-my-cards devolve 200 com itens próprios, total e próxima página quando disponível. As páginas cobrem as seis tarefas uma vez. Uma página inválida devolve 400 e uma sessão cliente, 403. Um filtro sem resultados dá zero itens, estado vazio e ação de limpar no navegador (AC 16, Surface).
Proof: `npm run e2e -- --grep "@pw020-paginacao"`

Concluída no lote S2.

### S3 · Quem pode ler tickets e relatórios

**C21** - Dado um ticket de apontamento interno no banco de teste, cliente da empresa e agente fora da frente recebem zero dados desse ticket em detalhe, listagem, busca, compartilhamento (emissão e consulta por link), relatórios e notificações. Quem tem acesso à origem consegue consultá-lo e o ticket comum de controle continua acessível aos leitores originais (AC 13).
Proof: `npm run e2e -- --grep "@pw021-ticket-interno"`

Concluída no lote S3.

**C22** - Com 5 minutos avulsos visíveis e 10 e 20 minutos internos de dois cartões no mesmo ticket, o resumo do ticket apresenta 35 minutos à equipe com todos os acessos e 5 ao cliente autorizado a ver o resumo. O histórico de suporte visível continua disponível (AC 21, 34).
Proof: `npm run e2e -- --grep "@pw022-ticket-suporte"`

Concluída no lote S3.

**C23** - Com 5 minutos avulsos visíveis, 25 de Back-end e 35 de Implantação, um leitor interno que perde Back-end passa de 65 para 40 no relatório do período. Linhas, indicadores, gráficos e totais usam exatamente os lançamentos autorizados na consulta seguinte (AC 35).
Proof: `npm run e2e -- --grep "@pw023-linhas-relatorio"`

Concluída no lote S3.

**C24** - Para a mesma amostra, relatório público por link apresenta apenas a linha avulsa de 5 minutos. Conferir valores de linhas, indicadores, séries dos gráficos e totais no conteúdo servido (AC 34–35).
Proof: `npm run e2e -- --grep "@pw024-relatorio-publico"`

Concluída no lote S3.

**C25** - Na exportação CSV existente, o mesmo leitor passa de 65 para 40 minutos após perder Back-end. Os arquivos detalhado e de apontamentos passam de três linhas a duas e a exportação agrupada apresenta o total autorizado. O cliente conserva a política de acesso existente à exportação (AC 35).
Proof: `npm run e2e -- --grep "@pw025-exportacao"`

Concluída no lote S3.

**C26** - O envio agendado a um destinatário externo autorizado aos 5 minutos avulsos resume apenas esses 5 e seu link público mostra 5. Um snapshot anterior que incluía as frentes não pode acrescentar os 25 ou 35 ao conteúdo externo. Conferir os dados do snapshot gerado e a mensagem efetivamente capturada em transporte local (AC 35).
Proof: `npm run e2e -- --grep "@pw026-agendado"`

Concluída no lote S3.

**C27** - Desabilitar o piloto conserva a consulta histórica pela equipe autorizada e mantém a mesma projeção permitida para cada leitor. Repetir a amostra antes/depois em ticket interno, relatório interno, link público, exportação e envio agendado, incluindo a revogação de uma frente (Impact, liberação 2, AC 13, 35).
Proof: `npm run e2e -- --grep "@pw027-desativado"`

Concluída no lote S3.

### S4 · Vincular ticket e apontar horas no cartão

**C28** - No cartão de Trabalho e no Quadro, em desktop e celular, Vincular ou criar ticket está disponível antes de haver horas. O primeiro registro também permite escolher o ticket. A prévia identifica empresa, projeto, frente e título e permite editar a descrição sugerida (AC 17–18).
Proof: `npm run e2e -- --grep "@pw028-previa"`

Concluída no lote S4.

**C29** - Ao criar pelo cartão, o primeiro estado consultável do ticket traz audiência project_internal, cartão, projeto e frente de origem. Testar criação antecipada e durante o primeiro lançamento com um leitor em conexão independente. A descrição corresponde à prévia confirmada, com zero comentários internos ou anexos do cartão copiados e zero publicações para cliente (AC 13, 18).
Proof: `npm run e2e -- --grep "@pw029-nascimento"`

Concluída no lote S4.

**C30** - Para vincular ticket existente, a operação aceita somente ticket da mesma empresa, acessível para apontar e ativo. Testar outra empresa, leitura sem permissão de apontar, arquivado e projeto sem empresa. Cada recusa mantém o vínculo anterior. O projeto sem empresa pode criar ticket interno sem empresa e só vincula o de cliente após associação compatível (AC 19).
Proof: `npm run e2e -- --grep "@pw030-elegibilidade"`

Concluída no lote S4.

**C31** - Salvar 25 minutos em D e 35 em D+1 gera dois IDs de lançamento com data trabalhada e autoria da sessão. Após recarregar, o cartão exibe as duas linhas e 60 minutos. O relatório interno do período retorna os mesmos dois IDs e 60 minutos uma vez (AC 20).
Proof: `npm run e2e -- --grep "@pw031-dois-dias"`

Concluída no lote S4.

**C32** - Com 10 e 20 minutos de cartões diferentes e 5 minutos avulsos no mesmo ticket de suporte, os detalhes dos cartões exibem respectivamente 10 e 20. Cada lançamento de cartão identifica uma origem, projeto, frente na data e audiência project_internal. O avulso continua sem cartão (AC 21, Landing).
Proof: `npm run e2e -- --grep "@pw032-origem-cartao"`

Concluída no lote S4.

**C33** - Reenviar a mesma operação com o mesmo ator e conteúdo devolve o resultado original, inclusive seu ID. Reusar a chave desse ator com conteúdo diferente dá 409 e mantém uma só gravação. Outro ator pode usar o mesmo valor de chave para operação própria. Exercitar vínculo e apontamento (AC 22).
Proof: `npm run e2e -- --grep "@pw033-idempotencia"`

Concluída no lote S4.

**C34** - Duas sessões de execução em conexões independentes confirmam trabalhos distintos de criação e apontamento no mesmo cartão inicialmente sem ticket. Uma barreira sobrepõe as transações. Após os dois retornos de sucesso há um ticket, um vínculo ativo e exatamente dois lançamentos, um por autor (AC 23).
Proof: `npm run e2e -- --grep "@pw034-concorrencia"`

Concluída no lote S4.

**C35** - Uma falha controlada entre criação do ticket e gravação do tempo deixa zero novos tickets, vínculos e horas ao consultar por outra conexão. O formulário conserva data, duração e descrição, exibe o erro e uma nova tentativa confirma uma vez (AC 24).
Proof: `npm run e2e -- --grep "@pw035-rollback"`

Concluída no lote S4.

**C36** - Durações 0, −1 e 1,5 retornam erro de minutos inteiros positivos com formulário aberto e zero gravações. A duração 1 persiste um minuto. Verificar no formulário e no POST direto (AC 25).
Proof: `npm run e2e -- --grep "@pw036-duracao"`

Concluída no lote S4.

**C37** - Uma sessão de execução sem permissão financeira recebe os minutos permitidos em Trabalho, Quadro e respostas do cartão. O conjunto de valores financeiros retornados é vazio para preço, tarifa, custo e margem, inclusive nos dados enviados ao navegador (AC 14).
Proof: `npm run e2e -- --grep "@pw037-sem-financas"`

Concluída no lote S4.

**C38** - Lançar 25 minutos pelo cartão num ticket acompanhado pelo cliente gera zero linhas ou minutos adicionais no histórico externo e zero notificações para esse cliente. A atualização de suporte feita separadamente pelo fluxo usual continua visível a ele (AC 34).
Proof: `npm run e2e -- --grep "@pw038-silencio-cliente"`

Concluída no lote S4.

**C39** - Mover o cartão de Back-end para Implantação com outra equipe cria zero tickets. O primeiro apontamento na frente de destino cria um segundo ticket interno, o seguinte reutiliza esse ticket. Conferir os dois IDs e suas audiências nas sessões de origem e destino e após arquivar o cartão (AC 36).
Proof: `npm run e2e -- --grep "@pw039-transferencia"`

Concluída no lote S4.

**C40** - O POST project-card-ticket devolve vínculo e 200 em sucesso, 400 para entrada inválida, 403 para leitor sem direito de execução, 404 para cartão oculto/inexistente e 409 para chave reutilizada com conteúdo diferente (Surface).
Proof: `npm run e2e -- --grep "@pw040-respostas-ticket"`

Concluída no lote S4.

**C41** - O POST project-card-time devolve 200 com ID e total visível, 400 para entrada inválida, 403 para ação proibida, 404 para cartão oculto/inexistente e 409 por conflito de chave. A operação sempre usa o autor da sessão (Surface).
Proof: `npm run e2e -- --grep "@pw041-respostas-tempo"`

Concluída no lote S4.

**C42** - Ao abrir e enviar o formulário em Trabalho e Quadro, o navegador indica carregamento, desabilita a confirmação em trânsito e só mostra o sucesso após resposta persistida. No erro permite corrigir e reenviar. Fechar devolve o foco ao acionador em desktop e celular (Observable, AC 17, 24–25).
Proof: `npm run e2e -- --grep "@pw042-estado-dialogo"`

Concluída no lote S4.

### S5 · Conclusão, histórico e reconciliação do período

**C43** - No arraste, no seletor móvel e via API, mover à coluna final sem horas do próprio cartão exige uma decisão e mantém a coluna original. Horas avulsas e horas de outro cartão no mesmo ticket não satisfazem a regra. Na tela aparecem Registrar tempo, Concluir com justificativa e Voltar (AC 26).
Proof: `npm run e2e -- --grep "@pw043-conclusao"`

Concluída no lote S5.

**C44** - Concluir com “Duplicada, tratada no cartão original” registra texto, autor e data com zero lançamentos. Texto vazio ou só espaços conserva a tarefa na origem e cria zero justificativas (AC 27).
Proof: `npm run e2e -- --grep "@pw044-justificativa"`

Concluída no lote S5.

**C45** - Com 25 minutos próprios, mover para a coluna configurada is_done conclui uma vez, inclusive após renomeá-la. Uma coluna comum chamada “Concluído” continua ativa. A conclusão deixa os mesmos 25 minutos (AC 28).
Proof: `npm run e2e -- --grep "@pw045-coluna-final"`

Concluída no lote S5.

**C46** - Cancelar pela interface ou falhar ao concluir restaura a coluna de origem depois de recarregar, no arraste e no seletor móvel. Se a conclusão incluía ticket, lançamento ou justificativa, a falha também desfaz os registros da tentativa (AC 24, 29).
Proof: `npm run e2e -- --grep "@pw046-voltar"`

Concluída no lote S5.

**C47** - Partindo de um cartão sem vínculo e sem horas, confirmar 25 minutos e concluir na mesma ação persiste um ticket, um vínculo, um lançamento e a coluna final juntos. Repetir a confirmação após perda da resposta preserva IDs, coluna e total (AC 22, 26, Landing).
Proof: `npm run e2e -- --grep "@pw047-concluir-com-tempo"`

Concluída no lote S5.

**C48** - Uma tarefa própria com prazo de alerta aparece uma vez em Trabalho e nos candidatos a aviso. Concluir a remove de ambos, reabrir a inclui novamente e conserva todas as horas e o histórico anterior (AC 30).
Proof: `npm run e2e -- --grep "@pw048-reabertura"`

Concluída no lote S5.

**C49** - Com 25 minutos registrados, arquivar conserva os 25 nos relatórios autorizados. Excluir definitivamente cartão, coluna, projeto ou ticket que removeria horas ou sua origem é recusado. A confirmação identifica o objeto, e a interface oferece arquivar onde essa operação existe (AC 31).
Proof: `npm run e2e -- --grep "@pw049-protecao-historico"`

Concluída no lote S5.

**C50** - No período com 25 minutos em Back-end e 35 em Implantação, a Geral retorna projeto 60 e frentes 25/35. Somar pela data trabalhada exclui os 5 avulsos, o lançamento do outro projeto e o da véspera. Um lançamento adicional de 7 sem frente eleva o total a 67 e aparece em “Sem frente” (AC 32).
Proof: `npm run e2e -- --grep "@pw050-periodo"`

Concluída no lote S5.

**C51** - O mesmo cartão registra 25 em Back-end e 35 em Implantação. Antes e depois de arquivar, o gestor das duas frentes lê 25/35 e 60 no projeto. Quem só lê Implantação vê 35, inclusive no detalhe do cartão, com zero dados exclusivos de Back-end (AC 33, 35–36).
Proof: `npm run e2e -- --grep "@pw051-frente-historica"`

Concluída no lote S5.

**C52** - Excluir os únicos 25 minutos pela tela do ticket ou pelo ajuste do relatório mantém a conclusão e reduz o período em 25. Em cada caminho ficam zero minutos e um evento interno com IDs do cartão e lançamento, minutos, frente histórica, autor e data. Nenhuma justificativa é acrescentada e só quem lê a origem vê o evento (AC 37).
Proof: `npm run e2e -- --grep "@pw052-exclusao-horas"`

Concluída no lote S5.

**C53** - Uma falha controlada entre registrar a exclusão e remover o lançamento mantém os 25 minutos e zero eventos de exclusão confirmados. A correção exige simultaneamente a permissão de horas do helpdesk e acesso à origem (AC 37, Assumptions, Landing).
Proof: `npm run e2e -- --grep "@pw053-falha-exclusao"`

Concluída no lote S5.

**C54** - O POST project-card-move devolve 200 em movimento confirmado, 400 para entrada inválida, 403 para leitor sem direito de executar, 404 para cartão oculto/inexistente e 409 quando faltam horas ou justificativa para concluir. Conferir coluna e ordem persistidas (Surface, AC 26–29).
Proof: `npm run e2e -- --grep "@pw054-respostas-mover"`

Concluída no lote S5.

**C55** - Em ações JSON de vínculo, apontamento e movimento e nos formulários de projeto, entregas, membros, impedimentos e documentos, zero alterações são possíveis sem POST com sessão autorizada e CSRF válido. Exercitar cada família pelo roteador ou formulário de produção e conferir o estado no banco isolado (Surface).
Proof: `npm run e2e -- --grep "@pw055-escritas-web"`

Concluída no lote S5.

**C56** - No mesmo projeto com duas frentes e “Homologar integração”, a coordenação encontra entrega, data, credencial pendente e responsável pela cobrança. O agente encontra a sexta tarefa em Trabalho, registra 25 e conclui. A coordenação lê os mesmos 25 no período. Executar o percurso integrado de ponta a ponta (aceite conjunto).
Proof: `npm run e2e -- --grep "@pw056-percurso"`

Concluída no lote S5.

## Coverage

Cada membro da tabela aponta para sua prova prevista. A execução e a localização das asserções serão registradas em `verification.md`.

| Conjunto (tamanho) | Membro e prova | Unproven |
| --- | --- | --- |
| GET index.php?page=project — respostas (2) | 200 C8 · 302 C8 | - |
| GET project-my-cards — respostas (3) | 200 C20 · 400 C20 · 403 C20 | - |
| GET project-card-detail — respostas (3) | 200 C8 · 403 C8 · 404 C8 | - |
| POST project-card-ticket — respostas (5) | 200 C40 · 400 C40 · 403 C40 · 404 C40 · 409 C40 | - |
| POST project-card-time — respostas (5) | 200 C41 · 400 C41 · 403 C41 · 404 C41 · 409 C41 | - |
| POST project-card-move — respostas (5) | 200 C54 · 400 C54 · 403 C54 · 404 C54 · 409 C54 | - |
| Decisões de Landing (7) | identidade C1 · papéis e privacidade C3/C5/C21/C29 · entrega e conclusão C11/C12/C45 · vínculo ativo e vínculos anteriores C34/C39 · origem e audiência das horas C32/C51 · histórico da exclusão C52/C53 · confirmação única C33/C34/C35/C47 | - |
| Entidades e relações (15) | empresa C1/C10 · projeto/quadro C1 · frente C5/C9 · entrega C9/C11 · cartão C9/C19 · impedimento C15/C16 · membro e papel local C3/C5 · membro da frente C5/C6 · documento C7/C17 · anexo de cartão C1/C7 · vínculo atual/anterior C34/C39 · ticket C21/C29 · apontamento C31/C32 · justificativa C44 · evento de exclusão C52 | - |
| Entrada do schema (3) | instalação nova C2 · upgrade C1/C2 · inicializador em instalação existente C2 | - |
| Atores (7) | viewer C3/C4 · contributor C4/C37 · manager C3/C4 · admin C3/C5 · membro automático por empresa C5 · agente fora de escopo C6/C21 · cliente C8/C21/C22 | - |
| Escopo e mudança de associação (4) | comum sem frente C9/C18/C50 · shared C5 · restricted C5/C7 · origem histórica C39/C51/C52 | - |
| Entregas (5) | open vencida C11 · open futura C11 · delivered C11/C14 · empate C12 · nenhuma aberta C13 | - |
| Impedimentos (4) | ativo na próxima C15/C16 · ativo em outra C16 · restrito C16 · resolvido C16 | - |
| Revogação de frente (7) | Trabalho C6 · Geral C6 · Quadro C6 · busca C6 · feed C6 · notificações pendentes C6 · acesso direto C7/C8 | - |
| Ticket interno por audiência (6) | detalhe C21 · lista C21 · busca C21 · compartilhamento C21 · relatório C21 · notificação C21 | - |
| Documentação (5) | link comum C17 · arquivo comum C7/C17 · link restrito C17 · arquivo restrito C7/C17 · anexo existente do cartão C1/C7 | - |
| Ações administrativas (5) | projeto C3/C55 · entregas C4/C14/C55 · membros e frentes C4/C5/C55 · impedimentos C4/C15/C16/C55 · documentos C4/C17/C55 | - |
| Seleção de ticket (7) | criar antes C28/C29 · criar ao lançar C28/C29 · existente compatível C30/C32 · outra empresa C30 · permissão insuficiente C30 · arquivado C30 · projeto sem empresa C30 | - |
| Duração em minutos (5) | zero C36 · negativa C36 · fracionária C36 · um C36 · 25 e 35 em datas distintas C31 | - |
| Superfícies do detalhe (4) | Trabalho desktop C19/C28/C42 · Quadro desktop C28/C42 · Trabalho celular C28/C42 · Quadro celular C28/C42 | - |
| Confirmação (5) | sucesso C31 · resposta perdida C33 · conteúdo divergente C33 · simultânea C34 · falha transacional C35/C46/C53 | - |
| Movimento e estado (9) | arraste C43/C46 · seletor móvel C43/C46 · API C43/C54 · concluir com horas C45/C47 · concluir com justificativa C44 · voltar C46 · reabrir C48 · arquivar C49 · excluir últimas horas C52 | - |
| Exclusão que destruiria origem (4) | cartão C49 · coluna C49 · projeto C49 · ticket C49 | - |
| Leitores dos lançamentos (7) | cartão C31/C32/C51 · resumo do ticket C22 · Geral C50/C51 · relatório interno C23/C31 · link público C24 · CSV C25 · envio agendado C26 | - |
| Cálculos e mensagens (7) | linhas C23/C24 · indicadores C23/C24 · gráficos C23/C24 · totais C23/C24 · histórico externo C38 · avisos externos C38 · snapshot e e-mail C26 | - |
| Metadados financeiros (4) | preço C37 · tarifa C37 · custo C37 · margem C37 | - |
| Exclusão autorizada de apontamento (2) | tela do ticket C52 · ajuste em relatório C52 | - |
| Implantação (3) | quadro legado desativado C1/C2 · piloto habilitado C2/C56 · piloto desativado após apontamento C27 | - |
| Modos de exportação existentes (3) | detalhado C25 · apontamentos C25 · resumo por empresa C25 | - |

## Swept

- validation: C9, C20, C30, C36, C40, C41, C44, C54.
- failure modes: C8, C35, C42, C46, C53.
- idempotency: C1, C2, C33, C39, C47.
- authorization: C3–C8, C21–C27, C30, C37–C41, C51–C55.
- concurrency: C15, C33, C34, C47.
- data lifecycle: C1, C2, C27, C32, C39, C48–C53.
- dependency failure: C35, C46, C53.
- state transitions: C14–C16, C39, C43–C49, C52.
- observability: C15, C16, C31, C42, C44, C52, C56.

## Aceite com a equipe

A INOVV escolhe o projeto e os participantes antes da liberação do piloto. Com duas frentes e a entrega “Homologar integração”, iniciar o cronômetro quando Projetos estiver visível. Registrar as quatro respostas da coordenação (entrega, data, impedimento e responsável pela ação), o tempo e qualquer ajuda. O alvo é quatro acertos em até 60 segundos sem ajuda. Em seguida, registrar se o agente encontra sua sexta tarefa em Trabalho, aponta 25 minutos e conclui, e se a coordenação confere os mesmos 25 no período. C56 cobre o percurso no software. A duração e as respostas das pessoas exigem observação no piloto.

## Handoff

Base da feature: `c50661ed59526c1156bd881baa982d625a509c63`. O limite padrão da skill é 150.000 tokens por executor. A estimativa abaixo divide os bytes dos arquivos existentes de cada grupo por quatro, com arredondamento para cima. As linhas contam arquivos compartilhados em cada grupo que os utiliza. O total de um executor conta cada caminho uma única vez. Novos testes e arquivos futuros ainda não têm tamanho medido.

| Grupo | Verificações | Arquivos existentes | Bytes | Tokens estimados |
| --- | --- | ---: | ---: | ---: |
| S1 · Habilitação e acesso ao projeto | C1–C9 | 19 | 325.221 | 81.306 |
| S2 · Entregas, impedimentos e tarefas pessoais | C10–C20 | 17 | 516.599 | 129.150 |
| S3 · Quem pode ler tickets e relatórios | C21–C27 | 17 | 471.493 | 117.874 |
| S4 · Vincular ticket e apontar horas no cartão | C28–C42 | 11 | 478.357 | 119.590 |
| S5 · Conclusão, histórico e reconciliação do período | C43–C56 | 15 | 581.353 | 145.339 |
| **Total sem repetição** | C1–C56 | **47** | **1.247.765** | **311.942** |

Cada par consecutivo também ultrapassa o limite, já descontados os caminhos repetidos (S1+S2 = 191.630, S2+S3 = 247.023, S3+S4 = 220.655, S4+S5 = 154.559 tokens). O corte proposto é após C9, C20, C27 e C42, com cinco lotes sequenciais. Cada passagem exige as provas do lote aprovadas e o diff dos commits disponíveis para o próximo executor.

**Mecanismo escolhido pela INOVV em 01/12/2026.** Cinco lotes sequenciais. Cada executor entrega seu lote com as provas aprovadas antes de o próximo começar. A verificação independente considera os cinco lotes juntos.

- S1 concluiu C1–C9. Os nove seletores passaram no ambiente descartável. C1 também restaurou o esquema anterior completo antes de executar a atualização duas vezes.
- A INOVV manteve o mecanismo e os critérios aprovados durante o lote.
- O próximo lote começa em C10. Os formulários de frente, entrega, documentação, impedimento e associação de cartão já exercitam a matriz de acesso.

- S2 concluiu C10–C20. As vinte provas de S1 e S2 passaram juntas. O próximo lote começa em C21.
- A INOVV manteve os critérios e a sequência. A carteira abre na lista ativa e oferece acesso aos arquivados. O detalhe das tarefas do piloto abre em Trabalho e devolve o foco ao item.
- Na prova C19, o seletor de tipo do campo foi substituído pelo rótulo acessível porque o calendário instalado muda o tipo do controle. A prova exige que o campo de prazo esteja visível e vazio na sexta tarefa. No PowerShell, o executável Node do Playwright aceita o seletor agrupado sem o `cmd.exe` interpretar a barra vertical.
- O teste suplementar `tests/work-queues-test.php` falha na asserção de enriquecimento de minutos da fila de cliente. O mesmo comando sobre uma cópia de `c50661e` apresentou a mesma falha. A fila e o teste permanecem idênticos à base.

- S3 concluiu C21–C27. Os sete seletores passaram com sessões distintas sobre MariaDB. O cliente leu 5 minutos no ticket, no relatório público e no e-mail capturado. A equipe passou de 65 para 40 minutos após a revogação. O comportamento persistiu com o piloto desativado.
- S4 começa em C28. As tabelas `tickets` e `ticket_time_entries` já recebem `audience`, `project_card_id`, `project_id` e `front_id_at_entry`. Na primeira inserção de um ticket ou lançamento interno, gravar `project_internal` e os três IDs correspondentes, admitindo frente nula. O ticket comum e seus registros avulsos continuam com `support`. Para períodos internos, `started_at` representa a data trabalhada. O vínculo ativo, as confirmações idempotentes e as escritas pertencem a S4.
- Nenhuma decisão funcional mudou. O e-mail programado recalcula sua projeção externa ao enviar e o snapshot do cron usa essa mesma audiência. Os modos CSV detalhado, apontamentos e resumo voltaram a selecionar as próprias colunas. O contrato de filas registrado em S2 voltou a passar e C22 também confere o total real da fila por leitor.

- S4 concluiu C28–C42. Os 22 cenários do lote e os 27 cenários de regressão de S1–S3 passaram no MariaDB descartável. As provas de interface exercitaram Trabalho e Quadro em duas larguras. Uma falha entre criar o ticket e inserir a hora deixou zero registros e preservou a data, os minutos e a descrição. Duas confirmações concorrentes resultaram em um ticket, um vínculo e dois lançamentos.
- S5 começa em C43. A confirmação de S4 em `project-card-time.php` prepara o esquema antes da transação, bloqueia projeto e cartão nessa ordem, registra o conteúdo e o resultado por ator e chama `add_manual_time_entry` com a origem histórica. A conclusão com tempo em S5 precisa entrar na mesma confirmação e no mesmo commit de banco. O replay revalida o acesso às frentes que contribuíram para o resultado original.
- Os critérios aprovados foram mantidos. A seleção de ticket de suporte usa o ID. Ao mudar a frente de um ticket interno, o próximo apontamento cria um ticket com a nova origem para que alterações futuras de membros preservem a audiência de cada frente. O campo de data do formulário usa o controle nativo, que aceita digitação em desktop e celular.

- S5 concluiu C43–C56. Os 18 cenários passaram em MariaDB e Chromium locais. A mesma confirmação enviada por duas sessões do agente gravou um ticket, um vínculo, um lançamento e uma conclusão. No navegador, repetir depois de perder a resposta devolveu os mesmos IDs.
- Pelo ticket e pelo relatório, a exclusão dos únicos 25 minutos conservou a tarefa concluída e registrou um evento visível à frente de origem. A falha induzida após inserir o evento preservou as horas e desfez o evento. O percurso da sexta tarefa terminou com os mesmos 25 minutos na Geral.
- A confirmação da conclusão utiliza a transação do apontamento de S4. O histórico de conclusão, reabertura e exclusão usa a tabela `project_card_history`. O seletor de movimento aparece com ponteiro de toque ou largura até 767 px. Na prova de resposta perdida, o navegador captura o JSON do reenvio antes de recarregar o Quadro para permitir a comparação integral.
- As 49 regressões de C1–C42 passaram após nova instalação local. A verificação independente tem como base `c50661ed59526c1156bd881baa982d625a509c63` e abrange os 56 critérios nos cinco lotes. O teste com pessoas permanece para o piloto.
- Os 23 contratos suplementares de projetos, tickets, relatórios, Trabalho e idioma passaram. O contrato de inventário monolítico falha tanto neste lote como na base `c50661e`: `pages/admin/users.php` tem 2.803 linhas e o limite do contrato é 2.450.

### Correções após a primeira verificação independente

- C30 agora passa pela gestão da Geral. O gestor associa uma empresa ativa a um projeto sem empresa. A tela lista as empresas que ele pode usar. O teste comprova a recusa de outra empresa e de uma tentativa do executor, e preserva o ticket interno anterior sem empresa.
- C48 confere as contagens exibidas em Trabalho com a busca aberta, após concluir no detalhe e após reabrir pelo seletor do Quadro. C6 também confere os totais de Trabalho e da coluna, além do documento na URL salva da frente antes e depois da revogação.
- C4 exercita as alterações persistidas de cartão, comentário, checklist, anexo, coluna, membro, impedimento, entrega, frente e projeto para os três papéis. C28 compara os quatro campos delimitados da prévia. C37 verifica tarifas, valores calculados de custo, faturamento e lucro, campos do JSON e conteúdo das duas telas.
- C39 consulta as duas sessões com o cartão arquivado enquanto o piloto continua habilitado. C49 abre as quatro confirmações de exclusão e as opções de arquivo disponíveis. C51 consulta o período com um gestor local. C53 registra em uma tabela descartável de teste a passagem pelo gatilho após a auditoria, mesmo quando a transação do produto é desfeita. C56 começa na carteira e abre o projeto pelo item visível.
- A regressão completa executou os 70 cenários de C1–C56 com sucesso em 6,7 minutos. Os 14 contratos PHP pertinentes também passaram. O ambiente local foi encerrado ao fim da bateria.

<details>
<summary>Base de medição por grupo</summary>

Tamanhos medidos na cópia de trabalho por `(Get-Item -LiteralPath $arquivo).Length`. Os caminhos documentam a estimativa e podem mudar durante a implementação.

- **S1** · `includes/schema.sql`, `upgrade.php`, `includes/modules/projects/project-schema.php`, `includes/modules/bootstrap.php`, `includes/modules/projects/project-permissions.php`, `includes/modules/projects/project-boards.php`, `includes/modules/projects/project-cards.php`, `includes/modules/projects/project-lists.php`, `includes/api/project-handler.php`, `includes/api/upload-handler.php`, `attachment.php`, `includes/upload-functions.php`, `includes/modules/search/global-search.php`, `includes/modules/app/app-feed.php`, `includes/notification-functions.php`, `includes/modules/notifications/notification-policy.php`, `pages/project.php`, `pages/projects.php`, `docs/PROJECTS_MODULE.md`.
- **S2** · `includes/lang/en.php`, `includes/lang/pt.php`, `includes/components/project-board-surface.php`, `includes/components/project-card-detail.php`, `includes/components/project-card-composer.php`, `assets/js/project-board.js`, `assets/js/project-card-detail.js`, `pages/projects.php`, `pages/project.php`, `pages/work.php`, `includes/api/router.php`, `includes/api/project-handler.php`, `includes/modules/projects/project-boards.php`, `includes/modules/projects/project-cards.php`, `includes/modules/projects/project-permissions.php`, `package.json`, `docs/MONOLITH_EXIT_INVENTORY.md`.
- **S3** · `includes/user-functions.php`, `includes/ticket-query-functions.php`, `includes/ticket-crud-functions.php`, `includes/ticket-share-functions.php`, `includes/ticket-time-functions.php`, `includes/modules/search/global-search.php`, `includes/notification-functions.php`, `pages/ticket-share.php`, `pages/tickets.php`, `pages/ticket-detail.php`, `includes/modules/work/time-activity-summary.php`, `includes/modules/reports/report-query.php`, `includes/modules/reports/report-totals.php`, `includes/modules/reports/report-export.php`, `includes/report-functions.php`, `pages/report-public.php`, `pages/report-share.php`.
- **S4** · `includes/api/router.php`, `includes/api/project-handler.php`, `includes/modules/projects/project-cards.php`, `includes/modules/projects/project-permissions.php`, `includes/ticket-crud-functions.php`, `includes/ticket-time-functions.php`, `includes/components/project-card-detail.php`, `assets/js/project-card-detail.js`, `includes/lang/en.php`, `includes/lang/pt.php`, `pages/work.php`.
- **S5** · `includes/api/project-handler.php`, `includes/api/ticket-handler.php`, `includes/modules/projects/project-cards.php`, `includes/modules/projects/project-lists.php`, `includes/modules/projects/project-boards.php`, `includes/modules/reports/report-adjustments.php`, `includes/ticket-crud-functions.php`, `includes/ticket-time-functions.php`, `includes/components/project-board-surface.php`, `includes/components/project-card-detail.php`, `assets/js/project-board.js`, `assets/js/project-card-detail.js`, `pages/project.php`, `includes/lang/en.php`, `includes/lang/pt.php`.

</details>
