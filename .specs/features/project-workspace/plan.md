# Projetos no Inovv Desk · da próxima entrega às horas trabalhadas

**Plano aprovado pela INOVV em 01/12/2026 · primeira versão para uso interno.** Na reunião de 25/11, a equipe definiu que a organização interna vem primeiro. Em 01/12, a INOVV confirmou que concluir uma tarefa sem horas exige um lançamento ou uma justificativa curta, e que um ticket criado pelo cartão para apontamento só pode ser visto pela equipe interna com acesso ao projeto.

A INOVV confirmou também que cada lançamento conserva a frente em que foi feito e continua interno mesmo quando o ticket já é acompanhado pelo cliente. Uma atualização ao cliente é uma ação separada da equipe.

Se o cartão mudar para outra frente com uma equipe diferente, o ticket interno anterior permanece na frente de origem. O próximo apontamento usa um novo ticket interno na frente de destino. Se alguém excluir o único lançamento após concluir a tarefa, ela permanece concluída apenas com o histórico da exclusão.

## Problem

Quem coordena consegue abrir um quadro e ver cartões com prazos, mas precisa interpretar as colunas e conversar com a equipe para descobrir qual entrega foi combinada, o que a impede e quem deve agir. Um prazo de tarefa pode vencer amanhã sem representar a próxima entrega ao cliente.

Quem executa vê até cinco tarefas em **Trabalho → Meus cartões**. O link de cada item abre o quadro inteiro. Para registrar horas, a pessoa precisa reencontrar a tarefa e entrar no fluxo de tickets. Hoje o registro de tempo exige um ticket, e a documentação de Projetos proíbe expressamente o vínculo entre cartão e ticket.

**Piloto proposto.** Usar um projeto real, com duas frentes e uma entrega combinada. A coordenação deve conseguir dizer em até 60 segundos o que será entregue, quando, qual o impedimento e quem tem a próxima ação. Um agente deve conseguir encontrar sua sexta tarefa, lançar 25 minutos e confirmar o total na mesma tela. São metas de aceite do piloto. A reunião não mediu o tempo atual.

## Shape

Projetos mantém cartões e entregas. O serviço de tempo do helpdesk registra cada apontamento uma vez. As regras de busca, ordenação, autorização, conclusão e soma ficam na camada PHP que atende páginas, APIs e relatórios e pode ser testada sem navegador.

```mermaid
sequenceDiagram
    actor Pessoa
    participant P as Projetos
    participant T as Tickets e horas
    participant R as Relatórios
    Pessoa->>P: 1. Abrir Geral ou encontrar a tarefa em Trabalho
    P-->>Pessoa: 2. Mostrar entrega e impedimento ou abrir o cartão autorizado
    Pessoa->>P: 3. Confirmar tempo ou concluir com justificativa
    alt Com apontamento
        P->>T: 4. Gravar vínculo, origem e minutos internos na transação
        T-->>P: 5. Confirmar lançamento e conclusão se solicitada
    else Só justificativa
        P->>P: 5. Gravar a justificativa e a conclusão juntas
    end
    P-->>Pessoa: 6. Atualizar o cartão na tela de origem
    Pessoa->>R: 7. Consultar período
    R-->>Pessoa: 8. Somar somente os lançamentos autorizados
```

### Flow

O fluxo aproveita o quadro e o detalhe do cartão que a equipe já usa, a lista pessoal de Trabalho e o registro de horas que alimenta os relatórios do helpdesk.

**Para quem coordena**

1. Em **Projetos**, a coordenação escolhe a empresa e o projeto. O item já mostra próxima entrega, data e impedimentos daquela entrega visíveis à pessoa.
2. Na aba **Geral**, a coordenação registra objetivo, responsável pelo projeto e entregas. Cada entrega tem nome, data e responsável. No **Quadro**, a equipe associa cartões a uma entrega e, quando fizer sentido, a uma frente, como Back-end ou Implantação.
3. Quem encontra um impedimento marca **Aguardando**, explica o motivo e identifica de quem depende a ação. A aba Geral destaca os cartões impedidos da próxima entrega. Ao resolver, o cartão sai da lista de impedimentos ativos.
4. A documentação comum fica na Geral. Materiais de uma frente ficam junto à frente, com a mesma audiência. Na Geral, a coordenação também consulta as horas registradas no projeto e por frente para o período escolhido.

