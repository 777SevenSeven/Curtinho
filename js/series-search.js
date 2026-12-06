document.addEventListener("DOMContentLoaded", () => {
    const form = document.getElementById("seriesSearchForm");
    const input = document.getElementById("seriesSearchInput");
    const submitButton = document.getElementById("seriesSearchSubmit");
    const suggestions = document.getElementById("seriesSearchSuggestions");
    const status = document.getElementById("seriesSearchStatus");
    const preview = document.getElementById("seriesSearchPreview");

    if (!form || !input || !submitButton || !suggestions || !status || !preview) {
        return;
    }

    let searchTimer;
    let activeIndex = -1;
    let searchController;
    let detailController;
    let selectedSeriesId = null;
    let currentResults = [];

    const setStatus = (message, isError = false) => {
        status.textContent = message;
        status.classList.toggle("is-error", isError);
    };

    const closeSuggestions = () => {
        suggestions.hidden = true;
        input.setAttribute("aria-expanded", "false");
        input.removeAttribute("aria-activedescendant");
        activeIndex = -1;
    };

    const formatDuration = (minutes) => {
        if (!Number.isFinite(minutes) || minutes <= 0) {
            return "Duração indisponível";
        }

        const hours = Math.floor(minutes / 60);
        const remainingMinutes = minutes % 60;
        if (!remainingMinutes) {
            return `Aproximadamente ${hours}h`;
        }
        return `Aproximadamente ${hours}h ${remainingMinutes}min`;
    };

    const createElement = (tagName, className, text) => {
        const element = document.createElement(tagName);
        if (className) {
            element.className = className;
        }
        if (text) {
            element.textContent = text;
        }
        return element;
    };

    const renderPreview = (series) => {
        const article = createElement("article", "series-preview-layout");
        const poster = createElement("img", "series-preview-poster");
        if (series.posterUrl) {
            poster.src = series.posterUrl;
            poster.alt = `Pôster de ${series.title}`;
        } else {
            poster.alt = "Pôster indisponível";
        }

        const details = createElement("div");
        const heading = createElement("h2", "h5 fw-bold mb-1", series.title);
        const overview = createElement(
            "p",
            "small text-body-secondary mb-2",
            series.overview || "Sinopse indisponível."
        );
        const metadata = createElement(
            "p",
            "small mb-1",
            `${series.seasonsCount} ${series.seasonsCount === 1 ? "temporada" : "temporadas"} · ` +
                `${series.episodeCount} ${series.episodeCount === 1 ? "episódio" : "episódios"} · ` +
                formatDuration(series.estimatedMinutes)
        );

        details.append(heading, overview, metadata);

        if (series.primaryProvider) {
            const provider = createElement("div", "series-preview-provider");
            if (series.primaryProvider.logoUrl) {
                const logo = createElement("img");
                logo.src = series.primaryProvider.logoUrl;
                logo.alt = "";
                logo.setAttribute("aria-hidden", "true");
                provider.append(logo);
            }
            provider.append(createElement("span", "", series.primaryProvider.name));
            details.append(provider);
        } else {
            details.append(
                createElement("p", "small text-body-secondary mb-0", "Streaming não informado no Brasil.")
            );
        }

        const attribution = createElement(
            "p",
            "series-preview-attribution mt-2 mb-0",
            "Disponibilidade de streaming: JustWatch via TMDB."
        );
        details.append(attribution);
        article.append(poster, details);
        preview.replaceChildren(article);
        preview.hidden = false;
    };

    const selectSeries = async (result) => {
        if (detailController) {
            detailController.abort();
        }
        detailController = new AbortController();
        selectedSeriesId = null;
        submitButton.disabled = true;
        input.value = result.title;
        closeSuggestions();
        setStatus(`Carregando dados de ${result.title}...`);
        preview.replaceChildren(createElement("p", "mb-0", "Carregando prévia..."));
        preview.hidden = false;

        try {
            const series = await window.CurtinhoApi.getSeries(
                result.id,
                detailController.signal
            );
            selectedSeriesId = series.id;
            renderPreview(series);
            submitButton.disabled = false;
            setStatus("");
        } catch (error) {
            if (error.name === "AbortError") {
                return;
            }
            preview.hidden = true;
            setStatus(error.message, true);
        }
    };

    const setActiveOption = (nextIndex) => {
        const options = suggestions.querySelectorAll('[role="option"]');
        if (!options.length) {
            return;
        }

        activeIndex = (nextIndex + options.length) % options.length;
        options.forEach((option, index) => {
            option.setAttribute("aria-selected", String(index === activeIndex));
        });
        input.setAttribute("aria-activedescendant", options[activeIndex].id);
        options[activeIndex].scrollIntoView({ block: "nearest" });
    };

    const renderResults = (results) => {
        currentResults = results;
        activeIndex = -1;
        suggestions.replaceChildren();

        if (!results.length) {
            suggestions.append(
                createElement("div", "series-search-empty", "Nenhuma série encontrada.")
            );
            suggestions.hidden = false;
            input.setAttribute("aria-expanded", "true");
            return;
        }

        results.forEach((result, index) => {
            const option = createElement("button", "series-search-option");
            option.type = "button";
            option.id = `seriesSearchOption-${index}`;
            option.setAttribute("role", "option");
            option.setAttribute("aria-selected", "false");

            const poster = createElement("img");
            poster.alt = "";
            poster.setAttribute("aria-hidden", "true");
            if (result.posterUrl) {
                poster.src = result.posterUrl;
                poster.loading = "lazy";
            }

            const content = createElement("span");
            content.append(
                createElement("span", "series-search-option-title", result.title)
            );

            const metadata = [result.year, result.originalTitle]
                .filter(Boolean)
                .join(" · ");
            if (metadata) {
                content.append(
                    createElement("span", "series-search-option-meta", metadata)
                );
            }
            if (result.overview) {
                content.append(
                    createElement(
                        "span",
                        "series-search-option-overview",
                        result.overview
                    )
                );
            }

            option.append(poster, content);
            option.addEventListener("click", () => {
                selectSeries(currentResults[index]);
            });
            suggestions.append(option);
        });

        suggestions.hidden = false;
        input.setAttribute("aria-expanded", "true");
    };

    const search = async (query) => {
        if (searchController) {
            searchController.abort();
        }
        searchController = new AbortController();
        setStatus("Buscando séries...");

        try {
            const response = await window.CurtinhoApi.search(
                query,
                searchController.signal
            );
            renderResults(response.results || []);
            setStatus("");
        } catch (error) {
            if (error.name === "AbortError") {
                return;
            }
            closeSuggestions();
            setStatus(error.message);
        }
    };

    input.addEventListener("input", () => {
        window.clearTimeout(searchTimer);
        if (detailController) {
            detailController.abort();
        }
        selectedSeriesId = null;
        submitButton.disabled = true;
        preview.hidden = true;
        preview.replaceChildren();

        const query = input.value.trim();
        if (query.length < 2) {
            closeSuggestions();
            setStatus("");
            return;
        }

        if (!window.CurtinhoApi?.isConfigured) {
            closeSuggestions();
            setStatus("A busca online ainda não foi configurada.", true);
            return;
        }

        searchTimer = window.setTimeout(() => search(query), 300);
    });

    input.addEventListener("keydown", (event) => {
        if (event.key === "ArrowDown" && !suggestions.hidden) {
            event.preventDefault();
            setActiveOption(activeIndex + 1);
        } else if (event.key === "ArrowUp" && !suggestions.hidden) {
            event.preventDefault();
            setActiveOption(activeIndex < 0 ? currentResults.length - 1 : activeIndex - 1);
        } else if (
            event.key === "Enter" &&
            activeIndex >= 0 &&
            !suggestions.hidden
        ) {
            event.preventDefault();
            selectSeries(currentResults[activeIndex]);
        } else if (event.key === "Escape") {
            closeSuggestions();
        }
    });

    form.addEventListener("submit", (event) => {
        event.preventDefault();
        if (!selectedSeriesId) {
            setStatus("Escolha uma série na lista para abrir sua prévia.");
            input.focus();
            return;
        }

        window.location.href = `pages/serie.html?id=${encodeURIComponent(selectedSeriesId)}`;
    });

    document.addEventListener("click", (event) => {
        if (!form.contains(event.target)) {
            closeSuggestions();
        }
    });
});
