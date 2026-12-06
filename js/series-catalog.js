document.addEventListener("DOMContentLoaded", () => {
    if (!window.CurtinhoApi?.isConfigured) {
        return;
    }

    const cards = Array.from(document.querySelectorAll(".series-card"));
    const seriesByTitle = new Map();
    const queue = [];
    let activeRequests = 0;
    const requestLimit = 3;

    const normalize = (value) => value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");

    const setPlaceholder = (card, message) => {
        const body = card.querySelector(".card-body");
        const metadata = body.querySelector(".card-subtitle") ||
            Array.from(body.querySelectorAll("p")).find((paragraph) =>
                !paragraph.classList.contains("fw-semibold")
            );
        const duration = body.querySelector("p.fw-semibold");
        const poster = card.querySelector(".series-poster");

        body.querySelectorAll(".badge").forEach((badge) => badge.remove());
        if (metadata) {
            metadata.textContent = message;
        }
        if (duration) {
            duration.textContent = message;
        }
        if (poster) {
            poster.removeAttribute("src");
            poster.alt = `${message} para ${card.querySelector(".card-title").textContent}`;
        }
    };

    const addProvider = (body, provider, network) => {
        const row = document.createElement("div");
        row.className = "series-card-provider";

        if (provider?.logoUrl) {
            const logo = document.createElement("img");
            logo.src = provider.logoUrl;
            logo.alt = "";
            logo.loading = "lazy";
            logo.setAttribute("aria-hidden", "true");
            row.append(logo);
        }

        const label = document.createElement("span");
        label.textContent = provider
            ? provider.name
            : network
                ? `Emissora: ${network.name}`
                : "Streaming não informado no Brasil";
        row.append(label);
        return row;
    };

    const formatDuration = (minutes) => {
        if (!Number.isFinite(minutes) || minutes <= 0) {
            return "Duração indisponível";
        }
        const hours = Math.floor(minutes / 60);
        const remainingMinutes = minutes % 60;
        return remainingMinutes
            ? `Aprox. ${hours}h ${remainingMinutes}min`
            : `Aprox. ${hours}h`;
    };

    const updateCard = (card, series) => {
        const title = card.querySelector(".card-title");
        const body = card.querySelector(".card-body");
        const poster = card.querySelector(".series-poster");
        const metadata = body.querySelector(".card-subtitle") ||
            Array.from(body.querySelectorAll("p")).find((paragraph) =>
                !paragraph.classList.contains("fw-semibold")
            );
        const duration = body.querySelector("p.fw-semibold");

        body.querySelectorAll(".badge, .series-card-provider, .series-card-attribution")
            .forEach((element) => element.remove());

        title.textContent = series.title;
        title.dataset.fullText = series.title;
        if (poster) {
            if (series.posterUrl) {
                poster.src = series.posterUrl;
            } else {
                poster.removeAttribute("src");
            }
            poster.alt = `Pôster de ${series.title}`;
        }
        if (metadata) {
            metadata.textContent =
                `${series.seasonsCount} ${series.seasonsCount === 1 ? "temporada" : "temporadas"} · ` +
                `${series.episodeCount} ${series.episodeCount === 1 ? "episódio" : "episódios"}`;
        }
        if (duration) {
            duration.textContent = formatDuration(series.estimatedMinutes);
        }

        const insertBefore = duration || null;
        const providerRow = addProvider(body, series.primaryProvider, series.networks[0]);
        if (insertBefore) {
            body.insertBefore(providerRow, insertBefore);
        } else {
            body.append(providerRow);
        }

        const attribution = document.createElement("small");
        attribution.className = "series-card-attribution";
        attribution.textContent = "Dados: TMDB · Streaming: JustWatch";
        body.append(attribution);

        card.dataset.tmdbId = String(series.id);
        const cardLink = card.querySelector(".series-card-link");
        if (cardLink) {
            cardLink.href = `pages/serie.html?id=${encodeURIComponent(series.id)}`;
            cardLink.setAttribute("aria-label", `Ver detalhes de ${series.title}`);
        }

        document.dispatchEvent(new Event("curtinho:series-card-updated"));
    };

    const getSeries = (title) => {
        const key = normalize(title);
        if (seriesByTitle.has(key)) {
            return seriesByTitle.get(key);
        }

        const request = window.CurtinhoApi.search(title)
            .then((response) => {
                const results = response.results || [];
                const exactMatch = results.find((result) =>
                    normalize(result.title) === key ||
                    normalize(result.originalTitle || "") === key
                );
                const match = exactMatch || results[0];
                if (!match) {
                    throw new Error(`Nenhuma correspondência encontrada para ${title}.`);
                }
                return window.CurtinhoApi.getSeries(match.id);
            });
        seriesByTitle.set(key, request);
        return request;
    };

    const processQueue = () => {
        while (activeRequests < requestLimit && queue.length) {
            const card = queue.shift();
            activeRequests += 1;
            const title = card.querySelector(".card-title").dataset.fullText ||
                card.querySelector(".card-title").textContent.trim();

            getSeries(title)
                .then((series) => updateCard(card, series))
                .catch((error) => {
                    console.error(`Não foi possível atualizar o card "${title}".`, error);
                    setPlaceholder(card, "Dados indisponíveis");
                    const body = card.querySelector(".card-body");
                    const warning = document.createElement("small");
                    warning.className = "series-api-error";
                    warning.textContent = "Não foi possível carregar os dados online.";
                    body.append(warning);
                })
                .finally(() => {
                    activeRequests -= 1;
                    processQueue();
                });
        }
    };

    const enqueueCard = (card) => {
        if (card.dataset.apiQueued) {
            return;
        }
        card.dataset.apiQueued = "true";
        setPlaceholder(card, "Carregando dados...");
        queue.push(card);
        processQueue();
    };

    if ("IntersectionObserver" in window) {
        const observer = new IntersectionObserver((entries) => {
            entries.forEach((entry) => {
                if (entry.isIntersecting) {
                    observer.unobserve(entry.target);
                    enqueueCard(entry.target);
                }
            });
        }, { rootMargin: "250px 0px" });

        cards.forEach((card) => observer.observe(card));
    } else {
        cards.forEach(enqueueCard);
    }
});
