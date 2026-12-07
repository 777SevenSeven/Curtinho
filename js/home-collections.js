document.addEventListener("DOMContentLoaded", () => {
    const collections = [
        {
            key: "sitcom",
            gridId: "homeSitcomCollection",
            statusId: "homeSitcomStatus",
            badgeClass: "text-bg-warning",
            badgeText: "Sitcom",
            matches: (show) => show.isSitcom
        },
        {
            key: "documentary",
            gridId: "homeDocumentaryCollection",
            statusId: "homeDocumentaryStatus",
            badgeClass: "text-bg-info",
            badgeText: "Documentário",
            matches: (show) => show.genreIds.includes(99)
        }
    ];
    const createCard = (show, collection) => {
        const column = document.createElement("div");
        column.className = "col";

        const article = document.createElement("article");
        article.className = "card h-100 series-card";
        article.dataset.tmdbId = String(show.id);

        const link = document.createElement("a");
        link.className = "series-card-link home-collection-card-link text-body text-decoration-none";
        link.href = `pages/serie.html?id=${encodeURIComponent(show.id)}`;
        link.setAttribute("aria-label", `Ver detalhes de ${show.title}`);

        const poster = document.createElement("img");
        poster.className = "card-img-top series-poster";
        poster.alt = `Pôster de ${show.title}`;
        poster.loading = "lazy";
        poster.decoding = "async";
        if (show.posterUrl) {
            poster.src = show.posterUrl;
        }

        const body = document.createElement("div");
        body.className = "card-body p-2 p-md-3";

        const badge = document.createElement("span");
        badge.className = `badge ${collection.badgeClass} mb-2`;
        badge.textContent = collection.badgeText;

        const title = document.createElement("h4");
        title.className = "card-title fs-6 fw-bold";
        title.dataset.fullText = show.title;
        title.textContent = show.title;

        const metadata = document.createElement("p");
        metadata.className = "small text-body-secondary mb-2";
        const seasons = Number.isFinite(show.seasonsCount) && show.seasonsCount > 0
            ? `${show.seasonsCount} ${show.seasonsCount === 1 ? "temporada" : "temporadas"}`
            : "";
        const episodes = Number.isFinite(show.episodeCount) && show.episodeCount > 0
            ? `${show.episodeCount} ${show.episodeCount === 1 ? "episódio" : "episódios"}`
            : "";
        metadata.textContent = [show.year || "Ano não informado", seasons, episodes]
            .filter(Boolean)
            .join(" · ");

        const duration = document.createElement("p");
        duration.className = "fw-semibold small mb-0 home-collection-duration";
        duration.textContent = show.runtimeComplete &&
            Number.isFinite(show.estimatedMinutes) &&
            show.estimatedMinutes > 0
            ? `${Math.round(show.estimatedMinutes / 60)}h`
            : "Duração indisponível";

        const provider = document.createElement("div");
        provider.className = "series-card-provider";
        const primaryProvider = window.CurtinhoProviders.list(show.providers)[0];
        if (primaryProvider?.logoUrl) {
            const logo = document.createElement("img");
            logo.src = primaryProvider.logoUrl;
            logo.alt = "";
            logo.loading = "lazy";
            logo.setAttribute("aria-hidden", "true");
            provider.append(logo);
        }
        provider.append(
            document.createTextNode(primaryProvider?.name || "Streaming não informado no Brasil")
        );

        const attribution = document.createElement("small");
        attribution.className = "series-card-attribution";
        attribution.textContent = "Dados: TMDB · Streaming: JustWatch";

        body.append(badge, title, metadata, provider, duration, attribution);
        link.append(poster, body);
        article.append(link);
        column.append(article);

        return column;
    };

    let catalogShows = [];
    let catalogLoaded = false;

    const renderCollection = (collection) => {
        const grid = document.getElementById(collection.gridId);
        const status = document.getElementById(collection.statusId);
        if (!grid || !status) {
            console.error(`A marcação da coleção "${collection.key}" está incompleta.`);
            return false;
        }
        if (!catalogLoaded) {
            return false;
        }

        const preferredService = window.CurtinhoProviders.getPreferredService();
        const shows = catalogShows
            .filter(collection.matches)
            .filter((show) => !preferredService ||
                window.CurtinhoProviders.matchesService(show.providers, preferredService))
            .slice(0, 4);
        grid.replaceChildren();
        status.classList.remove("text-danger");

        if (!shows.length) {
            status.textContent = preferredService
                ? `Nenhum título desta coleção disponível em ${preferredService} no catálogo atual.`
                : "Nenhum título encontrado para esta coleção.";
            return true;
        }

        grid.replaceChildren(...shows.map((show) => createCard(show, collection)));
        status.classList.remove("text-danger");
        status.textContent = `${shows.length} títulos na coleção.`;
        return true;
    };

    const renderCollections = () => {
        collections.forEach(renderCollection);
    };

    const loadCollections = async () => {
        try {
            const response = await window.CurtinhoApi.catalogSnapshot();
            if (!response || !Array.isArray(response.results)) {
                throw new Error("O catálogo retornou uma resposta inválida.");
            }
            catalogShows = response.results;
            catalogLoaded = true;
            renderCollections();
        } catch (error) {
            collections.forEach((collection) => {
                const status = document.getElementById(collection.statusId);
                if (!status) {
                    return;
                }
                console.error(`Não foi possível carregar a coleção "${collection.key}".`, error);
                status.classList.add("text-danger");
                status.textContent = error.message || "Não foi possível carregar esta coleção.";
            });
        }
    };

    window.addEventListener("curtinho:streaming-preference-changed", renderCollections);

    if (!window.CurtinhoApi?.isConfigured) {
        collections.forEach((collection) => {
            const status = document.getElementById(collection.statusId);
            if (status) {
                status.classList.add("text-danger");
                status.textContent = "A API ainda não foi configurada.";
            }
        });
        return;
    }

    loadCollections();
});
