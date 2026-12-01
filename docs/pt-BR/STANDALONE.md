# O app RC Setlist

O app RC Setlist é o setlist do Ableton Live numa janela própria. Ele roda ao
lado do Live no Windows e no Mac, fala com o Live pelo RC Bridge e serve as
mesmas páginas de celular da extensão.

## Instalar

**Windows.** Rode `RC-Setlist-Setup-1.4.0.exe`. O instalador mostra o
contrato de uso, deixa escolher a pasta e abre o app no fim.

**Mac.** Descompacte `RC-Setlist-Mac-arm64.zip` (Apple Silicon) ou
`RC-Setlist-Mac-x64.zip` (Intel) e arraste o **RC Setlist** para Aplicativos.

## Configurar o Live

Depois de ativado, o app pergunta se você quer configurar o Live agora:

1. **Instalar o RC Bridge.** O app copia o RC Bridge dele para a User Library
   do Live.
2. **Escolher no Live.** Abra o Live (ou reinicie), vá em Preferências > Tempo & MIDI e escolha **RCBridge** como Control Surface, com Input e Output
   em None. O app fica olhando e avisa quando o Live responde.
3. **Permitir a rede.** Se o Windows ou o Mac perguntar se o RC Setlist pode
   usar a rede, permita nas redes privadas: é por ela que os celulares e os
   outros computadores chegam ao app.

A configuração pode rodar de novo em Ajustes > Configurar o Live.

## Marcar as músicas

Cada música é um locator no Arranjo. Uma seção é `MÚSICA > SEÇÃO` ou
`> SEÇÃO`. Tags no nome do locator mudam como ele toca: `[loop]`,
`[loop 2x]`, `[stop]`, `[skip]`, `[click]`, `[click off]`, `[bpm 120]`.

## As abas

- **Show** toca o set. Toque numa música ou seção para pular; o pulo espera a
  quantização da caixa. O Play responde na hora; Parar e os outros botões do
  transporte pedem para segurar. O cadeado trava o painel. O lápis liga a
  edição: arraste uma música pela alça para mudar a ordem, clique duas vezes
  para editar nome, cor, tempo, click, loop, notas e letra.
- **Setlists** escolhe, cria, renomeia e restaura setlists, e importa um
  pacote `.rcsetlist` ou o setlist do master.
- **Ajustes** tem o RC Bridge no Live, as opções (tempo ao pular, Ableton
  Link, sincronizar Start/Stop, idioma), os atalhos de MIDI e teclado, a
  licença, a ajuda, os registros e o sobre.
- **Rede** tem o servidor deste computador, os QR dos celulares, os
  computadores (um master e os slaves, e como cada slave segue: tudo, só o
  transporte ou independente), o endereço e o certificado.

## Licença

Na primeira vez, o app pede uma chave: a do recibo do Gumroad ou uma chave de
teste grátis da página do trial. Toque **Ativar**: a chave vale para um
computador e funciona offline depois de ativada. Para levar a outro computador,
toque **Desativar neste computador** em Ajustes > Licença e escreva para o
suporte mostrado ali, que libera a chave para o computador novo. Uma chave de
teste grátis libera o app pelos dias mostrados.

## Atualizações

Quando sai uma versão nova, o app avisa e mostra em Ajustes. Baixe de novo
pelo link do recibo do Gumroad, ou pela sua biblioteca no Gumroad, e instale
por cima: setlists, licença e ajustes ficam.

## Quando algo não funciona

- **O app diz que não há conexão com o Live.** Confira se o RCBridge é a
  Control Surface nas preferências do Live, ou rode Ajustes > Configurar o
  Live de novo.
- **O Start/Stop do Link não faz nada.** Instale o RC Bridge de novo em Ajustes
  e reinicie o Live: o Start/Stop pede o RC Bridge 1.1.0.
- **O celular não abre a página.** O celular precisa estar na mesma rede e o app
  precisa ter permissão nas redes privadas. Instale o certificado uma vez por
  celular em Rede.
- **Registros.** Ajustes > Registros mostra as últimas linhas e o arquivo.
- **Relatar um problema.** Ajustes > Relatar um problema mostra tudo o que
  vai junto (versões, sistema, estado do Live, formato do set sem nomes,
  últimos comandos, quedas, lentidão, avisos de configuração, erros e as
  últimas linhas dos registros, sem seu nome de usuário) e envia em particular
  para o desenvolvedor. Depois de um sim, as falhas também podem ir sozinhas;
  desligue em Ajustes > Opções. Sem internet, aperte Copiar e mande por e-mail
  para o suporte.
