# Notas da versão RC Setlist 1.4.0

**Data de lançamento:** 2026-11-28
**Linha de versões suportada:** `1.4.x`
**Também disponível em inglês:** [`../RELEASE-NOTES-1.4.0.md`](../RELEASE-NOTES-1.4.0.md)

O Windows é a plataforma validada; o macOS é experimental. Esta versão dá ao
celular controlador um segundo caminho até os slaves, para que um show com um
master e dois ou três slaves siga quando um link fica fraco, e mantenha o
**Stop** quando o próprio master cai. O [guia de uso](USER-GUIDE.md) descreve
os dois caminhos, e a [solução de problemas](TROUBLESHOOTING.md) diz o que
fazer quando o celular mostra **Um caminho só**.

## Novidades

- **O segundo caminho do celular.** Um celular controlador no master abre uma conexão direta com cada slave pareado, ao lado do repasse do master. Cada play, stop ou salto que o celular manda vai ao master, que repassa aos slaves como antes; o master então entrega ao celular o mesmo comando, e o celular o repete a cada slave com o mesmo id. Um slave que ouve o comando pelos dois caminhos o executa uma vez.
- **Dois caminhos / Um caminho só.** Um selo acima do transporte diz se o master e cada slave que segue respondem direto ao celular. **Um caminho só** quer dizer que os comandos seguem pelo master; nada quebra.
- **Stop e Play sem o master.** Se o master cair no meio do show, o Controle de palco mantém **Stop** e **Play** para os slaves que o celular ainda alcança, sem a tela de conexão perdida, e diz "Computador principal fora de alcance — Play e Stop vão direto aos slaves". Saltos esperam o master, porque só o master sabe onde uma música cai em cada slave. Um slave que o celular não alcança mostra `SLAVE AINDA NÃO PAROU` na hora, e um que não confirma um Stop direto em `1,5 s` também; um Stop nunca é enviado a um slave depois.
- **Confirmações diretas.** A confirmação direta de um slave mostra **Executou** no tique daquele computador e limpa um alerta posterior do master para o mesmo comando.
- **Parear com um clique.** Cada computador escolhe o próprio papel no cartão **Segundo computador**: **Master**, o padrão, ou **Slave**. A escolha fica salva. Um computador em modo Slave aparece no master em **Prontos para parear** com um botão **Tornar slave**, e um clique o pareia: sem código e sem nada para confirmar no slave. Depois de pareado, o slave recusa todo pedido até o pareamento ser desfeito no slave. Um slave que desfaz o pareamento, com **Desfazer** ou escolhendo **Master**, troca as credenciais que o master dele recebeu, então o master antigo é desconectado e não volta. Qualquer pessoa na mesma rede pode pegar um computador em modo Slave que ainda não foi pareado, então numa rede compartilhada pareie com o código, que continua funcionando como antes.

## O que o caminho direto precisa

- Um pareamento feito com o RC Setlist 1.3.0 ou mais novo. Um slave pareado com uma versão anterior fica só no caminho do master: desfaça o pareamento e pareie de novo.
- O certificado do slave no celular. Cada computador tem o seu certificado: leia com o celular o QR do cartão **Certificado** do painel do Live de cada slave, como fez com o master.
- O celular e os slaves na mesma rede local.

Um slave em **Independente** não recebe nada do celular, como não recebe do
master. Uma página só de leitura nunca abre o caminho direto.

## Atualização

Nada a migrar; a pasta de dados e os pareamentos ficam. O Live não instala por
cima de uma pasta de extensão que já existe: remova o RC Setlist nas
configurações de extensões do Live e depois abra o `.ablx`. Instale a 1.4.0 no
master e em cada slave. O protocolo do link não mudou, então um slave na 1.3.0
ainda segue um master na 1.4.0, mas rode a mesma versão em todos os
computadores. O Remote Script RC Bridge não mudou; não é preciso reinstalá-lo.
Parear com um clique precisa da 1.4.0 nos dois computadores; um slave mais
antigo pareia com o código.
