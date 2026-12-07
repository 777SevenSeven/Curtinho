(() => {
    const config = window.CURTINHO_API_CONFIG || {};
    const apiBaseUrl = (config.apiBaseUrl || "").replace(/\/+$/, "");
    const cachePrefix = "curtinho-api-cache-v2:";
    const cacheMaxEntries = 25;
    const cacheDurations = {
        search: 5 * 60 * 1000,
        catalog: 30 * 24 * 60 * 60 * 1000,
        series: 7 * 24 * 60 * 60 * 1000
    };
    let storageWarningShown = false;
    let catalogSnapshotPromise;

    function getCacheDuration(path) {
        if (path.startsWith("/api/search?")) {
            return cacheDurations.search;
        }
        if (path.startsWith("/api/catalog?")) {
            return cacheDurations.catalog;
        }
        if (path.startsWith("/api/tv/")) {
            return cacheDurations.series;
        }
        return 0;
    }

    function warnAboutStorage(error) {
        if (!storageWarningShown) {
            console.warn("O cache local do CURTINHO está indisponível.", error);
            storageWarningShown = true;
        }
    }

    function readLocalCache(key, duration, allowExpired = false) {
        if (!duration) {
            return null;
        }

        try {
            const serialized = window.localStorage.getItem(key);
            if (!serialized) {
                return null;
            }

            const cached = JSON.parse(serialized);
            const expiresAt = Number.isFinite(cached?.data?.cacheExpiresAt)
                ? cached.data.cacheExpiresAt
                : cached?.savedAt + duration;
            if (
                !cached ||
                !Number.isFinite(cached.savedAt) ||
                !Number.isFinite(expiresAt)
            ) {
                window.localStorage.removeItem(key);
                return null;
            }

            if (!allowExpired && Date.now() >= expiresAt) {
                return null;
            }

            return cached.data;
        } catch (error) {
            warnAboutStorage(error);
            return null;
        }
    }

    function writeLocalCache(key, data, duration) {
        if (!duration) {
            return;
        }

        try {
            window.localStorage.setItem(key, JSON.stringify({
                savedAt: Date.now(),
                data
            }));

            const cacheKeys = [];
            for (let index = 0; index < window.localStorage.length; index += 1) {
                const candidate = window.localStorage.key(index);
                if (candidate?.startsWith(cachePrefix)) {
                    cacheKeys.push(candidate);
                }
            }
            if (cacheKeys.length > cacheMaxEntries) {
                const oldestEntries = cacheKeys
                    .map((cacheKey) => {
                        try {
                            const entry = JSON.parse(window.localStorage.getItem(cacheKey));
                            return { key: cacheKey, savedAt: entry?.savedAt || 0 };
                        } catch {
                            return { key: cacheKey, savedAt: 0 };
                        }
                    })
                    .sort((left, right) => left.savedAt - right.savedAt);
                oldestEntries
                    .slice(0, cacheKeys.length - cacheMaxEntries)
                    .forEach((entry) => window.localStorage.removeItem(entry.key));
            }
        } catch (error) {
            warnAboutStorage(error);
        }
    }

    async function request(path, signal) {
        if (!apiBaseUrl) {
            throw new Error("A busca online ainda não foi configurada.");
        }

        if (signal?.aborted) {
            throw new DOMException("A solicitação foi cancelada.", "AbortError");
        }

        const cacheDuration = getCacheDuration(path);
        const cacheKey = `${cachePrefix}${encodeURIComponent(apiBaseUrl + path)}`;
        const staleCache = cacheDuration
            ? readLocalCache(cacheKey, cacheDuration, true)
            : null;
        const cached = readLocalCache(cacheKey, cacheDuration);
        if (cached !== null) {
            return cached;
        }

        let response;
        try {
            response = await fetch(`${apiBaseUrl}${path}`, {
                headers: { Accept: "application/json" },
                signal,
                cache: "default"
            });
        } catch (error) {
            if (staleCache !== null && !signal?.aborted && error?.name !== "AbortError") {
                return staleCache;
            }
            throw error;
        }

        if (!response.ok) {
            if (staleCache !== null && (response.status === 429 || response.status >= 500)) {
                return staleCache;
            }
            const data = await response.json();
            throw new Error(data.error || "Não foi possível carregar os dados.");
        }

        const data = await response.json();
        writeLocalCache(cacheKey, data, cacheDuration);
        return data;
    }

    window.CurtinhoApi = {
        isConfigured: Boolean(apiBaseUrl),
        region: config.region || "BR",
        search(query, signal) {
            const params = new URLSearchParams({
                query,
                region: config.region || "BR"
            });
            return request(`/api/search?${params}`, signal);
        },
        catalogSnapshot() {
            if (!catalogSnapshotPromise) {
                const params = new URLSearchParams({
                    snapshot: "1",
                    region: config.region || "BR",
                    revision: "2"
                });
                catalogSnapshotPromise = request(`/api/catalog?${params}`)
                    .catch((error) => {
                        catalogSnapshotPromise = null;
                        throw error;
                    });
            }
            return catalogSnapshotPromise;
        },
        getSeries(id, signal) {
            const params = new URLSearchParams({ region: config.region || "BR" });
            return request(`/api/tv/${encodeURIComponent(id)}?${params}`, signal);
        }
    };
})();
