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
    let selectedSeriesDetails = null;
    let currentResults = [];
    let lastSearchQuery = "";
    let lastSearchResults = [];
    let catalogShowsById = new Map();

    const minQueryLength = 2;
    const maxQueryLength = 80;
    const maxSuggestions = 4;

    const normalizeQuery = (value) => value
        .normalize("NFC")
        .replace(/[\u0000-\u001F\u007F]/g, " ")
        .replace(/\s+/g, " ")
        .trim();

    const normalizeMatchText = (value) => String(value || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLocaleLowerCase("pt-BR")
        .replace(/['’‘`]/g, "")
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .replace(/\s+/g, " ")
        .trim();

    const editDistance = (leftText, rightText) => {
        const left = Array.from(leftText);
        const right = Array.from(rightText);
        let previousRow = Array.from({ length: right.length + 1 }, (_, index) => index);

        for (let leftIndex = 0; leftIndex < left.length; leftIndex += 1) {
            const currentRow = [leftIndex + 1];
            for (let rightIndex = 0; rightIndex < right.length; rightIndex += 1) {
                const substitutionCost = left[leftIndex] === right[rightIndex] ? 0 : 1;
                currentRow.push(Math.min(
                    currentRow[rightIndex] + 1,
                    previousRow[rightIndex + 1] + 1,
                    previousRow[rightIndex] + substitutionCost
                ));
            }
            previousRow = currentRow;
        }

        return previousRow[right.length];
    };

    const getMatchScore = (query, title) => {
        const normalizedTitle = normalizeMatchText(title || "");
        if (!normalizedTitle) {
            return 0;
        }
        const queryLength = Array.from(query).length;
        if (normalizedTitle === query) {
            return 1;
        }
        if (queryLength >= 3 && normalizedTitle.includes(query)) {
            return 0.95;
        }

        const queryWords = query.split(" ");
        const titleWords = normalizedTitle.split(" ");
        if (queryWords.length > 1) {
            let firstPosition = -1;
            let lastPosition = -1;
            let nextTitlePosition = 0;
            const wordsAppearInOrder = queryWords.every((word) => {
                const position = titleWords.indexOf(word, nextTitlePosition);
                if (position < 0) {
                    return false;
                }
                if (firstPosition < 0) {
                    firstPosition = position;
                }
                lastPosition = position;
                nextTitlePosition = position + 1;
                return true;
            });
            if (wordsAppearInOrder) {
                const span = lastPosition - firstPosition + 1;
                return 0.6 + 0.3 * (queryWords.length / span);
            }
        }
        if (queryLength < 4) {
            return 0;
        }

        const longestLength = Math.max(
            Array.from(query).length,
            Array.from(normalizedTitle).length
        );
        return 1 - editDistance(query, normalizedTitle) / longestLength;
    };

    const rankResults = (query, results) => {
        const normalizedQuery = normalizeMatchText(query);
        const preferredService = window.CurtinhoProviders.getPreferredService();
        const uniqueResults = [];
        const seenIds = new Set();

        results.forEach((result) => {
            if (
                !result ||
                !Number.isInteger(result.id) ||
                result.id <= 0 ||
                typeof result.title !== "string" ||
                !result.title.trim() ||
                seenIds.has(result.id)
            ) {
                return;
            }
            seenIds.add(result.id);
            uniqueResults.push(result);
        });

        return uniqueResults
            .map((result, index) => {
                const catalogShow = catalogShowsById.get(result.id);
                const preferenceBonus = preferredService && catalogShow &&
                    window.CurtinhoProviders.matchesService(
                        catalogShow.providers,
                        preferredService
                    )
                    ? 0.1
                    : 0;
                return {
                    result,
                    index,
                    score: Math.max(
                        getMatchScore(normalizedQuery, result.title),
                        getMatchScore(normalizedQuery, result.originalTitle)
                    ) + preferenceBonus
                };
            })
            .sort((left, right) => right.score - left.score || left.index - right.index)
            .slice(0, maxSuggestions)
            .map(({ result }) => result);
    };

    const findClosestFeaturedTitle = (query) => {
        const normalizedQuery = normalizeMatchText(query);
        if (Array.from(normalizedQuery).length < 4) {
            return null;
        }

        const titles = Array.from(document.querySelectorAll(".series-card .card-title"))
            .filter((title) => {
                const card = title.closest(".series-card");
                const column = card?.closest(".col");
                const section = card?.closest(".collection-block");
                return !(column || card)?.hidden && !section?.hidden;
            })
            .map((title) => title.dataset.fullText || title.textContent.trim());
        const closest = titles
            .filter(Boolean)
            .map((title, index) => ({
                title,
                index,
                score: getMatchScore(normalizedQuery, title)
            }))
            .sort((left, right) => right.score - left.score || left.index - right.index)[0];

        return closest && closest.score >= 0.72 ? closest.title : null;
    };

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

    const scrollIntoViewIfNeeded = (element) => {
        window.requestAnimationFrame(() => {
            if (element.hidden) {
                return;
            }

            const bounds = element.getBoundingClientRect();
            const viewportPadding = 16;
            const scrollOffset = bounds.bottom > window.innerHeight - viewportPadding
                ? bounds.bottom - window.innerHeight + viewportPadding
                : bounds.top < viewportPadding
                    ? bounds.top - viewportPadding
                    : 0;

            if (scrollOffset) {
                const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches
                    ? "auto"
                    : "smooth";
                window.scrollBy({ top: scrollOffset, behavior });
            }
        });
    };

    const formatDuration = (minutes) => {
        if (!Number.isFinite(minutes) || minutes <= 0) {
            return "Duração indisponível";
        }
        return `${Math.round(minutes / 60)}h`;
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

        const availableProviders = window.CurtinhoProviders.list(series.providers);
        const preferredService = window.CurtinhoProviders.getPreferredService();
        const preferredProvider = availableProviders.find(
            (provider) => provider.name === preferredService
        );
        const primaryProvider = preferredProvider ||
            window.CurtinhoProviders.normalize(series.primaryProvider) ||
            availableProviders[0];
        if (primaryProvider) {
            const provider = createElement("div", "series-preview-provider");
            if (primaryProvider.logoUrl) {
                const logo = createElement("img");
                logo.src = primaryProvider.logoUrl;
                logo.alt = "";
                logo.setAttribute("aria-hidden", "true");
                provider.append(logo);
            }
            provider.append(createElement("span", "", primaryProvider.name));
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
        scrollIntoViewIfNeeded(preview);
    };

    const selectSeries = async (result) => {
        if (detailController) {
            detailController.abort();
        }
        detailController = new AbortController();
        selectedSeriesId = null;
        selectedSeriesDetails = null;
        submitButton.disabled = true;
        input.value = result.title;
        closeSuggestions();
        setStatus(`Carregando dados de ${result.title}...`);
        preview.replaceChildren(createElement("p", "mb-0", "Carregando prévia..."));
        preview.hidden = false;
        scrollIntoViewIfNeeded(preview);

        try {
            const series = await window.CurtinhoApi.getSeries(
                result.id,
                detailController.signal
            );
            selectedSeriesId = series.id;
            selectedSeriesDetails = series;
            renderPreview(series);
            submitButton.disabled = false;
            setStatus("");
        } catch (error) {
            if (error?.name === "AbortError") {
                return;
            }
            preview.hidden = true;
            setStatus(
                error instanceof Error ? error.message : "Não foi possível carregar a prévia.",
                true
            );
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
        const visibleResults = results.slice(0, maxSuggestions);
        currentResults = visibleResults;
        activeIndex = -1;
        suggestions.replaceChildren();

        if (!visibleResults.length) {
            suggestions.append(
                createElement("div", "series-search-empty", "Nenhuma série encontrada.")
            );
            suggestions.hidden = false;
            input.setAttribute("aria-expanded", "true");
            return;
        }

        visibleResults.forEach((result, index) => {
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
            option.addEventListener("click", () => selectSeries(result));
            suggestions.append(option);
        });

        suggestions.hidden = false;
        input.setAttribute("aria-expanded", "true");
        scrollIntoViewIfNeeded(suggestions);
    };

    document.addEventListener("curtinho:catalog-snapshot-loaded", (event) => {
        const showsById = event.detail?.showsById;
        if (!(showsById instanceof Map)) {
            return;
        }
        catalogShowsById = showsById;
        if (lastSearchResults.length && !suggestions.hidden) {
            renderResults(rankResults(lastSearchQuery, lastSearchResults));
        }
    });

    window.addEventListener("curtinho:streaming-preference-changed", () => {
        if (lastSearchResults.length && !suggestions.hidden) {
            renderResults(rankResults(lastSearchQuery, lastSearchResults));
        }
        if (selectedSeriesDetails) {
            renderPreview(selectedSeriesDetails);
        }
    });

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
            if (!response || !Array.isArray(response.results)) {
                throw new Error("A busca retornou uma resposta inválida.");
            }
            lastSearchQuery = query;
            lastSearchResults = response.results;
            let results = rankResults(query, response.results);
            let adjustedQuery = "";
            if (!results.length) {
                const correctedTitle = findClosestFeaturedTitle(query);
                if (
                    correctedTitle &&
                    normalizeMatchText(correctedTitle) !== normalizeMatchText(query)
                ) {
                    setStatus(`Tentando buscar “${correctedTitle}”...`);
                    const correctedResponse = await window.CurtinhoApi.search(
                        correctedTitle,
                        searchController.signal
                    );
                    if (!correctedResponse || !Array.isArray(correctedResponse.results)) {
                        throw new Error("A busca corrigida retornou uma resposta inválida.");
                    }
                    lastSearchQuery = correctedTitle;
                    lastSearchResults = correctedResponse.results;
                    results = rankResults(correctedTitle, correctedResponse.results);
                    if (results.length) {
                        adjustedQuery = correctedTitle;
                    }
                }
            }
            renderResults(results);
            setStatus(adjustedQuery ? `Busca ajustada para “${adjustedQuery}”.` : "");
        } catch (error) {
            if (error?.name === "AbortError") {
                return;
            }
            closeSuggestions();
            setStatus(
                error instanceof Error ? error.message : "Não foi possível buscar séries.",
                true
            );
        }
    };

    input.addEventListener("input", () => {
        window.clearTimeout(searchTimer);
        if (searchController) {
            searchController.abort();
        }
        if (detailController) {
            detailController.abort();
        }
        closeSuggestions();
        suggestions.replaceChildren();
        currentResults = [];
        selectedSeriesId = null;
        submitButton.disabled = true;
        preview.hidden = true;
        preview.replaceChildren();

        const query = normalizeQuery(input.value);
        const queryLength = Array.from(query).length;
        if (queryLength < minQueryLength) {
            setStatus("");
            return;
        }

        if (queryLength > maxQueryLength) {
            setStatus(`Digite no máximo ${maxQueryLength} caracteres.`, true);
            return;
        }

        if (Array.from(normalizeMatchText(query)).length < minQueryLength) {
            setStatus("Digite ao menos duas letras ou números para buscar.", true);
            return;
        }

        if (!window.CurtinhoApi?.isConfigured) {
            setStatus("A busca online ainda não foi configurada.", true);
            return;
        }

        searchTimer = window.setTimeout(() => search(query), 450);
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
