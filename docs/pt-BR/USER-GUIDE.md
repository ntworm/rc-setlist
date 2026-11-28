# Guia do RC Setlist

O RC Setlist transforma locators do Arrangement do Ableton Live em um setlist e
uma tela de performance. Leia [INSTALL.md](INSTALL.md) primeiro.

## Idioma da interface

A interface começa em inglês. No painel do Live, aperte **EN** ou **PT** no alto
à direita para escolher **English** ou **Português (Brasil)**. No Controle de
Palco e na Performance, use o menu de idioma da página. A escolha fica salva
localmente.

Nomes de músicas, seções e o conteúdo de letras ou cifras são dados do show.
Nunca são traduzidos.

No Controle de palco, troque o idioma só com o Live parado e o painel
desbloqueado. O seletor fica desabilitado durante a reprodução e enquanto a
trava de segurança estiver ativa.

## Sintaxe dos locators

Um locator de música tem um título. Uma seção usa `Música > Seção` ou a sintaxe
relativa `> Seção`, que se vincula à música anterior. Tags de ação isoladas
como `[stop]` e locators de automação relativa como `> [stop]` pertencem à
música cronologicamente anterior.

```text
Música A [bpm 122] [click]
> Intro
> Verso
> Refrão [loop 4x]
[stop]
Marcador Técnico [ignore]
```

- `[loop]`: Repete a seção atual em loop contínuo até ser desativado.
- `[loop Nx]`: Repete a seção exatamente N vezes.
- `[stop]`: Interrompe a reprodução quando o locator é alcançado.
- `[next]`: Salta a reprodução para a próxima música no instante em que este
  marcador é alcançado. Em uma seção, encerra a música atual a partir dali,
  sem avançar para as seções seguintes.
- `[bpm N]`: Define o andamento (BPM) esperado.
- `[click]` / `[click off]`: Ativa ou desativa o metrônomo nativo do Live.
- `[skip]`: Avança para a próxima seção, ou para a próxima música, no instante
  em que este marcador é alcançado.
- `[jump NOME]`: Salta a reprodução para o marcador indicado em NOME no
  instante em que este marcador é alcançado: uma seção desta música, uma
  música, ou `Música > Seção`. Nomes são comparados sem as tags e sem
  diferenciar maiúsculas/minúsculas.
- `[hidden]`: Oculta uma âncora de automação do setlist visível.
- `[ignore]`: Marcador técnico que oculta o locator e tem precedência sobre
  qualquer tag de ação.

As tags não diferenciam maiúsculas de minúsculas e não aparecem no nome
exibido. Um locator marcado com `[ignore]` não cria nenhuma música, seção ou
automação.

### Emendar músicas com `[next]`

Para ir direto do fim de uma música para a próxima, pulando os compassos vazios
entre elas, coloque um marcador onde o áudio da música termina e adicione a tag
`[next]`:

```text
Música A [bpm 122]
> Verso
> Refrão
> Fim [next]
Música B [bpm 96]
```

Quando o cursor alcança `> Fim`, o RC Setlist move a reprodução para o locator de
`Música B` imediatamente, sem esperar o próximo compasso. Os saltos de locator do
próprio Live esperam a quantização global, por isso essa mudança não usa o salto
de cue nativo do Live. A mudança acontece cerca de um décimo de segundo depois de
o marcador ser cruzado, nunca antes: a posição é lida a cada 100 ms e o AbletonOSC
processa comandos a cada 100 ms. A próxima música sempre começa do seu primeiro
tempo (downbeat). `[skip]` passa a reprodução do mesmo jeito.

`[jump NOME]` é a mesma passagem apontada para qualquer lugar.
`> Verso 2 [jump Refrão]` vai para o refrão desta música, `> Coda [jump Música B]`
para o início de outra música, e `> Solo [jump Música B > Ponte]` para uma seção
de outra música. Um nome sozinho é procurado primeiro nas seções desta música,
depois nos títulos das músicas, depois em todas as seções na ordem do arranjo.
Um nome que não bate com nada não faz nada.

Como o playhead é movido diretamente, o marcador de início do Live fica onde
estava. O Play do RC Setlist retoma de onde você parou, então isso só aparece
se você apertar Stop duas vezes no Live, que volta ao marcador de início.

## Editar um marcador

Dê um clique duplo na linha de uma música ou no chip de uma seção no Controle
de Palco para abrir o editor de marcadores. Nele, cada tag é um controle
visual. Você nunca digita uma `[tag]` à mão, e uma tecla solta não apaga
nenhuma.