**Para quem executa**

1. Em **Trabalho → Meus cartões**, a pessoa vê as próprias tarefas abertas, identifica projeto, frente e prazo e abre o detalhe ali mesmo. Pode ver todas quando a tarefa não estiver entre as cinco primeiras. No quadro, o mesmo detalhe oferece as mesmas ações.
2. No cartão, **Vincular ou criar ticket** fica disponível desde o início. Em **Registrar tempo**, quem ainda não escolheu ticket pode fazer isso durante o primeiro lançamento. Um ticket existente exige acesso para apontar nele e compatibilidade de empresa. Se a troca de frente mudou a equipe autorizada e o vínculo anterior era com um ticket interno, o próximo lançamento cria um novo ticket interno na frente atual. Na criação, o formulário já traz empresa, projeto, frente e título da tarefa, além de uma prévia editável da descrição de trabalho.
3. A pessoa informa data e duração, confirma uma vez e vê o lançamento e o total atualizado. Se trabalhar 25 minutos hoje e 35 amanhã, o cartão mostrará 1 hora e o relatório de horas contabilizará os mesmos dois registros.
4. Ao mover para uma coluna final, o sistema considera os lançamentos daquele cartão. Se faltarem horas, a própria tela oferece **Registrar tempo**, **Concluir com justificativa** ou **Voltar**. Quem escolher voltar encontra a tarefa na coluna de origem.

### Impact · Changes underneath

| Frente | Mudança para a equipe e para os dados atuais |
| --- | --- |
| Projeto e empresa | Cada quadro atual passa a representar um projeto com Geral e Quadro. Conserva identificador, URL, colunas, cartões, membros e anexos. Quadros sem empresa ficam no grupo **Sem empresa**. Seus responsáveis podem associar uma empresa antes de vincular um ticket de cliente. |
| Entrega e tarefa | A entrega é um compromisso do projeto. Vários cartões podem contribuir para ela, cada um com seu prazo. A próxima entrega é calculada entre entregas abertas, inclusive vencidas. |
| Frente e acesso | Uma frente agrupa trabalho dentro do mesmo projeto. Pode ser compartilhada ou restrita a membros internos indicados. O filtro por frente organiza o quadro. A autorização também é aplicada no servidor para lista, busca, contagem, arquivos e acesso direto. |
| Conclusão e arquivamento | Hoje consultas pessoais e alertas usam arquivamento para excluir itens. Nas áreas habilitadas passam a considerar também se o cartão está em uma coluna final configurada. Arquivar continua sendo uma ação distinta de concluir. |
| Tickets, horas e relatórios | O cartão continua dono da tarefa e o ticket registra tempo. A integração proposta altera a proibição de vínculo em `docs/PROJECTS_MODULE.md`. A audiência de cada lançamento precisa ser aplicada antes dos cálculos em tickets, relatórios internos, exportações, páginas públicas e envios agendados. Esses leitores já existem, inclusive fora da nova interface web. |
| Implantação | Habilitação por projeto. Ao preparar um existente, o administrador revisa empresa, gestor, papéis, membros e coluna final. O acesso por empresa hoje pode gerar uma linha de membro automaticamente, portanto o administrador escolhe explicitamente os participantes das frentes restritas. A migração cria zero entregas, tickets e horas retroativas. Se o piloto for desativado, os apontamentos permanecem consultáveis por quem tem direito, e a proteção dos tickets internos continua em vigor. |

### Quem pode fazer o quê no projeto habilitado

| Acesso | Visibilidade e ações |
| --- | --- |
| Acompanhar | Lê Geral, entregas, quadro e documentos do seu escopo. A permissão de consultar projetos da empresa concede este nível por padrão, depois da habilitação. |
| Executar | Inclui acompanhar. Pode criar e atualizar tarefas nas frentes autorizadas, registrar ou resolver impedimentos, lançar as próprias horas e concluir tarefas. |
| Gerenciar | Inclui executar. Define objetivo, entregas, frentes, documentos comuns, coluna final e papéis por pessoa dentro do projeto. Vê as frentes que gerencia. O administrador global conserva a gestão de todos os projetos. |
| Cliente | A V1 é interna. Clientes continuam usando os tickets aos quais já têm acesso. Um vínculo com um cartão não dá ao cliente acesso ao projeto. |

