const TMDB_API_BASE = "https://api.themoviedb.org/3/";
const TMDB_IMAGE_BASE = "https://image.tmdb.org/t/p";
const LANGUAGE = "pt-BR";

class TmdbResponseError extends Error {
    constructor(status) {
        super(`TMDB responded with ${status}`);
        this.status = status;
    }
}

function jsonResponse(data, status, headers) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            ...headers
        }
    });
}

function imageUrl(path, size) {
    return path ? `${TMDB_IMAGE_BASE}/${size}${path}` : null;
}

function getAllowedOrigins(env) {
    return new Set(
        (env.ALLOWED_ORIGINS || "")
            .split(",")
            .map((origin) => origin.trim())
            .filter(Boolean)
    );
}

function getCorsHeaders(origin) {
    return {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Max-Age": "86400",
        "Vary": "Origin"
    };
}

function formatProvider(provider) {
    return {
        id: provider.provider_id,
        name: provider.provider_name,
        logoUrl: imageUrl(provider.logo_path, "w92"),
        displayPriority: provider.display_priority
    };
}

async function getTmdbJson(path, token, context, cacheSeconds) {
    const url = new URL(path.replace(/^\//, ""), TMDB_API_BASE);
    url.searchParams.set("language", LANGUAGE);

    const cache = globalThis.caches?.default;
    const cacheKey = new Request(url.toString());

    if (cache) {
        const cached = await cache.match(cacheKey);
        if (cached) {
            return cached.json();
        }
    }

    const response = await fetch(url, {
        headers: {
            Accept: "application/json",
            Authorization: `Bearer ${token}`
        }
    });

    if (!response.ok) {
        throw new TmdbResponseError(response.status);
    }

    const data = await response.json();

    if (cache) {
        const cachedResponse = new Response(JSON.stringify(data), {
            headers: {
                "Content-Type": "application/json; charset=utf-8",
                "Cache-Control": `public, max-age=${cacheSeconds}`
            }
        });
        context.waitUntil(cache.put(cacheKey, cachedResponse));
    }

    return data;
}

function serializeSearchResult(show) {
    return {
        id: show.id,
        title: show.name,
        originalTitle: show.original_name,
        overview: show.overview || "",
        posterUrl: imageUrl(show.poster_path, "w185"),
        firstAirDate: show.first_air_date || "",
        year: show.first_air_date ? show.first_air_date.slice(0, 4) : "",
        rating: Number.isFinite(show.vote_average) ? show.vote_average : null
    };
}

function serializeSeries(details, watchData, region) {
    const runtimes = (details.episode_run_time || []).filter(
        (runtime) => Number.isFinite(runtime) && runtime > 0
    );
    const averageRuntime = runtimes.length
        ? Math.round(runtimes.reduce((total, runtime) => total + runtime, 0) / runtimes.length)
        : null;
    const episodeCount = Number.isFinite(details.number_of_episodes)
        ? details.number_of_episodes
        : 0;
    const seasons = (details.seasons || [])
        .filter((season) => season.season_number > 0)
        .map((season) => ({
            number: season.season_number,
            name: season.name,
            episodeCount: season.episode_count || 0,
            estimatedMinutes: averageRuntime
                ? Math.round(averageRuntime * (season.episode_count || 0))
                : null
        }));
    const regionProviders = watchData.results?.[region];
    const providers = [...(regionProviders?.flatrate || [])]
        .sort((left, right) => left.display_priority - right.display_priority)
        .map(formatProvider);

    return {
        id: details.id,
        title: details.name,
        originalTitle: details.original_name,
        overview: details.overview || "",
        posterUrl: imageUrl(details.poster_path, "w500"),
        firstAirDate: details.first_air_date || "",
        lastAirDate: details.last_air_date || "",
        year: details.first_air_date ? details.first_air_date.slice(0, 4) : "",
        status: details.status || "",
        seasonsCount: details.number_of_seasons || seasons.length,
        episodeCount,
        averageRuntime,
        estimatedMinutes: averageRuntime ? Math.round(averageRuntime * episodeCount) : null,
        genres: (details.genres || []).map((genre) => genre.name),
        networks: (details.networks || []).map((network) => ({
            name: network.name,
            logoUrl: imageUrl(network.logo_path, "w92")
        })),
        seasons,
        providers,
        primaryProvider: providers[0] || null,
        providerLink: regionProviders?.link || null,
        region,
        providerDataSource: "JustWatch"
    };
}

async function handleRequest(request, env, context) {
    const requestUrl = new URL(request.url);
    const origin = request.headers.get("Origin");
    const allowedOrigins = getAllowedOrigins(env);
    const originAllowed = origin && allowedOrigins.has(origin);

    if (origin && !originAllowed) {
        return jsonResponse({ error: "Origem não autorizada." }, 403, {
            "Vary": "Origin"
        });
    }

    const corsHeaders = originAllowed ? getCorsHeaders(origin) : {};

    if (request.method === "OPTIONS") {
        if (!originAllowed) {
            return jsonResponse({ error: "Origem não autorizada." }, 403);
        }
        return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (request.method !== "GET") {
        return jsonResponse(
            { error: "Método não permitido." },
            405,
            { ...corsHeaders, "Allow": "GET, OPTIONS" }
        );
    }

    if (!env.API_RATE_LIMITER) {
        return jsonResponse({ error: "Limite de requisições não configurado." }, 503, corsHeaders);
    }

    const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
    const { success } = await env.API_RATE_LIMITER.limit({ key: clientIp });
    if (!success) {
        return jsonResponse(
            { error: "Muitas consultas. Aguarde um momento e tente novamente." },
            429,
            corsHeaders
        );
    }

    if (!env.TMDB_ACCESS_TOKEN) {
        return jsonResponse({ error: "Credencial TMDB não configurada no servidor." }, 503, corsHeaders);
    }

    const region = (requestUrl.searchParams.get("region") || "BR").toUpperCase();
    if (!/^[A-Z]{2}$/.test(region)) {
        return jsonResponse({ error: "Região inválida." }, 400, corsHeaders);
    }

    try {
        if (requestUrl.pathname === "/api/search") {
            const query = (requestUrl.searchParams.get("query") || "").trim();
            if (query.length < 2 || query.length > 80) {
                return jsonResponse(
                    { error: "A busca precisa ter entre 2 e 80 caracteres." },
                    400,
                    corsHeaders
                );
            }

            const search = await getTmdbJson(
                `/search/tv?query=${encodeURIComponent(query)}&include_adult=false`,
                env.TMDB_ACCESS_TOKEN,
                context,
                300
            );
            return jsonResponse(
                { results: (search.results || []).slice(0, 8).map(serializeSearchResult) },
                200,
                corsHeaders
            );
        }

        const match = requestUrl.pathname.match(/^\/api\/tv\/(\d+)$/);
        if (match) {
            const showId = match[1];
            const [details, watchData] = await Promise.all([
                getTmdbJson(`/tv/${showId}`, env.TMDB_ACCESS_TOKEN, context, 86400),
                getTmdbJson(`/tv/${showId}/watch/providers`, env.TMDB_ACCESS_TOKEN, context, 86400)
            ]);

            return jsonResponse(
                serializeSeries(details, watchData, region),
                200,
                corsHeaders
            );
        }

        return jsonResponse({ error: "Endpoint não encontrado." }, 404, corsHeaders);
    } catch (error) {
        console.error("Falha ao consultar o TMDB.", error);
        if (error instanceof TmdbResponseError && error.status === 404) {
            return jsonResponse({ error: "Série não encontrada." }, 404, corsHeaders);
        }
        return jsonResponse(
            { error: "Não foi possível consultar os dados de séries no momento." },
            502,
            corsHeaders
        );
    }
}

export default {
    fetch: handleRequest
};