Uma **música** carrega nome, cor, notas, andamento inicial e os comportamentos
`[stop]`, `[next]` e `[skip]`. Ela também lista suas seções: clique em uma para
editá-la, e a seta no topo do painel traz você de volta para a música.

Uma **seção** carrega nome, andamento, loop, click e os mesmos três
comportamentos, além de um destino de salto (o marcador para onde `[jump NOME]`
vai). Loop e click ficam guardados na seção, e não na música.

O editor garante três coisas:

- Uma tag que o painel não mostra nunca é apagada. Tudo que o RC Setlist não
  reconhece, e tudo que ele reconhece mas não oferece para aquele tipo de
  marcador, atravessa o salvamento intacto.
- Uma seção mantém o prefixo que já tinha. O Live aceita tanto `> Verso` quanto
  `Música A > Verso`; a grafia que o seu set usa é preservada.
- Salvar sem mudar nada não escreve nada. As tags são comparadas por
  significado, então reordená-las não é uma mudança.

A edição não é permitida com o transporte em reprodução. Renomear um locator
significa apagá-lo e criá-lo de novo, e o Live só cria um cue point onde o
playhead está. Com a reprodução rodando, o marcador novo cairia na posição em
que o playhead tivesse chegado. Pare o transporte antes de editar.

### Cores e notas

As notas são uma linha para o palco (tom, afinação, quem começa), mostrada
abaixo do título no card e na tela de performance. Cores e notas ficam guardadas
ao lado do seu setlist e nunca são escritas no projeto do Live. A cor acompanha
a música quando você a renomeia ou a move.

Os oito tons são dessaturados. No card a cor identifica a música, e as cores
vivas são usadas só para indicar estados operacionais.

## Perfis

Os perfis pertencem ao Live Set atual. Um `.als` salvo pode ter vários setlists
para ordens, ensaios ou formações diferentes. O seletor de setlist ativo e o
botão **Gerenciar setlists** ficam no topo do Controle de palco. **Gerenciar
setlists** não mostra perfis de outro projeto do Ableton. Ao abrir outro Live
Set, o RC Setlist troca para o registro separado daquele Set.

Dentro do Live Set atual, os perfis separam ordem do setlist, letras,
exportações e estados relacionados. No Controle de palco você pode criar,
selecionar e renomear perfis, mover um perfil inativo para a lixeira recuperável
e restaurá-lo depois com o mesmo UUID e os mesmos dados.

As alterações de perfil vêm só do controlador, e o transporte deve estar parado.
O perfil ativo e o único perfil restante não podem ser excluídos. Para mover
outro perfil para a lixeira, digite exatamente o nome exibido no campo de
confirmação.

Uma pasta de perfis deixada por uma versão anterior continua guardada como
backup local e não é misturada em **Gerenciar setlists**. Uma pasta legada que
corresponda exatamente ao Live Set salvo é migrada, e a origem não é apagada.

## Duração do setlist

O Controle de palco mostra a duração de cada música no cartão correspondente.
O cabeçalho mostra a duração total do setlist. Cada música vai do seu locator
até o locator da próxima música, incluindo qualquer intervalo de transição. A
última música termina no fim do Arrangement informado pelo Live. O total vai do
primeiro locator até esse mesmo fim e também inclui as transições. Um travessão
indica que o Live ainda não forneceu um limite final válido do Arrangement.

### Durações fixas

As durações são referências fixas de cronograma estabelecidas no carregamento
do set. Elas não mudam quando o knob de tempo do Live é girado ou quando a
reprodução começa, então a equipe e a banda leem os mesmos valores.

### Limitação de automação de tempo do Arrangement

Projetos no Live frequentemente utilizam automações de andamento desenhadas na
faixa master. Contudo, **os envelopes de automação de tempo do Arrangement não
podem ser inspecionados remotamente** por nenhuma extensão. Nem o Ableton
Extensions SDK, nem o AbletonOSC, nem as ferramentas MCP, nem o Live Object
Model (LOM) expõem a lista de pontos de automação sem movimentar fisicamente o
cursor de reprodução. A evidência por trás dessa conclusão, e o que o RC
Setlist faz no lugar, está em
[docs/architecture/tempo-automation-limitation.md](../architecture/tempo-automation-limitation.md).

### Como obter durações exatas (`[bpm N]`)

Para calcular durações exatas trecho a trecho para cada música e seção,
declare o andamento explicitamente no nome do locator usando `[bpm N]` (ex.:
`Música A [bpm 122]` ou `> Refrão [bpm 135]`).