O papel é atribuído à pessoa **naquele projeto**. Um consultor pode gerenciar uma implantação e acompanhar outra. Custos, preços, margens e tarifas exigem a permissão financeira aplicável no helpdesk. A simples atribuição de um papel em Projetos não concede essa permissão.

### Relations

- Uma empresa reúne vários projetos. Um projeto pode começar sem empresa. Um projeto tem um quadro operacional e pode ter várias frentes e entregas.
- Cada cartão pertence a um projeto, com até uma frente e até uma entrega desse projeto. Cartões sem frente ficam no trabalho comum. Cada cartão pode ter um único impedimento ativo, com motivo, responsável pela próxima ação e data de início. O histórico guarda resolução, autor e data.
- Uma entrega pertence a um projeto. Seu título, data e responsável são comuns aos participantes do projeto. Cartões, arquivos e impedimentos restritos que contribuem para a entrega continuam sujeitos ao acesso da frente.
- Um membro interno tem um papel por projeto. Uma frente restrita tem sua própria lista de membros. Um documento pertence ao projeto inteiro ou a uma frente. Os anexos de cartão existentes continuam vinculados ao cartão.
- Cada cartão tem no máximo um ticket de apontamento ativo e pode acumular vínculos anteriores. Vários cartões da mesma empresa podem compartilhar um ticket de suporte existente. Cada ticket interno criado por um cartão pertence àquele cartão e à frente em que foi criado. A equipe anterior continua consultando seu próprio histórico segundo a autorização vigente.
- Cada apontamento pertence a um ticket e pode identificar um único cartão de origem. Um apontamento feito pelo cartão guarda o projeto, a frente na data do lançamento (inclusive “Sem frente”) e a audiência interna. Apontamentos históricos feitos diretamente no ticket continuam sem cartão. Uma justificativa pertence à conclusão da tarefa e guarda autor, data e texto.

```mermaid
erDiagram
    EMPRESA o|--o{ PROJETO : agrupa
    PROJETO ||--o{ FRENTE : organiza
    PROJETO ||--o{ ENTREGA : planeja
    PROJETO ||--o{ CARTAO : inclui
    ENTREGA o|--o{ CARTAO : reune
    FRENTE o|--o{ CARTAO : atual
    CARTAO ||--o{ IMPEDIMENTO : registra
    CARTAO ||--o{ JUSTIFICATIVA : documenta
    TICKET o|--o{ CARTAO : vinculo_ativo
    TICKET ||--o{ APONTAMENTO : contabiliza
    CARTAO o|--o{ APONTAMENTO : origem
    FRENTE o|--o{ APONTAMENTO : frente_ao_lancar
```

New: entregas, frentes, documentos por escopo, papéis locais, impedimentos, justificativas, vínculo ativo do cartão e origem de cada apontamento. Um cartão tem até um vínculo ativo. Cada apontamento tem uma única origem para o cálculo de horas.

```mermaid
stateDiagram-v2
    Aberta --> Concluida : Entrar na coluna final com horas ou justificativa
    Concluida --> Aberta : Mover para uma coluna ativa
    Concluida --> Concluida : Excluir o último apontamento e registrar a exclusão
```

“Aguardando” descreve um impedimento, e arquivar controla a exibição. Ambos são independentes da transição da coluna.

## Surface

Proposta de interface web da V1. As ações JSON seguem o roteador atual, em `index.php?page=api&action=…`. Consultas e escritas revalidam a sessão e o escopo. A API pública e os aplicativos nativos ficam fora desta primeira entrega.

| Rota ou ação proposta | Entrada | Saída | Status de domínio para sessão autenticada | Who |
| --- | --- | --- | --- | --- |
| GET `index.php?page=project` | `board_id`, aba Geral ou Quadro | HTML com o projeto autorizado | 200, 302 | Equipe com leitura do projeto. Demais pessoas seguem o redirecionamento existente. |
| GET `project-my-cards` | página e filtro de texto opcionais | itens visíveis, total, próxima página | 200, 400, 403 | Equipe interna, limitada às próprias atribuições visíveis. |
| GET `project-card-detail` | cartão | detalhe, ações permitidas e minutos visíveis do cartão | 200, 403, 404 | Equipe com leitura do cartão e da frente. |
| POST `project-card-ticket` | cartão, criar ou vincular, ticket quando existente, chave da operação | vínculo confirmado | 200, 400, 403, 404, 409 | Execução ou gestão no cartão. Um vínculo existente também exige permissão de apontar no ticket. |
| POST `project-card-time` | cartão, data, minutos, escolha de ticket se necessária, chave da operação | ID do lançamento e total visível no cartão | 200, 400, 403, 404, 409 | Execução ou gestão no cartão e autorização de apontar no ticket, sempre em nome próprio. |
| POST `project-card-move` | cartão, destino, ordem e justificativa ou apontamento quando necessário | movimento confirmado ou motivo que exige ação | 200, 400, 403, 404, 409 | Execução ou gestão no cartão, com acesso ao destino. |

