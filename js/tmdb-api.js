(() => {
    const config = window.CURTINHO_API_CONFIG || {};
    const apiBaseUrl = (config.apiBaseUrl || "").replace(/\/+$/, "");

    async function request(path, signal) {
        if (!apiBaseUrl) {
            throw new Error("A busca online ainda não foi configurada.");
        }

        const response = await fetch(`${apiBaseUrl}${path}`, {
            headers: { Accept: "application/json" },
            signal
        });
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error || "Não foi possível carregar os dados.");
        }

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
        getSeries(id, signal) {
            const params = new URLSearchParams({ region: config.region || "BR" });
            return request(`/api/tv/${encodeURIComponent(id)}?${params}`, signal);
        }
    };
})();