- Havendo pelo menos uma tag `[bpm]`, o RC Setlist calcula durações exatas
  trecho a trecho para músicas e seções com tag, propagando o andamento através
  de limites sem tag. A confiança da duração é declarada.
- Se nenhum locator contiver tag `[bpm]`, o RC Setlist utiliza o andamento
  inicial da sessão do Live e classifica a confiança da duração como estimada,
  exibindo o indicador `EST.` ao lado do tempo total e nos cartões do HUD.

### Exemplo de medição

Em um setlist de produção medido com 21 músicas e andamentos entre 93 e 166
BPM:

| Medição                                 | Duração                | Diferença em relação ao total exato |
| --------------------------------------- | ---------------------- | ----------------------------------- |
| Duração exata trecho a trecho           | 78:41 (4.721 segundos) | —                                   |
| Estimativa de andamento único a 99 BPM  | 95:40                  | 16:59 (+21,6%)                      |
| Estimativa de andamento único a 136 BPM | 69:38                  | 9:03 (-11,5%)                       |

A declaração de tags `[bpm N]` nos locators de música elimina a discrepância de
16:59 e traz o total de volta para 78:41.

## O painel do Live

O painel do Live é a janela que a extensão abre dentro do Live. A barra de abas
traz três abas (**Principal**, **Repertórios** e **Rede**) e os botões **EN** e
**PT** no alto à direita, que mudam o idioma do painel.

### Principal

A aba **Principal** mostra um QR no meio. Por padrão, é o QR do Controle de
palco. O botão ao lado troca pela **Tela de performance**, no mesmo lugar. Abaixo
estão o
repertório ativo, o número de músicas, o tempo de show e o número de
repertórios. Abaixo dos números estão as músicas do repertório ativo com suas
cores.

No Controle de palco, o número da música e o nome inteiro dela pulam para a
música. Na tela de toque, o pulo continua sendo segurar, para um toque sem
querer nunca mover o show.

### Repertórios e pacotes

A aba **Repertórios** lista os repertórios do Live Set atual. Você pode ativar um,
renomear, apagar e criar um novo. O apagar pergunta uma vez, na própria linha, e
o repertório apagado fica na lista **Setlists excluídos**, pronto para ser
restaurado. Tudo isso funciona com o transporte parado.

**Exportar todos** grava um arquivo `.rcsetlist` com todos os repertórios do
Live Set (ordem, cores e notas das músicas, letras) na pasta `packages` dos
dados da extensão. No Windows, essa pasta é
`%LOCALAPPDATA%\Ableton\Extensions Data\ntworm.rc-setlist\packages`.
**Importar** escolhe um pacote dessa pasta e acrescenta os repertórios dele ao
lado dos que você já tem. Um nome repetido ganha um `(2)`, e uma falha no meio
desfaz tudo. O botão **Copiar caminho** copia o caminho da pasta.

### Rede

A aba **Rede** guarda o endereço do computador, os endereços detectados na rede, o
protocolo, a porta e a porta do certificado. Ela também guarda o cartão
**Certificado**, com o QR que o celular lê para instalar o certificado uma
vez, e o cartão **Segundo computador**, com o endereço, o botão **Gerar código**
e os botões **Parear** e **Desfazer**.

## Controle de palco

Abra `/setlist` pela URL de controle com token mostrada no painel do Live.

- Arraste músicas para mudar a ordem exibida.
- Use Play e Stop para ações imediatas. O Play retoma de onde o transporte
  parou. Depois de saltar para uma música ou seção com o transporte parado, ou
  clicar no Arranjo do Live, o Play começa dali.
- Anterior e Próxima exigem um hold deliberado de 500 ms.
- Selecione a quantização; o agendador de saltos aplica imediatamente o valor
  pedido e o reconcilia com a resposta nativa do Live quando ela estiver
  disponível.
- Use a janela de letras para criar, sincronizar e editar linhas.
- Exporte o setlist atual como CSV UTF-8.
- Use a tela cheia para uma estação compacta de palco.

A interface mantém o último estado válido durante reconexões breves. O aviso de
reconexão não confirma o estado antigo.

### Ordem de tempo dos saltos

Saltos explícitos aplicam o BPM de destino em torno do salto de cue. O BPM da seção
substitui o BPM da música; uma seção sem BPM herda o BPM da música de destino.
Com o transporte parado, ou com a quantização em None, o RC Setlist usa uma escrita
de tempo SDK-first e depois envia o salto de cue. Tocando com quantização, o salto
de cue é entregue ao Live na hora. O Live o executa na próxima linha da grade, e o
tempo é escrito quando essa chegada é observada. As operações são sequenciais,
não atômicas, portanto não garantem precisão de amostra.
A automação de tempo nativa no Arrangement no destino é recomendada para
transições com precisão de amostra dentro do Live.