As operações administrativas de projeto, entregas, membros, impedimentos e documentos são formulários internos. Seguem os mesmos limites de acesso, validação e recuperação abaixo.

## Landing

| Decisão persistente proposta | Forma a preservar | Alternativa considerada e motivo |
| --- | --- | --- |
| Identidade do projeto | O identificador do projeto é `project_boards.id`. Todos os vínculos de frente, entrega e cartão pertencem ao mesmo projeto. | Recriar os quadros como novos projetos quebraria URLs e exigiria reconciliar os cartões existentes. |
| Papéis e privacidade | Por pessoa e projeto, um papel entre `viewer`, `contributor` e `manager`. Cada frente é `shared` ou `restricted`. O sistema grava a audiência `project_internal` e o escopo de origem do ticket antes de qualquer publicação ou notificação. | O papel global de agente não distingue dois projetos. Um comentário interno não protege o título nem o acesso ao ticket por empresa. |
| Entrega e conclusão | Entrega `open` ou `delivered` e coluna com marca explícita `is_done`. A ordem da próxima entrega é data crescente e, em empate, identificador crescente. | Usar o prazo do cartão ou o texto “Concluído” torna o resultado dependente de qual tarefa venceu ou de como a equipe traduziu a coluna. |
| Origem das horas | Um vínculo ativo por cartão. O vínculo anterior guarda seu ticket interno na frente de origem. A audiência daquele ticket é definida pelo acesso vigente àquela frente, inclusive após arquivamento ou troca de frente do cartão. | Somar todo o ticket a cada cartão mistura trabalho de tarefas diferentes. Copiar lançamentos para outra tabela cria dois históricos financeiros. |
| História e audiência do apontamento | Cada lançamento do cartão preserva `project_id`, `front_id_at_entry` e `audience=project_internal`. A leitura exige acesso atual ao projeto e à frente histórica, também em totais. | Recalcular a frente a partir do cartão transfere horas já trabalhadas entre equipes. Herdar a audiência do ticket de suporte expõe dados internos ao cliente. |
| Representação da origem em tickets e horas | Em `tickets` e `ticket_time_entries`, `project_card_id`, `project_id` e `front_id_at_entry` registram a origem. Os registros comuns usam `audience=support` e origem nula. Escritas de cartão usam `audience=project_internal` e gravam os IDs na própria inserção. A frente pode ser nula. | Uma tabela de classificação preenchida depois da inserção abriria uma janela de visibilidade em tickets e lançamentos. |
| Histórico de exclusão | Antes de remover um lançamento, registrar na mesma transação a referência do cartão e do lançamento, minutos retirados, frente de origem, autor da exclusão e data. O evento tem a audiência interna da origem e contribui com zero minutos para os totais. | Uma exclusão sem registro deixaria uma tarefa concluída com zero horas e sem explicação para a equipe. |
| Confirmação única | Chave única por `(actor_id, operation_id)` com conteúdo e resultado da operação. Transação única para vínculo, lançamento e, se solicitado, conclusão. Uma criação simultânea converge no vínculo único do cartão. | Bloquear o botão no navegador não cobre reenvio após perda de conexão nem dois agentes trabalhando ao mesmo tempo. |
| Persistência do vínculo e da confirmação | `project_card_ticket_links` guarda início e fim do vínculo. Uma chave única em cartão e posição ativa permite históricos encerrados. `project_card_operations` conserva a chave do ator, o hash do conteúdo e o resultado confirmado. A transação bloqueia o cartão antes de escolher o ticket. | Guardar somente o ticket atual no cartão perderia as substituições. Consultar e depois inserir sem bloquear permitiria criar dois tickets no primeiro apontamento. |
| Histórico do cartão | `project_card_history` registra conclusão, reabertura e exclusão com autor, data e frente no momento do evento. A exclusão conserva o ID original do lançamento e os minutos removidos. | Guardar só o estado atual do cartão perderia as justificativas e a sequência de reaberturas. |

