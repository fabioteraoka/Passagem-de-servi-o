# IMPACTO MNT — Sistema de Passagem de Serviço, Controle de Base e Apuração de Horas

Plataforma operacional responsiva (celular, tablet e notebook) para registro de **Passagem de Serviço** na manutenção aeronáutica, acompanhamento em tempo real da continuidade dos serviços na base, auditoria automática de duplicidades/divergências, controle de acesso por aprovação e geração de relatórios gerenciais em **PDF** e **Excel (.xlsx)**.

---

## Sumário

1. [Visão Geral e Fluxo Operacional](#1-visão-geral-e-fluxo-operacional)
2. [Funcionalidades e Telas do Sistema](#2-funcionalidades-e-telas-do-sistema)
   - [2.1 Formulário Público de Passagem de Serviço (Sem Login)](#21-formulário-público-de-passagem-de-serviço-sem-login)
   - [2.2 Painel Base & Turnos (Continuidade Operacional)](#22-painel-base--turnos-continuidade-operacional)
   - [2.3 Auditoria de Duplicidades, Divergências e Aprovação](#23-auditoria-de-duplicidades-divergências-e-aprovação)
   - [2.4 Painel Gerencial e Produtividade (PDF e Excel)](#24-painel-gerencial-e-produtividade-pdf-e-excel)
   - [2.5 Administração: Usuários, Empresas, Mecânicos e Bases](#25-administração-usuários-empresas-mecânicos-e-bases)
3. [Cálculos Automáticos e Texto da Passagem](#3-cálculos-automáticos-e-texto-da-passagem)
4. [Motor de Auditoria (Duplicidades e Divergências)](#4-motor-de-auditoria-duplicidades-e-divergências)
5. [Controle de Acesso (RBAC) e Trava de Primeiro Login](#5-controle-de-acesso-rbac-e-trava-de-primeiro-login)
6. [Arquitetura, Banco de Dados e Execução Local](#6-arquitetura-banco-de-dados-e-execução-local)

---

## 1. Visão Geral e Fluxo Operacional

O fluxo foi desenhado para funcionar tanto em campo (lançamento rápido via celular sem necessidade de login) quanto na gestão da base (consulta, edição, validação e relatórios):

```text
[Mecânico / Ajudante em campo]
        │  Preenche o Formulário Público (sem login)
        ▼
[Registro salvo no Firestore como PENDENTE]
        │  • Cód. IMP automático da equipe
        │  • Cálculo de duração (incluindo virada de noite) e Homem-Hora (HH)
        │  • Texto padrão da passagem gerado e pronto para copiar
        ▼
[Base & Turnos (Acesso autenticado e liberado)]
        │  • Todos da base visualizam onde o serviço parou e quem continua
        │  • Botão "Continuar Serviço" reaproveita os dados da aeronave/WO no próximo turno
        ▼
[Auditoria & Aprovação (Aprovador / Admin)]
        │  • Revisa alertas automáticos de duplicidade, conflito de horário ou divergência
        │  • Aprova ou Rejeita com registro no histórico de auditoria
        ▼
[Painel & Relatórios]
           • Somente registros válidos/aprovados consolidados
           • Apuração mensal dia a dia por mecânico + Homem-Hora por empresa
           • Exportação em PDF e Excel (.xlsx)
```

---

## 2. Funcionalidades e Telas do Sistema

### 2.1 Formulário Público de Passagem de Serviço (Sem Login)

Qualquer mecânico ou ajudante pode acessar diretamente a tela inicial pelo celular, tablet ou notebook e registrar sua passagem de serviço **sem precisar fazer login**.

![Tela do Formulário Público de Passagem de Serviço](./src/assets/images/tela_formulario_publico_1797283565998.jpg)

**Como funciona na prática:**
1. **01. Dados da Aeronave e Voo**: Seleção de **Base** (ex.: `GRU`, `VCP`, `GIG`), **Empresa** (companhia aérea), **Matrícula**, **Data**, **Voo**, **Tipo A/C**, **Origem/Destino**, **Posição**, **Combustível (kg)**, **Decolagem** e **Tipo de Check**.
2. **02. Ordens de Serviço (WOs), Horários e Release**:
   - Preenchimento de **Entrada real**, **Saída real**, **Hora extra** e até **4 WOs com observações individuais**.
   - O campo **Release** é **opcional** (atendendo casos de apoio ou lançamento por ajudantes sem liberação final da aeronave).
   - Exibe em tempo real a **Duração** do turno e o **Homem-Hora (HH)** calculados.
3. **03. Tarefas do Check**:
   - Botões táteis (`OK`, `PEND`, `N/A`) para os 8 itens operacionais padrão: *Parabrisas*, *Calibragem rodas*, *Óleo IDG*, *Óleo motores*, *Óleo hidráulico*, *Óleo APU*, *Oxigênio (pressão)* e *Despreservação*.
   - Tarefas marcadas como `OK` inserem automaticamente a frase técnica padronizada no **Texto da Passagem**.
   - Campos para **Material embarcado (AKE)** e **Outros serviços / observações**.
4. **04. Continuidade do Serviço na Base e Equipe**:
   - **Situação do Serviço**: `Em Andamento`, `Aguardando Peça / Material`, `Pausado p/ Próximo Turno` ou `Concluído / Liberado`.
   - **Onde o serviço parou**, **Pendências p/ próximo turno** e **Responsável pela continuação** (preenche o Cód. IMP automaticamente).
   - **Equipe Executante (até 8 técnicos)**: ao selecionar o nome do mecânico, o **Cód. IMP** é preenchido automaticamente.
5. **05. Auditoria e Texto da Passagem**:
   - Gera o texto formatado completo em tempo real com botão **Copiar texto da passagem** em 1 toque (ideal para envio rápido em grupos operacionais/WhatsApp) antes ou depois de salvar.
6. **Alertas Automáticos de Serviço em Aberto (Sem Login)**:
   - Ao selecionar uma **Base** ou digitar a **Matrícula** de uma aeronave com serviço pendente/pausado do turno anterior, o próprio formulário exibe um destaque imediato mostrando onde parou, há quanto tempo está aberto e quem era o responsável, com botão **Assumir / Continuar Serviço** e confirmação antes de enviar para encerrar o alerta assim que o próximo turno marcar **Concluído / Liberado**.
7. **Consultar Turnos da Base (Sem Login)**:
   - Na mesma tela pública inicial, a aba **Consultar Turnos da Base** permite que qualquer mecânico consulte os resumos finais das passagens anteriores mesmo sem estar logado (ideal ao retornar de folga).
   - Filtre por **Base**, **Intervalo de Dias** (com atalhos rápidos como *Hoje*, *Últimos 3/7/15 dias*), **Empresa**, **Quem atendeu** (nome/Cód. IMP para contato) e busca por texto/matrícula/voo, sem expor dados comerciais ou internos de gestão.

---

### 2.2 Painel Base & Turnos (Área Logada e Autorizada)

Após fazer login com Google e ter o acesso liberado pelo administrador, a equipe visualiza toda a operação da base em um só lugar.

![Tela Base e Turnos](./src/assets/images/tela_base_turnos_1797283568504.jpg)

**Destaques da tela:**
- **4 KPIs operacionais no topo**: Passagens Registradas, Serviços em Continuação, Pendentes de Aprovação e Homem-Hora Aprovado.
- **Quadro de Continuidade ("Serviços em Andamento — Onde Parou e Responsável pela Continuação")**:
  - Destaca automaticamente todas as aeronaves cujo serviço ainda não foi concluído (`EM_ANDAMENTO`, `AGUARDANDO_PECA`, `PAUSADO`).
  - Mostra exatamente **onde parou** e **quem assume o próximo turno**.
  - Botão **Continuar Serviço**: abre um novo lançamento já pré-preenchido com base, empresa, matrícula, voo, tipo A/C, posição, WOs, referências e pendências herdadas do turno anterior.
- **Importar Texto da Passagem (Exclusivo para Usuários Logados e Autorizados)**:
  - Na aba **Importar Texto** do painel autenticado, é possível colar textos recebidos via WhatsApp/OS (ex.: `OS`, `DATA`, `MATRÍCULA`, `A/C`, `VOO`, `ORIG/DEST`, `COMB KG`, `POUSO/DECOLOU`, `CHECK`, `REPORT/ACTION`, `TEC` com horários/`HE`, `OLEO`, `HILs`).
  - O sistema analisa o texto antes de preencher: valida datas, coerência de horários do turno com pouso/decolagem, extrai hora extra (`HE`), identifica tarefas de óleo, aponta nomes ambíguos na equipe para confirmação e envia os dados direto para o formulário sem poluir a tela de preenchimento.
- **Filtros rápidos e busca**:
  - Busca instantânea por matrícula, voo, WO, release, mecânico ou Cód. IMP.
  - Filtros combináveis por **Base**, **Empresa**, **Situação do Serviço** e **Status de Auditoria**.
- **Ações por registro**: Copiar texto da passagem, abrir modal de detalhes completos (com histórico de auditoria), editar (para criador antes da aprovação ou Admin a qualquer momento) e excluir (pendente do criador ou Admin).

---

### 2.3 Auditoria de Duplicidades, Divergências e Aprovação

Área dedicada a **Aprovadores** e **Administradores** para validar os lançamentos antes da consolidação nos relatórios gerenciais e de produtividade.

![Tela de Auditoria e Aprovação](./src/assets/images/tela_auditoria_aprovacao_1797283568428.jpg)

**Recursos da fila de validação:**
- **Abas por status**: `Com Alertas`, `Pendentes`, `Aprovados` e `Rejeitados`.
- **Comparação direta de conflito**: Quando há suspeita de duplicidade ou conflito de horário entre dois lançamentos, o botão **Comparar registro conflitante** abre o registro relacionado para conferência lado a lado.
- **Decisão rastreável**: Campo para **Nota de validação ou motivo de rejeição** e botões de **Aprovar** ou **Rejeitar**, gravando evento imutável na coleção `auditLogs` (quem aprovou/rejeitou, data/hora e observação).
- **Trava pós-aprovação**: Depois que uma passagem é marcada como `APROVADO`, o mecânico que a criou não consegue mais alterá-la ou excluí-la (apenas administradores podem corrigir se necessário).

---

### 2.4 Painel Gerencial e Produtividade (PDF e Excel)

Consolida horas trabalhadas por mecânico, Homem-Hora (HH) por companhia aérea e extratos detalhados.

![Tela de Painel e Relatórios](./src/assets/images/tela_relatorios_mensais_1797283570030.jpg)

**Filtros e Escopo:**
- Filtre por **Data Inicial / Data Final**, **Base**, **Empresa** e **Validação** (*Somente Aprovados* para relatório oficial ou *Incluir Pendentes* para prévia operacional).
- Alerta automático no topo caso existam registros pendentes de aprovação no período filtrado.

**4 Modelos de Relatório disponíveis (com exportação em PDF e Excel `.xlsx`):**
1. **Mensal por Mecânico (Dia a Dia)**:
   - Seletor de **Mês de Referência** (`AAAA-MM`) e **Mecânico (Cód. IMP)**.
   - Cartões de **Resumo Dia a Dia** mostrando total de horas e quantidade de passagens por dia.
   - Tabela cronológica **passagem por passagem** com `Data`, `Mecânico / IMP`, `Base / Empresa`, `Matrícula / Voo`, `Horário`, `H. Normais`, `H. Extra`, `Total Passagem` e **Decimal (h)**, encerrando com a linha **`SOMATÓRIA DO MÊS`**.
2. **Consolidado por Mecânico**: Soma total de atendimentos, horas normais, horas extras, total decimal (h) e lista de empresas atendidas por cada técnico.
3. **Homem-Hora por Empresa**: Total de atendimentos, horas de aeronave, Homem-Hora (HH) e hora extra acumulada por companhia aérea.
4. **Passagem Operacional**: Visão completa de turnos, situação, onde parou, responsável pela continuação e release.

> **Exportação em Excel (`.xlsx`)**: Gera um arquivo único com **4 abas organizadas** (`Passagens de Serviço`, `Horas por Mecânico`, `Mensal Mecânico Dia a Dia` e `Homem-Hora Empresas`).
> **Exportação em PDF**: Gera relatório em paisagem (A4) com cabeçalho IMPACTO MNT e tabela formatada do modelo selecionado.

---

### 2.5 Administração: Usuários, Empresas, Mecânicos e Bases

Painel exclusivo para **Administradores** (e visualização de **Meu Perfil** para os demais usuários autenticados).

![Tela de Usuários e Catálogos](./src/assets/images/tela_usuarios_catalogos_1797283571424.jpg)

**Abas disponíveis no módulo:**
- **Usuários**:
  - **Fila de Liberação de Primeiro Acesso**: Exibe novos logins Google que entraram bloqueados (`active: false`), permitindo escolher o perfil (`Mecânico`, `Aprovador` ou `Administrador`) e clicar em **Aprovar Acesso**.
  - **Gestão de Usuários Cadastrados**: Alteração de perfil RBAC, troca da **Base** padrão do usuário e bloqueio/reativação de acesso.
  - Botão **Sincronizar Catálogos Padrão no Banco** para carga inicial de empresas, mecânicos e bases.
- **Empresas**: Cadastro de companhias aéreas/clientes, código IATA/ICAO e ativação/inativação.
- **Mecânicos**: Efetivo de técnicos com **Cód. IMP**, **Base** alocada e status Ativo/Inativo.
- **Bases**: Inclusão de novas bases (sigla + descrição/cidade), edição direta na tabela, ativação/inativação e remoção de bases — refletindo automaticamente nos seletores do formulário, filtros, usuários e mecânicos.
- **Meu Perfil**: Permite que o usuário logado atualize seu nome de exibição, Cód. IMP e base padrão.

---

## 3. Cálculos Automáticos e Texto da Passagem

- **Duração do Turno**: Calculada entre `Entrada real` e `Saída real`, tratando automaticamente **turnos noturnos com virada de dia** (ex.: `22:00` às `04:30` = `06:30`).
- **Homem-Hora (HH)**: `Duração do turno × Quantidade de técnicos selecionados na equipe`.
- **Horas por Mecânico**: Cada técnico listado na equipe recebe o crédito das horas normais da passagem + hora extra informada no extrato mensal dia a dia e no consolidado.

---

## 4. Motor de Auditoria (Duplicidades e Divergências)

Antes do envio e durante a fila de aprovação, o sistema verifica automaticamente:

| Categoria | Severidade | Regra verificada |
| :--- | :--- | :--- |
| **DUPLICIDADE** | Crítica | Mesmo **Voo + Matrícula + Data** já registrado em outra passagem ativa |
| **DUPLICIDADE** | Crítica | Sobreposição de **horário na mesma aeronave e data** |
| **DUPLICIDADE** | Crítica | Mesmo número de **Release** já lançado em outro atendimento (quando preenchido) |
| **CONFLITO_HORARIO** | Crítica | Mesmo **mecânico (Cód. IMP)** alocado simultaneamente em aeronaves diferentes no mesmo horário/data |
| **DIVERGENCIA** | Crítica | Horário de entrada e saída idênticos (`00:00`) ou **Hora Extra maior que a duração do turno** |
| **DIVERGENCIA** | Alerta | Mesma matrícula e data lançada para **Empresas** ou **Tipos A/C** diferentes |
| **DIVERGENCIA** | Alerta | Turno superior a 14h, WO informada sem observação, serviço em aberto sem descrição de parada ou sem responsável pela continuação |

---

## 5. Controle de Acesso (RBAC) e Trava de Primeiro Login

| Perfil / Acesso | Formulário Público | Base & Turnos (Leitura) | Editar / Excluir Passagem | Auditoria & Aprovação | Relatórios & Exportação | Usuários & Catálogos |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Sem Login (Campo)** | Sim | Não | Não | Não | Não | Não |
| **Primeiro Login (Pendente)** | Não (bloqueado até liberação) | Não | Não | Não | Não | Não |
| **Mecânico (`mecanico`)** | Sim | Sim | Somente próprias e não aprovadas | Não | Sim | Somente Meu Perfil |
| **Aprovador (`aprovador`)** | Sim | Sim | Somente próprias e não aprovadas | Sim (Aprovar / Rejeitar) | Sim | Somente Meu Perfil |
| **Administrador (`admin`)** | Sim | Sim | Sim (todas) | Sim | Sim | Sim (Usuários, Empresas, Mecânicos, Bases) |

- **Trava de Primeiro Login Google**: Todo novo usuário que entra via Google pela primeira vez recebe automaticamente `active: false` e `role: "mecanico"`, ficando retido na tela de *Aguardando Liberação do Administrador* até que um administrador aprove o acesso no painel **Usuários & Catálogos**.

---

## 6. Arquitetura, Banco de Dados e Execução Local

### Stack Tecnológica
- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Lucide React
- **Backend / Persistência**: Firebase Authentication (Google) e Cloud Firestore com regras de segurança validadas (`firestore.rules` + `@firebase/eslint-plugin-security-rules`)
- **Exportação**: `jspdf` + `jspdf-autotable` (PDF) e `xlsx` (Excel `.xlsx`)

### Coleções no Firestore
- `/users/{userId}` e `/users/{userId}/private/{infoId}` — Perfis operacionais, papéis RBAC e isolamento de e-mail (PII)
- `/handovers/{handoverId}` — Registros de passagem de serviço
- `/companies/{companyId}` — Catálogo de empresas/companhias aéreas
- `/mechanics/{mechanicId}` — Efetivo de mecânicos e Cód. IMP
- `/bases/{baseId}` — Catálogo de bases operacionais
- `/auditLogs/{logId}` — Trilha imutável de auditoria (criação, edição, aprovação e rejeição)
- `/pendingInvites/{inviteId}` — Pré-atribuições administrativas

### Comandos do Projeto

```bash
# Instalar dependências
npm install

# Rodar em modo desenvolvimento (porta 3000)
npm run dev

# Verificar tipagem TypeScript
npm run lint

# Validar regras de segurança do Firestore
npx eslint firestore.rules

# Gerar build de produção
npm run build
```

> **Nota de Implantação (Domínio Externo)**: Caso publique em domínio próprio (ex.: Render), adicione o host em `Authentication > Settings > Authorized domains` no Firebase Console para habilitar o login com Google nesse domínio.