### Contagem de um compasso

`CONTAGEM 1 COMP` conta visualmente um compasso no botão Play antes de enviar o
Play, quando o Play é solicitado enquanto o transporte está parado.
O playhead do Live não se move, o transporte do Live não é tocado até a contagem
terminar, e o metrônomo do Live não é tocado. O menu "Count-In" embutido no Live
se aplica apenas à gravação, não ao playback.

Por padrão, a contagem é apenas visual. O click do navegador é opcional e pode
ser ligado por aparelho definindo `rc-setlist.count-in-audio` como `true` no
`localStorage` do navegador (ex.: via console de desenvolvedor num notebook que
alimenta um retorno de ouvido). Isso vem desligado por padrão para que o celular
do operador não apite pelo alto-falante no palco.

A contagem roda no tempo que **o setlist declara** para aquele ponto (o último
`[bpm]` em ou antes do playhead) e só recorre ao tempo atual do Live quando o
set não declara nada. Isso importa na virada de música: o Live ainda está no
tempo da música anterior, então contar por ele seria contar na velocidade errada
para a música que vai começar.

O Play é enviado um pouco antes do último beat, para o transporte chegar no
tempo forte e não depois dele. Apertar Play de novo durante a contagem começa
imediatamente em vez de contar outra vez, e o Stop cancela.

Esse controle de ensaio não entra em Record e não arma pistas. Ele também não
altera a quantização dos saltos. Quando o Live já está tocando, Play e os
saltos de música/seção mantêm o comportamento existente, incluindo a
quantização atual.

## Dois computadores

Duas máquinas podem rodar o mesmo show: o **computador principal**, onde o
Ableton Live mora e onde o operador fica, e um **segundo computador** que o
segue. O segundo computador roda a mesma extensão, trabalha na mesma sessão e
recebe os comandos de transporte que o operador dá no principal.

### Parear o segundo computador

Cada computador escolhe o próprio papel no alto do cartão **Segundo
computador**, na aba **Rede** do painel do Live: **Master**, o padrão, ou
**Slave**. A escolha fica salva e vale sempre que a extensão inicia. Ninguém
escolhe o papel de outro computador.

**Parear com um clique.** Use numa rede em que você confia.

1. No **segundo computador**, inicie o servidor do RC Setlist, abra o painel
   do Live e escolha **Slave** no cartão **Segundo computador**. O servidor
   precisa rodar em HTTPS. Enquanto espera um master, o cartão avisa.
2. No **computador principal**, deixe **Master** escolhido, abra o cartão e
   aperte **Mostrar**. O segundo computador aparece em **Prontos para parear**
   com um botão **Tornar slave**.
3. Aperte **Tornar slave**. O pareamento acontece na hora: sem código e sem
   nada para confirmar no segundo computador. O computador principal guarda a
   credencial e a impressão digital do certificado com que o segundo computador
   respondeu, e abre o link para ele.

Um computador em modo Slave que ainda não foi pareado pode ser pego por
qualquer pessoa na mesma rede que rode o RC Setlist. Depois de pareado, ele
fica preso: todo pedido é recusado até o pareamento ser desfeito no slave, o do
próprio master também. Um master que perdeu o pareamento recupera o slave
quando o slave escolhe **Master** e depois **Slave** de novo. Um computador em
modo Slave não pareia outros computadores e não
mostra o botão **Tornar slave**. Para tornar um master slave, desfaça antes os
pareamentos dos slaves dele. Escolher **Master** num slave desfaz o pareamento
dele, como o **Desfazer** faz no slave.

Quando um slave desfaz o pareamento, com **Desfazer** ou escolhendo **Master**,
ele também troca as credenciais que o master dele recebeu. O master antigo e os
celulares que falavam direto com o slave são desconectados e não voltam; o
próximo master recebe as credenciais novas. Todo pareamento aceito, por
clique ou por código, também entrega credenciais novas, então um master pareado
antes continua funcionando até o slave desfazer o pareamento ou aceitar outro.

**Parear com um código.** Use numa rede compartilhada ou em que você não
confia, ou com um computador que roda uma versão mais antiga. Funciona seja
qual for o papel que o segundo computador escolheu.