## Criteria

As palavras WHEN, IF, WHILE, THEN e SHALL identificam condição e resultado verificável. A ordem abaixo também indica como demonstrar cada entrega da V1.

### 1 · A coordenação encontra a próxima entrega

**Acceptance Criteria**

1. WHEN a coordenação abre Projetos, a lista SHALL agrupar projetos ativos pela empresa autorizada, com um grupo “Sem empresa” para os demais visíveis.
2. WHEN um projeto tem uma entrega aberta vencida, outra para amanhã e uma já entregue, a Geral e a lista SHALL destacar a vencida com nome, data e responsável.
3. WHEN duas entregas abertas têm a mesma data, a Geral SHALL destacar a de menor identificador.
4. IF o projeto não possui entrega aberta, a Geral SHALL mostrar “Nenhuma entrega planejada”, com ação para cadastrar a primeira para quem gerencia.
5. WHEN a coordenação marca uma entrega como entregue, a Geral SHALL passar à próxima entrega aberta mesmo que o quadro contenha cartões sem entrega associada.
6. WHEN alguém marca “Aguardando”, o cartão SHALL exibir motivo, de quem depende a próxima ação e desde quando, mantendo a coluna de trabalho.
7. WHILE um impedimento visível está ativo em um cartão da próxima entrega, a Geral SHALL mostrá-lo junto dessa entrega, com acesso ao cartão. Os demais impedimentos visíveis ficam na lista do projeto.
8. WHEN a equipe resolve o impedimento, a Geral SHALL retirá-lo dos ativos e o cartão SHALL conservar quem resolveu e quando.
9. WHEN um integrante abre a Geral, a página SHALL mostrar objetivo, responsável pelo projeto e documentos comuns. Os documentos de uma frente restrita são consultados no escopo dessa frente.

**Aceite da coordenação.** Preparar duas frentes, uma entrega aberta “Homologar integração”, uma data combinada e um cartão aguardando a credencial do cliente, com uma pessoa identificada para cobrá-la. Iniciar o cronômetro quando Projetos estiver visível. Parar quando a coordenação disser, sem ajuda, o nome da entrega, a data, o impedimento e a pessoa responsável pela próxima ação. Aprova com as quatro respostas corretas em até 60 segundos. Registrar tempo e respostas observados.

### 2 · Cada pessoa trabalha no escopo combinado

**Acceptance Criteria**

10. WHEN a mesma pessoa gerencia o projeto A e acompanha o B, suas ações de gestão SHALL funcionar apenas em A, inclusive quando a escrita for enviada diretamente.
11. WHILE uma pessoa possui somente acesso por empresa, o projeto habilitado SHALL conceder leitura da parte comum. O acesso às frentes restritas exige autorização explícita ou gestão do projeto.
12. IF uma pessoa perde acesso a uma frente, a próxima consulta SHALL omitir seus cartões, arquivos, nomes e contagens restritas em Trabalho, Geral, Quadro, busca, feed e notificações pendentes. Abrir um link anterior também exige nova autorização.
13. IF um cliente ou um agente fora do escopo procurar um ticket interno de apontamento, o helpdesk SHALL omiti-lo do detalhe, listas, busca, compartilhamento, relatórios acessíveis a essa pessoa e notificações, mesmo com acesso geral aos tickets da empresa.
14. WHEN alguém com papel de execução e sem autorização financeira lança tempo, a interface e a resposta SHALL mostrar minutos sem preços, tarifas, custos ou margens.
15. WHEN a gestão habilita um quadro existente, o projeto SHALL conservar seus cartões e vínculos anteriores sem inferir conclusão, entrega, horas ou associação privada pelo nome de coluna ou pelo vínculo à empresa.

**Demonstração.** Usar um gestor, dois agentes de frentes distintas e um cliente da mesma empresa. Conferir os conteúdos acessíveis pelo menu e por um link salvo antes de revogar o acesso de um agente.

### 3 · O agente encontra a tarefa e lança horas ali mesmo

