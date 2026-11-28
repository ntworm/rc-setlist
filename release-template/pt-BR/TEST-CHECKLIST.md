# Checklist de lançamento — RC Setlist 1.4.0

Use uma cópia de um Live Set e uma **rede local confiável / LAN**. Não faça o
primeiro teste durante um show real.

## Instalação

- [ ] Ableton Live 12.4.5+ Suite Beta abre normalmente.
- [ ] `RC-Bridge/Install-RC-Bridge.cmd` (ou `Install RC Bridge.command`) roda e
      mostra o caminho de instalação; `RCBridge/__init__.py` existe diretamente
      dentro de `User Library/Remote Scripts/RCBridge`.
- [ ] RCBridge aparece e está selecionado como Control Surface.
- [ ] Depois de Iniciar, a linha OSC do painel do RC Setlist diz
      `via RC Bridge 1.0.0 na porta 11020`.
- [ ] Com um AbletonOSC comum selecionado no lugar, a linha OSC diz
      `via AbletonOSC na porta 11000` e o transporte continua funcionando.
- [ ] `RC-Setlist-1.4.0.ablx` instala sem erro.
- [ ] Em dados limpos, o primeiro **Iniciar** cria o perfil padrão e sobe o servidor sem erro de persistência.
- [ ] **Extensões > RC Setlist** abre o painel correto e mostra a versão 1.4.0.

## Idioma

- [ ] O painel, o Controle de Palco e a Performance iniciam em inglês.
- [ ] **Português (Brasil)** traduz os rótulos sem alterar músicas, seções, letras ou cifras.
- [ ] O idioma escolhido permanece depois de recarregar a página e reiniciar a extensão.
- [ ] Voltar ao inglês preserva música, seção e transporte ativos.

## Primeiro uso

- [ ] O servidor inicia e mostra URL/QR local.
- [ ] O guia de instalação/troubleshooting explica que `ERR_CERT_AUTHORITY_INVALID` é o aviso esperado para o certificado local autoassinado; continue somente se o endereço for exatamente o IP mostrado no painel do Live em uma LAN confiável.
- [ ] `https://localhost:4444/setlist` abre após aceitar o certificado local uma vez neste navegador/aparelho.
- [ ] Outro dispositivo na mesma LAN abre a URL mostrada pelo painel.
- [ ] `/performance` abre em tela cheia sem rolagem horizontal.

## Set fictício

Crie um Arrangement descartável com estes locators, nesta ordem:

```text
TESTE 01 [bpm 120] [click]
TESTE 01 > VERSO
[loop 2x]
TESTE 01 > FINAL
[stop]
TESTE 02 [bpm 128] [click off]
TESTE 02 > REFRÃO
```

- [ ] Os dois locators que contêm somente tags aparecem como seções de
      automação dentro de TESTE 01, e não como músicas vazias.
- [ ] Adicione `TESTE 01B` entre TESTE 01 e TESTE 02; **Atualizar** deve
      colocá-lo na posição cronológica em vez de anexá-lo ao final.
- [ ] A duração aparece em cada música e a duração total do setlist é atualizada.
- [ ] BPM, click, `[loop 2x]` e `[stop]` funcionam como documentado.
- [ ] Anterior/Próxima exigem o hold de segurança.
- [ ] Play, Stop, saltos, click e Atualizar enviam comandos reais ao Live.
- [ ] A quantização aguarda confirmação do Live.
- [ ] **Controle de Palco** e **Tela de Performance** abrem pelo painel do Live.
- [ ] Texto LRC autorizado ou fictício acompanha o transporte.
- [ ] Letras antigas ausentes migram sem apagar a pasta anterior ou sobrescrever letras novas.
- [ ] O CSV abre em UTF-8, identifica o setlist atual e inclui
      `sections_count`, nomes em `sections`, ações em `automations` e `lyric_lines`.

## Persistência e falhas

- [ ] Perfil, ordem, idioma e início automático sobrevivem ao reinício do Live.
- [ ] Com o transporte parado, criar, selecionar e renomear um segundo Active
      Setlist; depois excluir esse setlist enquanto estiver inativo e restaurar pela
      lixeira recuperável.
- [ ] No celular, o campo de rename mantém teclado e foco com o Live parado, e
      Enter confirma o novo nome.
- [ ] Um setlist criado neste Live Set não aparece ao abrir outro `.als` salvo;
      reabrir o primeiro Set recupera esse setlist.
- [ ] Uma queda breve mostra reconexão sem inventar dados.
- [ ] Sem nenhuma control surface selecionada, a interface falha de forma compreensível.
- [ ] **Verificar OSC** distingue parado, aguardando, conectado, interrompido e
      porta de retorno OSC ocupada com um rótulo compacto.
- [ ] O token completo do controle não aparece em nenhuma captura pública.

## Dois computadores

- [ ] Com o slave em duas interfaces de rede na mesma sub-rede, **Prontos para
      parear** mostra um endereço que responde.
- [ ] Master e slave rodam a 1.4.0; cada linha de link chega a **OK** depois
      dos 20 s de aquecimento.
- [ ] Tirar o cabo de rede deixa o link **CAÍDO** em até 3 s e abre o alarme
      em tela cheia; o **Stop** funciona acima dele e **Dispensar alarme**
      deixa o selo vermelho acima do transporte.
- [ ] Um Play ou salto no master executa uma única vez em cada slave e mostra o
      selo Executou no Controle de palco.
- [ ] Parado com o slave em outro marcador, o slave vai para a posição do master
      em **Segue tudo** e só alerta em **Segue transporte**.
- [ ] Em **Segue tudo** e **Segue transporte**, o Controle de palco do slave não
      dá play nem salta, e um Stop no slave para o master e todos os slaves.
- [ ] Em **Independente**, o master mostra a etiqueta **Independente** e não
      envia nada a esse slave, e o Controle de palco do slave navega sozinho.
- [ ] Com um computador na 1.2.x pareado, o computador na 1.4.0 mostra
      **VERSÕES DIFERENTES** e nenhum comando passa entre eles.
- [ ] Com o certificado de cada slave no celular, um celular controlador no
      master mostra **Dois caminhos**; um Play ou salto pelo celular executa uma
      única vez em cada slave.
- [ ] Sem o certificado de um slave no celular, o celular mostra **Um caminho
      só** e os comandos ainda chegam a esse slave pelo master.
- [ ] Fechar o RC Setlist no master durante o play: o celular diz
      _Computador principal fora de alcance_ e um **Stop** segurado para todos os slaves
      que ele alcança.

## Aprovação

- [ ] Windows verificado no computador de lançamento.
- [ ] macOS continua experimental se não houver teste em hardware real.
- [ ] Landing, documentação inglês/PT-BR, kit e changelog conferidos.
- [ ] SHA-256 do `.ablx` confere com `SHA256SUMS.txt`.
- [ ] Resultado final registrado antes de publicar no GitHub.