1. No **segundo computador**, inicie o servidor do RC Setlist e abra o painel
   dentro do Live. Vá na aba **Rede** e aperte **Mostrar** para abrir o cartão
   **Segundo computador**. O cartão mostra o endereço que as outras máquinas
   alcançam e o botão **Gerar código**. O botão fica desabilitado enquanto o
   servidor está parado ou rodando sem HTTPS, e o cartão diz o motivo: a rota
   de pareamento só responde sobre TLS, porque é o certificado que o computador
   apresenta que o prende depois.
2. Aperte **Gerar código**. O painel mostra um código de seis dígitos. Ele vale
   por dez minutos e funciona exatamente uma vez.
3. No **computador principal**, abra o painel dentro do Live, vá na aba **Rede**
   e aperte **Mostrar** para abrir o cartão **Segundo computador**. Digite o
   endereço do segundo computador e o código e aperte **Parear**.
4. O computador principal guarda a credencial e a impressão digital do
   certificado com que o segundo computador respondeu, e abre o link para ele.
   O cartão passa a dizer se o segundo computador está respondendo.

O pareamento e o link usam a porta `4444` do segundo computador, a mesma que
um celular abre, então o firewall dele precisa deixar essa porta entrar.

**Desfazer** apaga a credencial e fecha o link. Quando o pareamento salvo não
pode ser apagado, o painel avisa e o segundo computador continua pareado,
porque um pareamento que ficou no disco voltaria no próximo início. Um
certificado que mudou é avisado como tal: o link não fala com um computador que
apresenta outro certificado, e a linha pede um pareamento novo.

### Os dois computadores na mesma sessão

- O **Link** do Ableton precisa estar **ligado** nos dois computadores, para
  que eles trabalhem no mesmo Arrangement e leiam os mesmos marcadores.
- O **Start Stop Sync** do Live precisa estar **desligado**. O RC Setlist
  encaminha o transporte por conta própria; deixar a sincronização nativa
  ligada comandaria o transporte duas vezes.
- Os marcadores precisam bater. Um salto viaja como o beat em que ele pousa,
  então o segundo computador só pousa no mesmo lugar quando os dois leem os
  mesmos marcadores. Quando não batem, o ponto avisa.

### O ponto no cabeçalho do Controle de palco

A página do Controle de palco mostra um segundo ponto ao lado do ponto de
conexão:

- **verde**: o link está saudável (passou o aquecimento de `20 s`, heartbeats e RTT estão limpos, marcadores batem e Live/OSC estão prontos nos dois lados).
- **amarelo**: está conectado, mas **INSTÁVEL** (aquecendo, recuperando de queda ou RTT alto, trava de `5 min`, marcadores diferentes ou fora de passo).
- **vermelho**: o link está **CAÍDO** (`3 s` sem resposta ou Live/OSC indisponível), com **VERSÕES DIFERENTES**, ou o **CERTIFICADO MUDOU** e precisa ser pareado de novo.
- **sem ponto**: não há segundo computador pareado, e nada é enviado para lugar nenhum.

O Controle de palco (tanto no modo **Editar** quanto no modo **Show**), a tela
`/performance` e o painel do Live também mostram uma barra de saúde por
computador sempre que houver pareamento:

- **OK** (verde): heartbeats bidirecionais estáveis, marcadores iguais e Live / OSC prontos nos dois lados.
- **INSTÁVEL** (amarelo): o link está aquecendo (`20 s` após conectar), se recuperando de queda recente ou heartbeat perdido (`60 s` de janela limpa), com latência alta (`RTT p95 > 150 ms`), sob trava de `5 min` por link oscilando (`3` ou mais quedas em `5 min`), com marcadores diferentes ou fora de passo.
- **CAÍDO** (vermelho): nenhum frame chegou por `3 s`, o socket fechou ou o Live / OSC ficou indisponível em um dos computadores. Ao entrar em **CAÍDO** (ou ao recarregar a página durante **CAÍDO** com o Live tocando), um alarme vermelho em tela cheia aparece no Controle de palco e em `/performance`. **Dispensar alarme** fecha a sobreposição mantendo o alerta vermelho acima da barra de transporte.
- **VERSÕES DIFERENTES** (vermelho): os dois computadores rodam versões incompatíveis do protocolo do link. Atualize os dois para a mesma versão do RC Setlist; nenhum comando é repassado enquanto as versões diferirem.
- **CERTIFICADO MUDOU** (vermelho): o segundo computador apresentou outro certificado TLS e precisa ser pareado de novo.