**Acceptance Criteria**

16. WHEN o agente tem seis tarefas abertas, “Meus cartões” SHALL permitir encontrar e abrir a sexta por título na própria tela de Trabalho. Fechar o detalhe retorna à mesma lista e filtro.
17. WHEN o agente abre o cartão por Trabalho ou pelo Quadro, o detalhe SHALL oferecer o mesmo fluxo de registro de tempo, inclusive no celular.
18. WHEN a pessoa cria um ticket pelo cartão antes de iniciar ou durante o primeiro lançamento, o ticket SHALL nascer interno já no primeiro instante em que puder ser consultado. A prévia identifica empresa, projeto, frente, título e descrição selecionada. Anexos e comentários de equipe permanecem no cartão.
19. IF o ticket escolhido é de outra empresa, de acesso insuficiente ou arquivado, a operação SHALL recusar o vínculo sem alterar o cartão. Projetos sem empresa só podem criar um ticket interno sem empresa até receberem associação.
20. WHEN a pessoa registra 25 e 35 minutos em datas diferentes, o detalhe SHALL exibir dois lançamentos próprios e total de 60 minutos. O relatório interno do período conta os mesmos 60 minutos uma vez.
21. WHEN dois cartões apontam 10 e 20 minutos no mesmo ticket de suporte que já tinha 5 minutos avulsos visíveis ao cliente, os cartões SHALL totalizar 10 e 20 respectivamente. O total no ticket é de 35 minutos para quem pode ver os três lançamentos e de 5 para o cliente que tem acesso ao resumo de horas.
22. WHEN a mesma confirmação é reenviada após perda da resposta, o sistema SHALL devolver o lançamento original. Reusar a mesma chave com conteúdo diferente resulta em conflito.
23. WHEN duas pessoas registram trabalho distinto ao mesmo tempo em um cartão sem ticket e escolhem criar, o resultado SHALL conter um ticket e os dois lançamentos confirmados, cada qual com sua autoria.
24. IF a gravação falha entre criar o ticket e registrar as horas, a operação SHALL desfazer as gravações daquela tentativa e manter os dados digitados para tentar novamente.
25. IF a duração é zero, negativa ou fracionária em minutos, o formulário SHALL indicar que é necessário informar minutos inteiros positivos e permanecer aberto.

**Demonstração.** Encontrar a sexta tarefa, registrá-la em dois dias e conferir uma linha por lançamento no relatório. Repetir a confirmação de uma operação e recarregar a tela para conferir o total persistido.

### 4 · Concluir tem um significado verificável

**Acceptance Criteria**

26. WHEN uma tarefa sem apontamento próprio é movida para a coluna final, o sistema SHALL exigir horas ou justificativa curta antes de gravar a conclusão, no arraste, no seletor móvel e na API.
27. WHEN a pessoa escolhe concluir com justificativa, o histórico SHALL registrar o texto, a pessoa e a data, com zero lançamentos de tempo. Texto em branco ou só com espaços mantém a tarefa na origem.
28. WHEN o cartão já tem um apontamento próprio válido, a conclusão SHALL ocorrer sem pedir o mesmo tempo de novo, inclusive depois de renomear a coluna final.
29. WHEN a pessoa cancela a conclusão ou a operação falha, o cartão SHALL permanecer na coluna original após recarregar.
30. WHEN um cartão entra na coluna final, Trabalho e os avisos de prazo SHALL excluí-lo dos pendentes. Reabrir em uma coluna ativa volta a incluí-lo e preserva o histórico e as horas.
31. WHEN um cartão com horas é arquivado, os relatórios internos autorizados SHALL preservar seu total. A exclusão definitiva de cartão, coluna, projeto ou ticket que apagaria horas ou sua origem deve ser recusada com opção de arquivar quando disponível.
32. WHEN a coordenação seleciona um período com 25 minutos em Back-end, 35 em Implantação e 5 avulsos no ticket, a Geral SHALL mostrar 60 minutos no projeto, distribuídos em 25 e 35 pelas frentes. Horas anteriores ao período, avulsas ou de outro projeto ficam fora da soma.
33. WHEN um cartão recebe 25 minutos em Back-end, muda para Implantação e recebe 35 minutos lá, o relatório da coordenação com acesso às duas frentes SHALL atribuir 25 minutos a Back-end e 35 a Implantação, inclusive após arquivar o cartão.
34. WHEN o cliente acompanha um ticket de suporte que recebe um apontamento pelo cartão, o lançamento SHALL produzir zero linhas externas, zero minutos extras nos totais visíveis ao cliente e zero notificações para ele. O histórico de suporte já visível continua disponível. Se a equipe quiser comunicar o trabalho, usa uma atualização separada.
35. IF um usuário perde acesso à frente de origem ou alguém consulta um relatório público por link, o relatório SHALL excluir os lançamentos internos que esse leitor não pode ver antes de calcular linhas, indicadores, gráficos e totais. Uma exportação ou envio agendado para o mesmo público deve apresentar o mesmo resultado.
36. WHEN um cartão com ticket interno de Back-end muda para Implantação com outra equipe, o primeiro apontamento na nova frente SHALL criar um segundo ticket interno, uma única vez. A equipe de Back-end continua vendo o primeiro ticket. Quem só participa de Implantação vê apenas o segundo. Mover o cartão por si só cria zero tickets.
37. WHEN o responsável autorizado exclui os únicos 25 minutos de um cartão concluído, a tarefa SHALL permanecer concluída com zero minutos, sem pedir justificativa adicional. O histórico registra quem excluiu, quando e os 25 minutos retirados, e os totais do período diminuem em 25. Isso vale pela tela de ticket e pelo ajuste de relatório.

