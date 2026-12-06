# API do CURTINHO

O GitHub Pages hospeda apenas os arquivos estáticos. Este Worker faz as chamadas autenticadas ao TMDB sem expor o token no navegador.

## Configuração

1. Crie uma conta no TMDB e obtenha o **API Read Access Token** nas configurações de API.
2. Crie uma conta Cloudflare e instale/execute Wrangler pelo terminal.
3. Em `wrangler.toml`, substitua `https://YOUR-GITHUB-USER.github.io` pela origem do site publicado. Para um repositório de projeto, a origem continua sendo `https://SEU-USUARIO.github.io` (sem o caminho do repositório).
4. Cadastre o token como segredo e publique o Worker:

   ```powershell
   npx wrangler@latest secret put TMDB_ACCESS_TOKEN --config api/wrangler.toml
   npx wrangler@latest deploy --config api/wrangler.toml
   ```

5. Copie a URL `workers.dev` exibida no deploy para `apiBaseUrl` em `js/api-config.js`.
6. Sirva o site localmente por `http://localhost:5500` ou `http://127.0.0.1:5500` durante o desenvolvimento. `file://` não é uma origem permitida pelo CORS.

O Worker expõe `GET /api/search?query=...&region=BR` e `GET /api/tv/{id}?region=BR`. As credenciais ficam apenas como segredo Cloudflare; não as coloque em HTML, JavaScript, GitHub Pages ou commits.

## Dados e atribuição

A estimativa total usa o tempo médio por episódio e a contagem de episódios informados pelo TMDB; pode variar em relação à duração real de cada episódio. Provedores de streaming são dados da JustWatch fornecidos via TMDB e variam por região.

O site deve exibir a marca TMDB e o aviso exigido pelos [termos de uso da API](https://www.themoviedb.org/api-terms-of-use). A atribuição JustWatch também é obrigatória para mostrar provedores. O uso comercial do TMDB exige um acordo escrito separado.