Cada linha mostra o endereço do computador, o motivo atual, `RTT`,
`quedas (5m)`, `última queda há X` e `visto há X`. Quando o link está
**INSTÁVEL** após uma queda ou pico passageiro e já estabilizou, o botão
**Confirmar** aparece para controladores e no painel do Live, reduzindo a
janela de recuperação limpa para `10 s` nos dois computadores (sem nunca pular
os `20 s` de aquecimento inicial nem a trava de `5 min` de link oscilando).

### Master, slaves e como achá-los

O computador principal é o **master**; cada computador cujo código ele digitou é
um **slave**. Um master pode parear vários slaves: o cartão **Segundo
computador** lista cada um com seu estado e seu próprio **Desfazer**, e todo
comando de transporte vai para todos. A barra de baixo do painel diz o papel
deste computador, Master com quantos slaves estão conectados, ou Slave e se o
master está falando com ele, e o slave lembra do master depois de reiniciar.

Enquanto mostra um código de pareamento, ou espera um master em modo Slave, o
slave se anuncia na rede local, na porta UDP `4447`. O master o lista em
**Prontos para parear**. Um clique no nome preenche o endereço, e só falta
digitar o código; um computador em modo Slave também tem **Tornar slave**. O
anúncio leva o nome e a porta do computador e se ele espera em modo Slave,
nunca o código. Uma rede que bloqueia broadcast entre
aparelhos deixa o campo de endereço como caminho.

No slave, **Trazer do master** no cartão **Importar** traz o setlist ativo do
master, com ordem, notas, cores e letras, como um setlist novo do slave. O Live
precisa estar parado no slave.

### O que chega ao segundo computador

Viajam para o computador pareado: **Play**, **Stop**, **salto** (como o beat
em que ele pousa), **metrônomo**, **quantização**, **contagem**, **refresh** e
**pânico**. Um slave no modo **Independente** não recebe nenhum deles (veja
Modos do slave abaixo).

Cada comando repassado é confirmado pelo slave (`peer_ack`) e reenviado a cada
`150 ms` até o prazo limite:

- O Controle de palco mostra por `3 s` um selo por computador (`Pendente`, `Executou` ou `Falhou`).
- Se um comando perder o prazo ou falhar no slave, o Controle de palco e o painel do Live exibem **`SLAVE NÃO EXECUTOU: <comando>`**. Se a confirmação chegar atrasada depois do prazo, o alerta muda para **`Executou atrasado: <comando>`**.
- Comandos de segurança (**Stop** e **Pânico**) nunca expiram enquanto o computador principal continuar parado ou em pânico: são reenviados ao reconectar e, se o slave não confirmar em `1 s`, aparece **`SLAVE AINDA NÃO PAROU`** até a confirmação chegar.
- Comandos de transporte levam um número de sequência para que um `play` atrasado atrás de um `stop` ou `pânico` mais novo seja descartado (`superseded`) e nunca toque fora de ordem, enquanto comandos fora do transporte (`metrônomo`, `quantização`, `refresh`) nunca são descartados por mudanças de transporte.

Ficam no computador principal: edição do setlist, edição de marcadores, cores,
notas, letras, perfis, ordenação e a exportação CSV. O segundo computador
mantém o próprio setlist e os próprios perfis.

### O segundo computador se mantém no tempo

Com o Link ligado, o Live começa o Play e um salto quantizado na próxima
barra. Um comando que atravessa a rede enquanto essa barra passa chega uma
barra atrasado no segundo computador, e um comando enviado com o link caído
nunca chega. Por isso o computador principal também manda o alvo desejado de
transporte (`peer_target`), imediatamente ao sincronizar e duas vezes por
segundo depois disso, e o segundo computador corrige o que dá para saber
com certeza:

- Os dois estão parados e o segundo computador está a mais de meio beat de distância por três alvos seguidos: ele pula para o marcador correspondente (ou move a agulha para o beat exato entre marcadores) em até `2 s` após reconectar.
- Os dois tocam e o segundo está um número inteiro de beats fora: a agulha dele anda essa diferença.
- O principal toca e o segundo está parado: ele começa na próxima barra da posição do principal.
- O principal está parado e o segundo toca: ele para.

Cada caso precisa durar cerca de um segundo e meio antes de qualquer ação.
Nada se move enquanto um salto espera a grade, enquanto um loop roda, com
pânico ou trava ligados, nos segundos depois de um Play, Stop, salto ou
contagem repassados, ou enquanto uma das agulhas não anda no próprio tempo (um
Live que parou de responder nunca é seguido). Uma
diferença que não é de beats inteiros quer dizer que os dois não estão no
mesmo tempo; o segundo computador avisa e pede para conferir o Link, sem se
mover. Quando uma divergência de agulha dura `3 s` fora de salto pendente ou
loop ativo, os dois computadores mostram **INSTÁVEL** com motivo **Fora de
passo**. O modo do slave (abaixo) decide quais dessas correções acontecem. Toda
correção fica no log do segundo computador.