**Demonstração.** Concluir uma tarefa com 25 minutos e outra sem tempo com a justificativa “Duplicada, tratada no cartão original”. Excluir os 25 minutos da primeira e reabrir a segunda. Conferir histórico, lista pessoal e relatório. Em seguida, mover um cartão entre duas equipes e conferir o ticket de cada frente com os respectivos agentes.

### Ordem de liberação no piloto

1. **Organização e acesso.** Habilitar a Geral e o Quadro para o projeto escolhido depois de verificar os papéis, a revogação por frente e a leitura dos dados legados. Medir a identificação da próxima entrega. Esse resultado pode ser aceito enquanto a equipe prepara o apontamento.
2. **Apontamento e conclusão.** Habilitar o registro de tempo depois de reconciliar uma amostra interna e externa nos leitores existentes, incluindo relatório por link, exportação e destinatário de envio agendado. Repetir com o piloto desativado. A condição de liberação é que os minutos esperados apareçam uma vez para cada audiência autorizada.
3. **Aceite conjunto.** No mesmo projeto, a coordenação identifica a entrega e o agente encontra sua sexta tarefa, registra 25 minutos em Trabalho e conclui. A coordenação confere os 25 minutos no relatório autorizado. Registrar onde alguém precisou de ajuda.

## Out of scope

| Evolução registrada | Quando retomar e qual necessidade atende |
| --- | --- |
| V2 · Atualizações para clientes autenticados | Depois do piloto interno, oferecer uma página por empresa e projeto onde a equipe comunica entregas realizadas, próximos passos e pendências do cliente. Quem gerencia escolhe o conteúdo e a audiência antes de publicar. A página deve respeitar empresa e projeto também nos anexos. |
| Monitoramento automático de atividade (“Watch Dogs”) | Reavaliar se o piloto mostrar que o apontamento manual continua oneroso. A ideia da reunião envolve atividade de aplicativos e abas, diferenças entre Linux, Windows e navegador, ferramentas de terminal e privacidade. Qualquer experimento futuro precisa definir o que a pessoa escolhe coletar e confirmar. |
| Cargos globais configuráveis e política financeira nova | Os papéis locais cobrem o piloto. Um catálogo global de cargos, precificação de propostas e gestão de margens são evoluções próprias. O apontamento usa as regras financeiras já aplicáveis ao ticket. |

## Assumptions

As regras de conclusão, a audiência do ticket e os padrões abaixo foram aprovados para o piloto em 01/12.

