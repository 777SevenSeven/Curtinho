(() => {
    const providerNames = new Map([
        [8, "Netflix"],
        [9, "Prime Video"],
        [119, "Prime Video"],
        [337, "Disney+"],
        [283, "Crunchyroll"],
        [15, "Hulu"],
        [384, "Max"],
        [1899, "Max"],
        [350, "Apple TV+"],
        [531, "Paramount+"],
        [307, "Globoplay"],
        [195, "Telecine"],
        [11, "MUBI"]
    ]);
    const preferenceProviderIds = new Map([
        ["Netflix", [8]],
        ["Prime Video", [9, 119]],
        ["Disney+", [337]],
        ["Max", [384, 1899]]
    ]);
    const catalogFilterValues = new Map([
        ["Netflix", "8"],
        ["Prime Video", "119"],
        ["Disney+", "337"],
        ["Max", "1899"]
    ]);
    let preferenceWarningShown = false;

    const normalize = (provider) => {
        const name = providerNames.get(Number(provider?.id));
        return name ? { ...provider, name } : null;
    };

    const list = (providers) => {
        const seen = new Set();
        return (Array.isArray(providers) ? providers : [])
            .map(normalize)
            .filter((provider) => {
                if (!provider || seen.has(provider.name)) {
                    return false;
                }
                seen.add(provider.name);
                return true;
            });
    };

    const getPreferredService = () => {
        try {
            const preferences = JSON.parse(
                window.localStorage.getItem("cep_streaming_preferences") || "{}"
            );
            const service = typeof preferences.service === "string"
                ? preferences.service
                : Array.isArray(preferences.services)
                    ? preferences.services.find((value) => preferenceProviderIds.has(value))
                    : "";
            return preferenceProviderIds.has(service) ? service : "";
        } catch (error) {
            if (!preferenceWarningShown) {
                console.warn("A preferência de streaming não pôde ser lida.", error);
                preferenceWarningShown = true;
            }
            return "";
        }
    };

    const matchesService = (providers, service = getPreferredService()) => {
        if (!service) {
            return true;
        }
        const providerIds = preferenceProviderIds.get(service);
        return Boolean(providerIds) && Array.isArray(providers) &&
            providers.some((provider) => providerIds.includes(Number(provider?.id)));
    };

    const catalogFilterValue = (service = getPreferredService()) =>
        catalogFilterValues.get(service) || "";

    window.CurtinhoProviders = {
        normalize,
        list,
        getPreferredService,
        matchesService,
        catalogFilterValue
    };
})();