### Modos do slave

No slave, o cartão **Segundo computador** da aba **Rede** do painel do Live
mostra **Modo do slave** com três botões. O seletor só aparece no slave, e a
escolha fica salva depois de reiniciar (`peer-follow-mode`).

- **Segue tudo** (padrão): o slave executa os comandos do master e corrige a agulha sempre, tocando e parado. A navegação do Controle de palco dele fica travada.
- **Segue transporte**: o slave executa os comandos do master e corrige a agulha tocando (diferença, início, parada); parado em outro tempo, só alerta. A navegação do Controle de palco dele fica travada.
- **Independente**: o master não envia comandos, e o slave recusa os que chegarem. Nenhuma correção de agulha e nada de **Fora de passo**. O Controle de palco dele fica livre e roda só neste computador.

Em **Segue tudo** e **Segue transporte**, com o link do master ativo, o
Controle de palco do slave fica só leitura para navegar: **Play**, os botões de
música e seção, o toque numa música ou seção, a contagem, o clique, o pre-roll
e a quantização ficam desabilitados, e uma faixa diz _Slave seguindo o master.
Para navegar, mude para Independente no Live._ O slave recusa esses comandos
com `slave_locked`. **Stop**, **Pânico** e **Atualizar** continuam disponíveis
e sobem ao master, então um Stop no slave para o show inteiro.

Em **Independente**, o link fica ligado só para saúde e alertas: o master não
envia nada a esse slave nem gera alerta por ele, e o que o operador faz no
slave roda só naquele computador. O Controle de palco e o painel do Live do
master mostram a etiqueta **Independente** ao lado desse computador; a etiqueta
não muda o estado **OK** / **INSTÁVEL** / **CAÍDO**. Voltar para **Segue tudo**
ou **Segue transporte** trava o slave de novo e o master volta a enviar os
comandos.

Um slave que rodava uma versão antiga com a opção **Corrigir agulha
automaticamente no slave** mantém a escolha: marcada vira **Segue tudo**,
desmarcada vira **Segue transporte**.

### Um celular não é um segundo computador

Um celular ou tablet que abre a página do Controle de palco é um
**controlador** do computador principal: ele entra na sessão do principal e vê
o setlist do principal. O pareamento serve para uma segunda máquina rodando
Live, não para um celular. O macOS é suportado como segundo computador de
forma experimental; o Windows é a plataforma validada.

### O segundo caminho do celular

Um celular controlador no master também fala direto com cada slave pareado, ao
lado do repasse do master. Cada play, stop ou salto que o celular manda
vai ao master, que repassa aos slaves como antes; o master então entrega ao
celular o mesmo comando, e o celular o repete a cada slave com o mesmo id. Um
slave que ouve o comando duas vezes o executa uma vez. Com um master e dois ou
três slaves, o celular abre uma conexão direta por slave. Um Play com a
contagem de um compasso chega aos slaves só pelo master.

O selo acima do transporte diz quantos caminhos o celular tem:

- **Dois caminhos**: o master e cada slave que segue respondem ao celular.
- **Um caminho só**: o master ou pelo menos um slave não responde direto ao celular. Os comandos seguem pelo master; nada quebra.

Se o master cair no meio do show, o celular mantém **Stop** e **Play** para os
slaves que ainda alcança, e a linha de status diz "Computador principal fora de
alcance — Play e Stop vão direto aos slaves". Saltos precisam do master, porque só o
master sabe onde uma música cai em cada slave.
Nesse modo o celular move só os slaves: se só o celular perdeu o master e o
master segue tocando, pare o master no próprio computador. Um Stop vai só
para os slaves que o celular alcança naquele momento: um slave fora do alcance
mostra `SLAVE AINDA NÃO PAROU` na hora, e o Stop não é enviado a ele depois,
então nunca para um slave que já esteja tocando de propósito. Pare esse slave
no próprio computador, ou segure Stop de novo quando ele voltar a responder.

O caminho direto precisa de duas coisas em cada slave: um pareamento feito com
o RC Setlist 1.3.0 ou mais novo (um slave pareado antes fica só no caminho do
master; desfaça o pareamento e pareie de novo) e o certificado do slave
instalado no celular. Cada computador tem o seu certificado: leia com o celular
o QR do cartão **Certificado** do painel do Live de cada slave, como fez com o
master. Um slave em **Independente** não recebe nada do celular, como não
recebe do master.

