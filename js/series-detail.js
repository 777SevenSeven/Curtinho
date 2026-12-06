document.addEventListener("DOMContentLoaded", () => {
    const statusMessage = document.getElementById("seriesDetailStatus");
    const queryParams = new URLSearchParams(window.location.search);
    const requestedQuery = (queryParams.get("query") || "").trim();
    const queryId = queryParams.get("id") || "1396";

    const formatDuration = (minutes) => {
        if (!Number.isFinite(minutes) || minutes <= 0) {
            return "Duração indisponível";
        }
        const hours = Math.floor(minutes / 60);
        const remainingMinutes = minutes % 60;
        return remainingMinutes
            ? `Aproximadamente ${hours}h ${remainingMinutes}min`
            : `Aproximadamente ${hours}h`;
    };

    const setText = (id, value) => {
        const element = document.getElementById(id);
        if (element) {
            element.textContent = value;
        }
    };

    const renderTags = (series) => {
        const tags = document.getElementById("seriesTags");
        const values = [
            `${series.seasonsCount} ${series.seasonsCount === 1 ? "temporada" : "temporadas"}`,
            `${series.episodeCount} ${series.episodeCount === 1 ? "episódio" : "episódios"}`,
            ...series.genres,
            series.statusLabel
        ].filter(Boolean);

        tags.replaceChildren(...values.map((value) => {
            const tag = document.createElement("span");
            tag.className = "series-tag";
            tag.textContent = value;
            return tag;
        }));
    };

    const renderProviders = (series) => {
        const container = document.getElementById("seriesProviders");
        const attribution = document.getElementById("seriesProviderAttribution");

        if (!series.providers.length) {
            container.textContent = "Nenhum serviço de streaming encontrado para o Brasil.";
        } else {
            container.replaceChildren(...series.providers.map((provider) => {
                const item = document.createElement(series.providerLink ? "a" : "div");
                item.className = "series-provider";
                if (series.providerLink) {
                    item.href = series.providerLink;
                    item.target = "_blank";
                    item.rel = "noopener noreferrer";
                    item.setAttribute(
                        "aria-label",
                        `${provider.name}; ver disponibilidade no TMDB`
                    );
                }

                if (provider.logoUrl) {
                    const logo = document.createElement("img");
                    logo.src = provider.logoUrl;
                    logo.alt = "";
                    logo.loading = "lazy";
                    logo.setAttribute("aria-hidden", "true");
                    item.append(logo);
                }

                const name = document.createElement("span");
                name.textContent = provider.name;
                item.append(name);
                return item;
            }));
        }

        attribution.textContent =
            "Disponibilidade fornecida pela JustWatch via TMDB; pode variar com o tempo.";
    };

    const renderSeasons = (seasons) => {
        const container = document.getElementById("seasonList");
        if (!seasons.length) {
            container.textContent = "Não há temporadas disponíveis para esta série.";
            return;
        }

        container.replaceChildren(...seasons.map((season) => {
            const item = document.createElement("div");
            item.className = "season-item d-flex justify-content-between align-items-center gap-3";

            const details = document.createElement("div");
            const title = document.createElement("strong");
            title.textContent = season.name || `Temporada ${season.number}`;
            const episodeCount = document.createElement("div");
            episodeCount.className = "small text-body-secondary";
            episodeCount.textContent =
                `${season.episodeCount} ${season.episodeCount === 1 ? "episódio" : "episódios"}`;
            details.append(title, episodeCount);

            const duration = document.createElement("span");
            duration.className = "season-duration text-nowrap";
            duration.textContent = formatDuration(season.estimatedMinutes);
            item.append(details, duration);
            return item;
        }));
    };

    const statusLabels = {
        "Returning Series": "Em exibição",
        "Ended": "Finalizada",
        "Canceled": "Cancelada",
        "In Production": "Em produção",
        "Planned": "Planejada",
        "Pilot": "Piloto"
    };

    const showLoadError = (message) => {
        statusMessage.textContent = message;
        statusMessage.classList.add("text-danger");
    };

    if (!requestedQuery && !/^\d+$/.test(queryId)) {
        showLoadError("O identificador da série é inválido.");
        return;
    }

    if (!window.CurtinhoApi?.isConfigured) {
        showLoadError("A API ainda não foi configurada. Consulte api/README.md para publicar o proxy.");
        return;
    }

    const seriesPromise = requestedQuery
        ? window.CurtinhoApi.search(requestedQuery).then((response) => {
            const results = response.results || [];
            const normalize = (value) => value
                .normalize("NFD")
                .replace(/[\u0300-\u036f]/g, "")
                .toLowerCase()
                .replace(/[^a-z0-9]/g, "");
            const queryKey = normalize(requestedQuery);
            const match = results.find((result) =>
                normalize(result.title) === queryKey ||
                normalize(result.originalTitle || "") === queryKey
            ) || results[0];
            if (!match) {
                throw new Error("Não foi encontrada uma série com esse título.");
            }
            return window.CurtinhoApi.getSeries(match.id);
        })
        : window.CurtinhoApi.getSeries(queryId);

    seriesPromise
        .then((series) => {
            const statusLabel = statusLabels[series.status] || series.status || "Status indisponível";
            const years = [series.year, series.lastAirDate.slice(0, 4)]
                .filter((year, index, list) => year && (index === 0 || year !== list[0]));
            const dateLabel = years.length > 1
                ? `${years[0]}–${years[1]}`
                : years[0] || "Ano não informado";

            setText("seriesPageTitle", `${series.title} | CURTINHO`);
            document.getElementById("seriesMetaDescription").content =
                `Descubra quanto tempo leva para assistir ${series.title}.`;
            setText("seriesBreadcrumb", series.title);
            setText("seriesCategoryLabel", `Série de televisão · ${dateLabel}`);
            setText("seriesTitle", series.title);
            setText("seriesOverview", series.overview || "Sinopse indisponível.");
            setText("seriesAboutHeading", `Sobre ${series.title}`);
            setText("seriesAboutOverview", series.overview || "Sinopse indisponível.");
            setText("seriesGenres", series.genres.length ? series.genres.join(" / ") : "Não informado");
            setText("seriesStatus", statusLabel);
            setText(
                "seriesNetworks",
                series.networks.length
                    ? series.networks.map((network) => network.name).join(", ")
                    : "Não informado"
            );
            setText("seriesYear", series.year || "Não informado");
            setText(
                "episodesTotal",
                `${series.episodeCount} ${series.episodeCount === 1 ? "episódio" : "episódios"}`
            );
            setText(
                "episodeRuntime",
                series.averageRuntime
                    ? `${series.averageRuntime} minutos`
                    : "Não informado"
            );
            setText("totalDuration", formatDuration(series.estimatedMinutes));

            const poster = document.getElementById("seriesPoster");
            if (series.posterUrl) {
                poster.src = series.posterUrl;
                poster.alt = `Pôster da série ${series.title}`;
            } else {
                poster.removeAttribute("src");
                poster.alt = `Pôster indisponível para ${series.title}`;
            }

            series.statusLabel = statusLabel;
            renderTags(series);
            renderProviders(series);
            renderSeasons(series.seasons);

            const totalMinutes = series.estimatedMinutes;
            const hoursRange = document.getElementById("hoursRange");
            const hoursInput = document.getElementById("hoursPerDay");
            const daysResult = document.getElementById("daysResult");
            const hoursDescription = document.getElementById("hoursDescription");
            const hasDuration = Number.isFinite(totalMinutes) && totalMinutes > 0;

            const calculateWatchTime = (hoursPerDay) => {
                if (!hasDuration || !Number.isFinite(hoursPerDay) || hoursPerDay <= 0) {
                    return;
                }
                const days = Math.ceil(totalMinutes / 60 / hoursPerDay);
                daysResult.textContent = days === 1 ? "1 dia" : `${days} dias`;
                hoursDescription.textContent =
                    `Assistindo ${hoursPerDay.toLocaleString("pt-BR")} horas por dia.`;
            };

            hoursRange.disabled = !hasDuration;
            hoursInput.disabled = !hasDuration;
            if (hasDuration) {
                const updateFromInput = (event) => {
                    const hoursPerDay = Number(event.currentTarget.value);
                    if (hoursPerDay < 0.5 || hoursPerDay > 12) {
                        return;
                    }
                    hoursRange.value = String(hoursPerDay);
                    hoursInput.value = String(hoursPerDay);
                    calculateWatchTime(hoursPerDay);
                };

                hoursRange.addEventListener("input", updateFromInput);
                hoursInput.addEventListener("input", updateFromInput);
                calculateWatchTime(Number(hoursInput.value));
            } else {
                setText("daysResult", "Indisponível");
                setText("hoursDescription", "Não há duração para calcular.");
            }

            statusMessage.hidden = true;
        })
        .catch((error) => {
            console.error("Não foi possível carregar os dados da série.", error);
            showLoadError(error.message);
        });
});
