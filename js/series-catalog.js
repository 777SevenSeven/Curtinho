document.addEventListener("DOMContentLoaded", () => {
    if (!window.CurtinhoApi?.isConfigured) {
        return;
    }

    const asianCountries = new Set(["KR", "JP", "CN", "TH"]);
    const streamingServices = ["Netflix", "Prime Video", "Disney+", "Max"];
    const comparePopularity = (left, right) =>
        (right.popularity || 0) - (left.popularity || 0);
    const collections = [
        {
            sectionId: "series",
            count: 4,
            badge: "Em alta",
            matches: (show) => !show.genreIds.includes(16)
        },
        {
            sectionId: "streaming-featured",
            count: 4,
            badge: "Destaque",
            matches: () => true,
            select: selectStreamingFeatured
        },
        {
            sectionId: "weekend-marathons",
            count: 6,
            badge: "Maratona curta",
            matches: (show) => show.runtimeComplete &&
                Number.isFinite(show.estimatedMinutes) &&
                show.estimatedMinutes > 0,
            sort: (left, right) =>
                left.estimatedMinutes - right.estimatedMinutes || comparePopularity(left, right)
        },
        {
            sectionId: "doramas",
            count: 6,
            badge: "Dorama",
            matches: (show) => show.originCountries.some((country) =>
                asianCountries.has(country)
            ) && !show.genreIds.includes(16)
        },
        {
            sectionId: "animes",
            count: 6,
            badge: "Anime",
            matches: (show) => show.originalLanguage === "ja" &&
                show.genreIds.includes(16)
        }
    ];

    function selectStreamingFeatured(shows, preferredService) {
        if (preferredService) {
            return shows.slice(0, 4);
        }

        const selected = [];
        streamingServices.forEach((service) => {
            const show = shows.find((candidate) =>
                window.CurtinhoProviders.matchesService(candidate.providers, service) &&
                !selected.some((selectedShow) => selectedShow.id === candidate.id)
            );
            if (show) {
                selected.push(show);
            }
        });

        shows.forEach((show) => {
            if (selected.length >= 4) {
                return;
            }
            if (!selected.some((selectedShow) => selectedShow.id === show.id)) {
                selected.push(show);
            }
        });
        return selected;
    }

    const createCard = (show, badgeText) => {
        const column = document.createElement("div");
        column.className = "col";

        const article = document.createElement("article");
        article.className = "card h-100 series-card";
        article.dataset.tmdbId = String(show.id);

        const link = document.createElement("a");
        link.className = "series-card-link text-body text-decoration-none";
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
        badge.className = "badge text-bg-primary mb-2";
        badge.textContent = badgeText;

        const title = document.createElement("h5");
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
        metadata.textContent = [
            show.year || "Ano não informado",
            seasons,
            episodes
        ].filter(Boolean).join(" · ");

        const preferredService = window.CurtinhoProviders.getPreferredService();
        const providers = window.CurtinhoProviders.list(show.providers);
        const primaryProvider = providers.find((provider) =>
            provider.name === preferredService
        ) || providers[0];
        const provider = document.createElement("div");
        provider.className = "series-card-provider";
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

        const duration = document.createElement("p");
        duration.className = "fw-semibold small mb-0";
        duration.textContent = show.runtimeComplete &&
            Number.isFinite(show.estimatedMinutes) &&
            show.estimatedMinutes > 0
            ? `${Math.round(show.estimatedMinutes / 60)}h`
            : "Duração indisponível";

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

    const renderCollections = () => {
        const preferredService = window.CurtinhoProviders.getPreferredService();
        const availableShows = catalogShows
            .filter((show) => !preferredService ||
                window.CurtinhoProviders.matchesService(show.providers, preferredService))
            .sort(comparePopularity);

        collections.forEach((collection) => {
            const section = document.getElementById(collection.sectionId);
            const grid = section?.querySelector(".series-grid");
            if (!section || !grid) {
                console.error(`A marcação da coleção "${collection.sectionId}" está incompleta.`);
                return;
            }

            const matchingShows = availableShows.filter(collection.matches);
            const shows = collection.select
                ? collection.select(matchingShows, preferredService)
                : matchingShows.sort(collection.sort || comparePopularity).slice(0, collection.count);
            grid.replaceChildren(...shows.map((show) => createCard(show, collection.badge)));

            section.hidden = shows.length === 0;
            const collectionColumn = section.closest("#colecoes > .col");
            if (collectionColumn) {
                collectionColumn.hidden = section.hidden;
            }
        });
    };

    window.addEventListener("curtinho:streaming-preference-changed", renderCollections);
    window.CurtinhoApi.catalogSnapshot()
        .then((response) => {
            if (!response || !Array.isArray(response.results)) {
                throw new Error("O catálogo retornou uma resposta inválida.");
            }
            catalogShows = response.results;
            const showsById = new Map(
                catalogShows.map((show) => [show.id, show])
            );
            document.dispatchEvent(new CustomEvent("curtinho:catalog-snapshot-loaded", {
                detail: { showsById }
            }));
            renderCollections();
        })
        .catch((error) => {
            console.warn("Não foi possível atualizar as coleções da landing page.", error);
        });
});