## Performance

Abra `/performance` para uma tela de alto contraste, principalmente de leitura.
Ela mostra música e seção atuais/próximas, timecode, compasso/tempo, BPM/click
e o contexto da letra.

Pressione `F` ou use o botão de tela cheia. Quando houver suporte, o Screen
Wake Lock permanece ativo durante a tela cheia e é liberado ao sair.

## Letras

Use somente texto original, licenciado ou autorizado.

O RC Setlist aceita linhas LRC sincronizadas:

```text
[00:00.00] Primeira linha
[00:04.50] Segunda linha
```

O seletor de músicas no topo da janela de letras vale para **Criar**,
**Sincronizar** e **Editar**, e abre na música atual do Arrangement. As letras
já existentes dessa música carregam sozinhas. Você pode colar linhas, avançar
por elas enquanto o áudio toca, editar os timestamps e salvar. Inspecionar outra
música na janela não substitui a linha sincronizada da música que está
aparecendo no Controle de palco. O texto fica no perfil ativo. Texto simples
também é aceito para exibição sequencial.

## Ordem e CSV

A ordem personalizada é um estado de apresentação; ela não move locators
dentro do Live Set. O CSV inclui uma linha por música visível com o `setlist`
ativo, `start_beat`, BPM declarado, duração numérica e legível,
`sections_count`, nomes em `sections`, ações em `automations` e `lyric_lines`.
Ele não inventa tom, fórmula de compasso por música, contagem de execuções nem
histórico da última reprodução. O arquivo usa ponto e vírgula com BOM UTF-8
para compatibilidade com planilhas, é salvo no diretório do perfil ativo na
pasta `exports/` e é enviado para os Downloads do navegador.

## Início automático

O painel pode lembrar se o servidor local deve iniciar com a extensão. Deixe
essa opção desligada quando o serviço de rede só deva rodar em ensaios ou
shows.

## Prática segura

- Ensaie o Live Set e a versão exata da extensão antes de uma apresentação.
- Mantenha host e controle em uma rede dedicada e confiável.
- Salve um setlist alternativo fora do RC Setlist.
- Não troque perfil, rede ou instalação do AbletonOSC durante o show.
- Confira perfil ativo e trava de transporte antes de liberar o controle.

O RC Setlist lê locators do Arrangement. O Session View não é suportado. Os
links locais do Controle de palco e da Performance usam HTTPS.

## Automação de tempo desenhada no Live

Se o seu Arrangement tem automação de andamento desenhada na faixa master,
mantenha a opção **Definir o tempo do Live ao pular** **desligada** no painel do
Live. A opção já vem desligada por padrão.

Um salto explícito pode aplicar o andamento de destino ao Live antes de mover o
cursor. Escrever `song.tempo` sobrepõe a automação de andamento nativa do Live:
o arranjo para de seguir o envelope desenhado até que você clique no botão
**Re-Enable Automation** na barra de transporte. Um salto no meio do show
seguraria esse andamento até o fim do set.

O RC Setlist monitora isso: quando o andamento reportado pelo Live diverge da
tag `[bpm N]` declarada para aquele trecho, a extensão identifica que o
andamento é controlado pelo arranjo e suspende a escrita de tempo, mesmo que a
opção esteja ligada no painel.

A tag `[bpm N]` diz ao RC Setlist como medir a duração. Ela não impõe esse
andamento ao Live. Declarar o BPM das músicas é seguro em projetos com
automação de andamento, e é o que converte uma estimativa de duração em uma
duração exata.

Ligue essa opção apenas quando as tags forem a fonte primária de andamento do
seu show e o Arrangement não contiver envelopes de automação de tempo.

## Como o RC Setlist reconhece as suas músicas

**O locator do Ableton é a única fonte da identidade da música.** O RC Setlist
identifica uma música por nome e posição, nessa ordem:

- Renomeie uma música e ela continua a mesma: a posição não mudou.
- Mova o marcador para outro compasso e ela continua a mesma: o nome não mudou.
- Altere ambos simultaneamente e ela será tratada como uma nova música.

Tudo o que o RC Setlist armazena externamente ao projeto do Live respeita essa
identidade. Exclua um locator por engano e recrie-o, e o RC Setlist restaura os
dados que guardou.

O raciocínio completo está em
[docs/architecture/song-identity.md](../architecture/song-identity.md).
