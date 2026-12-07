document.addEventListener("DOMContentLoaded", () => {
    const form = document.getElementById("catalogFilters");
    const categorySelect = document.getElementById("catalogCategory");
    const genreSelect = document.getElementById("catalogGenre");
    const providerSelect = document.getElementById("catalogProvider");
    const sortSelect = document.getElementById("catalogSort");
    const sortHelp = document.getElementById("catalogSortHelp");
    const status = document.getElementById("catalogStatus");
    const pageStatus = document.getElementById("catalogPageStatus");
    const grid = document.getElementById("catalogGrid");
    const emptyState = document.getElementById("catalogEmpty");
    const pagination = document.getElementById("catalogPagination");
    const pageIndicator = document.getElementById("catalogPageIndicator");
    const previousButton = document.getElementById("catalogPrevious");
    const nextButton = document.getElementById("catalogNext");
    const exploreSitcoms = document.getElementById("exploreSitcoms");

    const genreNames = new Map([
        [16, "Animação"],
        [18, "Drama"],
        [35, "Comédia"],
        [37, "Faroeste"],
        [80, "Crime"],
        [99, "Documentário"],
        [10751, "Família"],
        [10759, "Ação e aventura"],
        [10762, "Infantil"],
        [10763, "Notícias"],
        [10764, "Reality"],
        [10765, "Ficção científica e fantasia"],
        [10766, "Novela"],
        [10767, "Talk show"],
        [10768, "Guerra e política"],
        [9648, "Mistério"]
    ]);
    const providerGroups = new Map([
        ["8", [8]],
        ["119", [9, 119]],
        ["337", [337]],
        ["283", [283]],
        ["15", [15]],
        ["1899", [384, 1899]],
        ["350", [350]],
        ["531", [531]],
        ["307", [307]],
        ["195", [195]],
        ["11", [11]]
    ]);
    const asianCountries = new Set(["KR", "JP", "CN", "TH"]);
    const validCategories = new Set(["all", "series", "anime", "dorama", "sitcom"]);
    const validSorts = new Set([
        "popular-2026",
        "popular",
        "recent",
        "duration-asc",
        "duration-desc",
        "name"
    ]);
    const pageSize = 20;
    let allShows = [];
    let currentPage = 1;
    let totalPages = 1;

    const isDurationSort = () =>
        sortSelect.value === "duration-asc" || sortSelect.value === "duration-desc";

    const formatDuration = (minutes) => {
        if (!Number.isFinite(minutes) || minutes <= 0) {
            return "Duração indisponível";
        }
        return `${Math.round(minutes / 60)}h`;
    };

    const updateAddress = () => {
        const params = new URLSearchParams();
        if (categorySelect.value !== "all") {
            params.set("category", categorySelect.value);
        }
        if (genreSelect.value) {
            params.set("genre", genreSelect.value);
        }
        const preferredProvider = window.CurtinhoProviders.catalogFilterValue();
        if (providerSelect.value !== preferredProvider) {
            params.set("provider", providerSelect.value || "all");
        }
        if (sortSelect.value !== "popular-2026") {
            params.set("sort", sortSelect.value);
        }
        if (currentPage > 1) {
            params.set("page", String(currentPage));
        }
        const query = params.toString();
        window.history.replaceState(
            null,
            "",
            `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`
        );
    };

    const initializeFilters = () => {
        const params = new URLSearchParams(window.location.search);
        const category = params.get("category") || "all";
        const sort = params.get("sort") || "popular-2026";
        const page = Number(params.get("page") || 1);

        categorySelect.value = validCategories.has(category) ? category : "all";
        sortSelect.value = validSorts.has(sort) ? sort : "popular-2026";
        genreSelect.value = params.get("genre") || "";
        const preferredProvider = window.CurtinhoProviders.catalogFilterValue();
        const requestedProvider = params.has("provider")
            ? params.get("provider")
            : preferredProvider;
        providerSelect.value = requestedProvider === "all"
            ? ""
            : providerGroups.has(requestedProvider)
                ? requestedProvider
                : preferredProvider;
        currentPage = Number.isInteger(page) && page > 0 && page <= 50 ? page : 1;
    };

    const matchesCategory = (show) => {
        if (categorySelect.value === "series") {
            return !show.genreIds.includes(16);
        }
        if (categorySelect.value === "anime") {
            return show.originalLanguage === "ja" && show.genreIds.includes(16);
        }
        if (categorySelect.value === "dorama") {
            return show.originCountries.some((country) => asianCountries.has(country)) &&
                !show.genreIds.includes(16);
        }
        if (categorySelect.value === "sitcom") {
            return show.isSitcom;
        }
        return true;
    };

    const matchesProvider = (show) => {
        if (!providerSelect.value) {
            return true;
        }
        const providerIds = providerGroups.get(providerSelect.value) || [];
        return show.providers.some((provider) => providerIds.includes(provider.id));
    };

    const compareShows = (left, right) => {
        const popularityOrder = (right.popularity || 0) - (left.popularity || 0);
        const titleOrder = left.title.localeCompare(right.title, "pt-BR");
        const dateOrder = (right.firstAirDate || "").localeCompare(left.firstAirDate || "");

        if (sortSelect.value === "name") {
            return titleOrder;
        }
        if (sortSelect.value === "recent") {
            return dateOrder || popularityOrder || titleOrder;
        }
        if (isDurationSort()) {
            const leftHasRuntime = left.runtimeComplete &&
                Number.isFinite(left.estimatedMinutes);
            const rightHasRuntime = right.runtimeComplete &&
                Number.isFinite(right.estimatedMinutes);
            if (leftHasRuntime !== rightHasRuntime) {
                return leftHasRuntime ? -1 : 1;
            }
            if (leftHasRuntime && rightHasRuntime) {
                const durationOrder = left.estimatedMinutes - right.estimatedMinutes;
                if (durationOrder) {
                    return sortSelect.value === "duration-asc"
                        ? durationOrder
                        : -durationOrder;
                }
            }
        }
        return popularityOrder || dateOrder || titleOrder;
    };

    const getFilteredShows = () => {
        const genreId = genreSelect.value ? Number(genreSelect.value) : null;
        return allShows
            .filter(matchesCategory)
            .filter((show) => !genreId || show.genreIds.includes(genreId))
            .filter(matchesProvider)
            .sort(compareShows);
    };

    const createCard = (show) => {
        const article = document.createElement("article");
        article.className = "catalog-card";
        article.dataset.showId = String(show.id);

        const link = document.createElement("a");
        link.className = "catalog-card-link";
        link.href = `serie.html?id=${encodeURIComponent(show.id)}`;
        link.setAttribute("aria-label", `Ver detalhes de ${show.title}`);

        const poster = document.createElement("img");
        poster.className = "catalog-card-poster";
        poster.alt = `Pôster de ${show.title}`;
        poster.loading = "lazy";
        poster.decoding = "async";
        if (show.posterUrl) {
            poster.src = show.posterUrl;
        }

        const body = document.createElement("div");
        body.className = "catalog-card-body";

        const label = document.createElement("span");
        label.className = "catalog-eyebrow mb-1";
        label.textContent = categorySelect.value === "all" ? "Título" :
            categorySelect.options[categorySelect.selectedIndex].text;

        const title = document.createElement("h3");
        title.className = "catalog-card-title mb-1";
        title.textContent = show.title;

        const metadata = document.createElement("p");
        metadata.className = "catalog-card-meta mb-2";
        const year = show.year || "Ano não informado";
        const genres = show.genreIds
            .map((genreId) => genreNames.get(genreId))
            .filter(Boolean)
            .slice(0, 2)
            .join(" · ");
        const seasons = Number.isFinite(show.seasonsCount) && show.seasonsCount > 0
            ? `${show.seasonsCount} ${show.seasonsCount === 1 ? "temporada" : "temporadas"}`
            : "";
        const episodes = Number.isFinite(show.episodeCount) && show.episodeCount > 0
            ? `${show.episodeCount} ${show.episodeCount === 1 ? "episódio" : "episódios"}`
            : "";
        metadata.textContent = seasons || episodes
            ? [year, seasons, episodes].filter(Boolean).join(" · ")
            : genres ? `${year} · ${genres}` : year;

        const footer = document.createElement("div");
        footer.className = "catalog-card-footer";

        const runtime = document.createElement("span");
        runtime.className = "catalog-runtime";
        const hasCompleteRuntime = show.runtimeComplete &&
            Number.isFinite(show.estimatedMinutes) &&
            show.estimatedMinutes > 0;
        runtime.textContent = hasCompleteRuntime
            ? formatDuration(show.estimatedMinutes)
            : "Duração indisponível";
        article.dataset.runtimeMinutes = hasCompleteRuntime
            ? String(show.estimatedMinutes)
            : "";

        const provider = document.createElement("span");
        provider.className = "catalog-provider";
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
            document.createTextNode(primaryProvider?.name || "Streaming não informado")
        );

        footer.append(runtime, provider);
        body.append(label, title, metadata, footer);
        link.append(poster, body);
        article.append(link);

        return article;
    };

    const renderCatalog = () => {
        const shows = getFilteredShows();
        const missingRuntimeCount = shows.filter((show) => !show.runtimeComplete).length;
        totalPages = Math.max(1, Math.ceil(shows.length / pageSize));
        currentPage = Math.min(Math.max(currentPage, 1), totalPages);
        updateAddress();
        sortHelp.hidden = !isDurationSort();
        const start = (currentPage - 1) * pageSize;
        const pageShows = shows.slice(start, start + pageSize);

        status.classList.remove("text-danger");
        status.textContent = `${shows.length.toLocaleString("pt-BR")} títulos no catálogo.` +
            (missingRuntimeCount
                ? ` ${missingRuntimeCount.toLocaleString("pt-BR")} ainda sem duração completa.`
                : "");
        pageStatus.textContent = `Página ${currentPage} de ${totalPages}`;
        pageIndicator.textContent = `Página ${currentPage} de ${totalPages}`;
        previousButton.disabled = currentPage <= 1;
        nextButton.disabled = currentPage >= totalPages;
        pagination.hidden = totalPages <= 1;
        emptyState.hidden = shows.length > 0;
        grid.replaceChildren(...pageShows.map(createCard));
        grid.setAttribute("aria-busy", "false");
    };

    const loadCatalog = async () => {
        status.classList.remove("text-danger");
        status.textContent = "Carregando o catálogo salvo neste navegador...";
        grid.replaceChildren();
        grid.setAttribute("aria-busy", "true");
        emptyState.hidden = true;
        pagination.hidden = true;

        try {
            const response = await window.CurtinhoApi.catalogSnapshot();
            if (!response || !Array.isArray(response.results)) {
                throw new Error("O catálogo retornou uma resposta inválida.");
            }
            allShows = response.results;
            renderCatalog();
        } catch (error) {
            status.textContent = error.message || "Não foi possível carregar o catálogo.";
            status.classList.add("text-danger");
            grid.setAttribute("aria-busy", "false");
        }
    };

    form.addEventListener("change", () => {
        currentPage = 1;
        renderCatalog();
    });
    form.addEventListener("reset", () => {
        window.setTimeout(() => {
            providerSelect.value = window.CurtinhoProviders.catalogFilterValue();
            currentPage = 1;
            renderCatalog();
        });
    });
    exploreSitcoms.addEventListener("click", () => {
        categorySelect.value = "sitcom";
        genreSelect.value = "";
        currentPage = 1;
        renderCatalog();
        document.getElementById("catalogResultsHeading").scrollIntoView({
            behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
                ? "auto"
                : "smooth",
            block: "start"
        });
    });
    previousButton.addEventListener("click", () => {
        if (currentPage > 1) {
            currentPage -= 1;
            renderCatalog();
        }
    });
    nextButton.addEventListener("click", () => {
        if (currentPage < totalPages) {
            currentPage += 1;
            renderCatalog();
        }
    });

    initializeFilters();
    if (!window.CurtinhoApi?.isConfigured) {
        status.textContent = "A API ainda não foi configurada.";
        status.classList.add("text-danger");
        grid.setAttribute("aria-busy", "false");
        return;
    }
    loadCatalog();
});