| Decisão a revisar | Padrão proposto | Motivo | Confirmada? |
| --- | --- | --- | --- |
| Unidade de implantação | Habilitar um projeto real com duas frentes, observar uma entrega e comparar o relatório com os apontamentos do período antes de ampliar. | Exercita a visão da coordenação e a rotina de quem lança tempo. | sim |
| Organização inicial | O gestor configura uma coluna final antes de ativar o novo fluxo. Cada entrega tem um responsável interno, e um impedimento pode identificar uma pessoa, equipe ou contato externo pela descrição. | Há quadros em branco e colunas personalizadas. Esperas por cliente precisam de um nome compreensível sem criar uma conta de cliente. | sim |
| Descrição que segue para um novo ticket interno | Sugerir a descrição da tarefa com prévia editável. | Quem executa pode resumir os detalhes pertinentes antes de criar o ticket de apontamento. | sim |
| Correções após o lançamento | Usar a permissão de correção de horas do helpdesk dentro do escopo de acesso à origem. O total mostrado é recalculado a partir dos lançamentos válidos e visíveis. A regra de excluir as últimas horas está no critério 37. | A equipe financeira e o agente precisam consultar o mesmo número quando têm a mesma autorização. | sim |

**Open questions:** none — a escolha do projeto e das pessoas do piloto fica com a INOVV.

## Observable

| Superfície | Situação observada | Resultado |
| --- | --- | --- |
| Projetos e Geral | Ordem, escopo, empate e ausência de entrega | Critérios 1–5. Projetos ativos em ordem alfabética dentro da empresa. Em um projeto sem bloqueios visíveis, mostrar “Nenhum impedimento visível”. |
| Geral, Quadro e documentos | Visibilidade, conteúdo e histórico | Critérios 6–15. Documentos do projeto e da frente têm título e arquivo ou link. Uploads e downloads usam os limites e a validação de arquivos do helpdesk. |
| Trabalho | Lista vazia, densidade, ordenação e busca | Critério 16. Preservar a prévia de cinco e ordenar por prazo crescente, sem prazo ao final. Sem resultados, exibir estado vazio e permitir limpar o filtro. |
| Cartão em Trabalho e Quadro | Carregamento, envio, falha e recuperação | Critérios 16–25. Indicar carregamento no detalhe, desabilitar uma confirmação durante o envio e devolver foco à ação de origem ao fechar. Exibir falha no próprio formulário e confirmar apenas depois de salvar. |
| Conclusão e arquivamento | Cancelamento, confirmação destrutiva e retomada | Critérios 26–31. Antes de excluir, identificar o objeto afetado e avaliar a existência de histórico protegido. |
| Geral, relatórios e exportações | Conferência por projeto, frente, período e audiência | Critérios 32–37. Considerar o dia trabalhado registrado no lançamento. Horas de cartões sem frente aparecem no grupo “Sem frente”. |
| Ações JSON | Chamador, resposta e erros | As escritas exigem sessão interna autorizada e POST com CSRF. Sucesso e erro seguem os formatos atuais do helpdesk. 400 para entrada inválida, 403 para ação proibida, 404 para item inexistente ou oculto e 409 para conflito de estado. |
| Ações internas | Versionamento e limites de uso | n/a - a V1 usa a sessão web e as proteções do roteador existente. Não introduz API pública nem cota comercial. |
| Acompanhamento do piloto | Evidência de aceitação | Cronometrar a leitura da próxima entrega a partir de Projetos. Observar o registro de tempo a partir de Trabalho e conferir contagem e minutos no relatório autorizado. Registrar o ponto em que a pessoa precisou de ajuda. |

## Sources

- Reunião da INOVV de 25/11/2026. Visões e permissões em 01:11–07:24, documentação e publicações em 07:24–09:49, horas e tickets em 12:14–13:41, monitoramento em 13:54–17:19. Decisões complementares da INOVV em 01/12/2026 registradas na abertura.
- Ponto de partida e regra vigente de independência entre cartões e tickets. [Guia do módulo](../../../docs/PROJECTS_MODULE.md) · [Acesso por projeto e empresa](../../../includes/modules/projects/project-permissions.php)
- Fluxos que o piloto precisa conectar. [Meus cartões em Trabalho](../../../pages/work.php) · [Consultas pessoais e de prazo](../../../includes/modules/projects/project-cards.php) · [Registro de horas do ticket](../../../includes/ticket-time-functions.php) · [Visibilidade de tickets](../../../includes/user-functions.php)
- Leitores e correções que já existem fora do cartão. [Consulta dos relatórios](../../../includes/modules/reports/report-query.php) · [Relatório público por token](../../../pages/report-public.php) · [Ajustes em apontamentos](../../../includes/modules/reports/report-adjustments.php)
