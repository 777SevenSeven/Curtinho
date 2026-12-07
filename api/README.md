# API do CURTINHO

O GitHub Pages hospeda apenas os arquivos estáticos. Este Worker faz as chamadas autenticadas ao TMDB sem expor o token no navegador.

## Configuração

1. Crie uma conta no TMDB e obtenha o **API Read Access Token** nas configurações de API.
2. Crie uma conta Cloudflare e instale/execute Wrangler pelo terminal.
3. Em `wrangler.toml`, substitua `https://YOUR-GITHUB-USER.github.io` pela origem do site publicado. Para um repositório de projeto, a origem continua sendo `https://SEU-USUARIO.github.io` (sem o caminho do repositório).
4. Configure o binding D1 conforme a seção abaixo. O Cron de cinco minutos já está declarado em `api/wrangler.toml`.
5. Antes do deploy, confirme que o segredo `TMDB_ACCESS_TOKEN` já está configurado no Worker. Este procedimento não altera secrets.
6. Publique o Worker e copie a URL `workers.dev` para `apiBaseUrl` em `js/api-config.js`.
7. Sirva o site localmente por `http://localhost:5500` ou `http://127.0.0.1:5500` durante o desenvolvimento. `file://` não é uma origem permitida pelo CORS.

O Worker expõe `GET /api/search?query=...&region=BR`, `GET /api/tv/{id}?region=BR` e `GET /api/catalog?snapshot=1&region=BR`. A busca continua consultando o TMDB; catálogo e coleções usam um snapshot estático, sem buscas individuais por card. O snapshot tem no máximo 80 títulos. O navegador guarda a resposta até a próxima atualização mensal e aplica localmente filtros, ordenação e paginação. Assim, ordenar por duração ou popularidade considera o conjunto completo, sem uma chamada por página ou card. A página do catálogo renderiza 20 cards por página e carrega pôsteres sob demanda. A preferência de um serviço principal escolhida no onboarding define o filtro inicial do catálogo e prioriza títulos disponíveis nele na landing e nos resultados da busca, usando os dados já carregados; sem preferência, todos os serviços continuam incluídos.

## Índice global do catálogo

O catálogo precisa do D1 e do Cron para ficar disponível. A sincronização seleciona até 20 títulos populares, 20 sitcoms, 20 documentários, 10 animes e 10 doramas — no máximo 80 títulos distintos, pois algumas seleções podem se sobrepor. Busca metadados e provedores e calcula runtimes a partir dos episódios. A atualização mensal reconstrói o índice de trabalho, sem alterar o snapshot que já está publicado. O índice inicial pode levar horas; até terminar, `/api/catalog` responde `503` explicitamente. A landing page monta suas coleções com esse conjunto mensal e o navegador o mantém até o próximo ciclo. A versão publicada anterior continua disponível durante a atualização. Detalhes e temporadas são tentados até três vezes; se as chamadas falharem, o snapshot não é substituído e uma nova tentativa é agendada para 24 horas depois. Dados de runtime ausentes em respostas válidas continuam sinalizados como incompletos e ficam no fim do catálogo. Falhas inesperadas de execução recebem retry após 15 minutos.

Crie o banco:

```powershell
npx wrangler@latest d1 create curtinho-catalog --config api/wrangler.toml
```

Adicione ao `api/wrangler.toml` o binding usando o `database_id` retornado:

```toml
[[d1_databases]]
binding = "CATALOG_DB"
database_name = "curtinho-catalog"
database_id = "COLE_AQUI_O_DATABASE_ID"
migrations_dir = "migrations"
```

Aplique todas as migrações no banco remoto e confira o estado inicial:

```powershell
npx wrangler@latest d1 migrations apply curtinho-catalog --remote --config api/wrangler.toml
npx wrangler@latest d1 execute curtinho-catalog --remote --command "SELECT key, value FROM catalog_sync_state WHERE key IN ('ready', 'sync_lock', 'next_refresh_at', 'active_snapshot_version')" --config api/wrangler.toml
npx wrangler@latest deploy --config api/wrangler.toml
```

O Cron é executado a cada cinco minutos para avançar o processamento em lotes, mas não consulta a TMDB enquanto o snapshot mensal ainda está válido. Durante a atualização, cada execução processa no máximo uma consulta `discover`, dois títulos (detalhes e provedores) e seis temporadas; a busca da keyword de sitcom ocorre somente se ela ainda não estiver registrada. As respostas de detalhes/provedores/temporadas são cacheadas no Worker por 24 horas. O lock no D1 impede que execuções sobrepostas processem o mesmo lote, e erros inesperados recebem backoff de 15 minutos. A publicação troca a versão ativa e remove a anterior no mesmo `D1.batch`; uma falha antes ou durante o batch mantém a versão publicada anterior. Falhas repetidas ou uma atualização vazia não publicam o resultado e são tentadas novamente mais tarde.

Após o deploy, a primeira indexação é incremental e pode levar horas. Confirme que `ready` chegou a `1`, que `active_snapshot_version` não está vazio e que o endpoint de catálogo retorna o total esperado. A configuração deste repositório não contém o `database_id`; portanto, substitua o placeholder pelo ID retornado ao criar o D1. Não publique antes de aplicar as migrações `0001` e `0002`.

## Limites de tráfego

O navegador reutiliza o snapshot localmente até a próxima atualização mensal. Se a API falhar por erro de rede, `429` ou `5xx`, o frontend pode continuar usando o último cache, mesmo expirado; erros `4xx` de configuração/solicitação continuam sendo exibidos. O armazenamento pode ser limpo, indisponível ou não estar sincronizado entre dispositivos. O Worker também impõe um teto global de 5.000 solicitações de snapshot por dia; ao atingir esse limite, responde `429` até o próximo dia UTC. Portanto, o teto é de solicitações ao catálogo, não uma previsão nem uma garantia de quantidade de pessoas: vários dispositivos, cache limpo e clientes automatizados também consomem essa cota. O rate limiter existente limita a API a 60 solicitações por minuto por IP, incluindo busca e detalhes. Esses limites reduzem consumo, mas não garantem disponibilidade diante de picos ou abuso distribuído; acompanhe o uso no painel Cloudflare.

## Dados e atribuição

A duração é calculada a partir dos runtimes individuais retornados pelos endpoints de temporada do TMDB. A média considera apenas episódios com duração disponível; a estimativa total e as estimativas por temporada somam esses runtimes, sem preencher dados ausentes. `runtimeEpisodeCount` informa quantos episódios contribuíram para os cálculos. Os detalhes da série, provedores e temporadas são armazenados no cache de borda por até 24 horas.

Provedores de streaming são dados da JustWatch fornecidos via TMDB e variam por região. O Worker exibe apenas serviços principais reconhecidos (como Netflix, Prime Video, Disney+, Crunchyroll, Hulu, Max, Apple TV+, Paramount+, Globoplay, Telecine e MUBI); planos com anúncios, canais adicionais e outros provedores não são listados.

O site deve exibir a marca TMDB e o aviso exigido pelos [termos de uso da API](https://www.themoviedb.org/api-terms-of-use). A atribuição JustWatch também é obrigatória para mostrar provedores. O uso comercial do TMDB exige um acordo escrito separado.
