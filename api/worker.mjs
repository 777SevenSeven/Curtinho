const TMDB_API_BASE = "https://api.themoviedb.org/3/";
const TMDB_IMAGE_BASE = "https://image.tmdb.org/t/p";
const LANGUAGE = "pt-BR";
const CATALOG_STREAM_LIMITS = new Map([
    ["all", 20],
    ["sitcom", 20],
    ["documentary", 20],
    ["anime", 10],
    ["dorama", 10]
]);
const CATALOG_STREAMS = [...CATALOG_STREAM_LIMITS.keys()];
const CATALOG_MAX_ITEMS = [...CATALOG_STREAM_LIMITS.values()]
    .reduce((total, limit) => total + limit, 0);
const CATALOG_REFRESH_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000;
const CATALOG_STALE_SNAPSHOT_CACHE_MS = 6 * 60 * 60 * 1000;
const CATALOG_SYNC_LOCK_MS = 30 * 60 * 1000;
const CATALOG_ERROR_RETRY_INTERVAL_MS = 15 * 60 * 1000;
const CATALOG_INCOMPLETE_RETRY_INTERVAL_MS = 24 * 60 * 60 * 1000;
const CATALOG_DETAILS_PER_RUN = 2;
const CATALOG_SEASONS_PER_RUN = 6;
const CATALOG_DAILY_REQUEST_LIMIT = 5000;
const CORE_STREAMING_PROVIDERS = new Map([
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
    const name = CORE_STREAMING_PROVIDERS.get(provider.provider_id);
    if (!name) {
        return null;
    }

    return {
        id: provider.provider_id,
        name,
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

function serializeCatalogResult(show) {
    return {
        id: show.id,
        title: show.name,
        originalTitle: show.original_name,
        overview: show.overview || "",
        posterUrl: imageUrl(show.poster_path, "w342"),
        firstAirDate: show.first_air_date || "",
        year: show.first_air_date ? show.first_air_date.slice(0, 4) : "",
        genreIds: Array.isArray(show.genre_ids) ? show.genre_ids : [],
        originCountries: Array.isArray(show.origin_country) ? show.origin_country : [],
        originalLanguage: show.original_language || "",
        popularity: Number.isFinite(show.popularity) ? show.popularity : 0,
        rating: Number.isFinite(show.vote_average) ? show.vote_average : null
    };
}

function parseCatalogJson(value) {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) {
        throw new TypeError("Invalid catalog JSON array");
    }
    return parsed;
}

function serializeIndexedCatalogResult(show) {
    const providers = parseCatalogJson(show.providers_json);
    const genreIds = parseCatalogJson(show.genre_ids_json);
    const originCountries = parseCatalogJson(show.origin_countries_json);
    return {
        id: show.tmdb_id,
        title: show.title,
        originalTitle: show.original_title,
        overview: show.overview,
        posterUrl: imageUrl(show.poster_path, "w342"),
        firstAirDate: show.first_air_date,
        year: show.first_air_date ? show.first_air_date.slice(0, 4) : "",
        genreIds,
        originCountries,
        originalLanguage: show.original_language,
        popularity: show.popularity,
        rating: show.rating,
        episodeCount: show.episode_count,
        seasonsCount: show.seasons_count,
        runtimeEpisodeCount: show.runtime_episode_count,
        estimatedMinutes: show.runtime_complete ? show.estimated_minutes : null,
        runtimeComplete: Boolean(show.runtime_complete),
        isSitcom: Boolean(show.is_sitcom),
        providers
    };
}

async function getCatalogState(db, key) {
    const row = await db
        .prepare("SELECT value FROM catalog_sync_state WHERE key = ?")
        .bind(key)
        .first();
    return row?.value ?? null;
}

async function setCatalogState(db, key, value) {
    await db.prepare(
        "INSERT INTO catalog_sync_state (key, value) VALUES (?, ?) " +
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    ).bind(key, String(value)).run();
}

async function updateIndexedRuntime(db, showId) {
    await db.prepare(`
        UPDATE catalog_items
        SET runtime_episode_count = (
                SELECT COALESCE(SUM(runtime_episode_count), 0)
                FROM catalog_seasons WHERE series_id = ?
            ),
            runtime_total_minutes = (
                SELECT COALESCE(SUM(estimated_minutes), 0)
                FROM catalog_seasons WHERE series_id = ?
            ),
            pending_seasons = (
                SELECT COUNT(*) FROM catalog_seasons
                WHERE series_id = ? AND status = 'pending'
            ),
            runtime_complete = CASE
                WHEN details_status = 'complete'
                    AND episode_count > 0
                    AND NOT EXISTS (
                        SELECT 1 FROM catalog_seasons
                        WHERE series_id = ? AND status != 'complete'
                    )
                    AND (
                        SELECT COALESCE(SUM(runtime_episode_count), 0)
                        FROM catalog_seasons WHERE series_id = ?
                    ) = episode_count
                THEN 1 ELSE 0
            END,
            estimated_minutes = CASE
                WHEN details_status = 'complete'
                    AND episode_count > 0
                    AND NOT EXISTS (
                        SELECT 1 FROM catalog_seasons
                        WHERE series_id = ? AND status != 'complete'
                    )
                    AND (
                        SELECT COALESCE(SUM(runtime_episode_count), 0)
                        FROM catalog_seasons WHERE series_id = ?
                    ) = episode_count
                THEN (
                    SELECT COALESCE(SUM(estimated_minutes), 0)
                    FROM catalog_seasons WHERE series_id = ?
                )
                ELSE NULL
            END
        WHERE tmdb_id = ?
    `).bind(
        showId,
        showId,
        showId,
        showId,
        showId,
        showId,
        showId,
        showId,
        showId
    ).run();
}

async function publishCatalogSnapshot(db) {
    const result = await db.prepare(
        "SELECT c.* FROM catalog_items c " +
        "ORDER BY c.popularity DESC, c.first_air_date DESC, c.tmdb_id LIMIT ?"
    ).bind(CATALOG_MAX_ITEMS).all();
    const rows = result.results || [];
    if (!rows.length) {
        return false;
    }
    const serialized = rows.map(serializeIndexedCatalogResult);
    const version = new Date().toISOString();
    const chunks = [];

    for (let index = 0; index < serialized.length; index += 100) {
        chunks.push(db.prepare(`
            INSERT INTO catalog_snapshot_chunks (version, chunk_index, payload_json)
            VALUES (?, ?, ?)
        `).bind(
            version,
            chunks.length,
            JSON.stringify(serialized.slice(index, index + 100))
        ));
    }

    const stateUpdates = [
        ["active_snapshot_version", version],
        ["snapshot_count", rows.length],
        [
            "snapshot_missing_runtime_count",
            rows.filter((show) => !show.runtime_complete).length
        ]
    ].map(([key, value]) => db.prepare(
        "INSERT INTO catalog_sync_state (key, value) VALUES (?, ?) " +
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    ).bind(key, String(value)));
    await db.batch([
        ...chunks,
        ...stateUpdates,
        db.prepare(
            "DELETE FROM catalog_snapshot_chunks WHERE version != ?"
        ).bind(version)
    ]);
    return true;
}

export function selectCatalogItemsForStream(results, stream) {
    const limit = CATALOG_STREAM_LIMITS.get(stream);
    return Array.isArray(results) && limit
        ? results.slice(0, limit)
        : [];
}

async function acquireCatalogSyncLock(db) {
    const now = Date.now();
    const lockValue = `${now + CATALOG_SYNC_LOCK_MS}:${crypto.randomUUID()}`;
    const lock = await db.prepare(`
        INSERT INTO catalog_sync_state (key, value)
        VALUES ('sync_lock', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
        WHERE CAST(
            substr(
                catalog_sync_state.value,
                1,
                instr(catalog_sync_state.value, ':') - 1
            ) AS INTEGER
        ) <= ?
        RETURNING value
    `).bind(lockValue, now).first();

    return lock?.value === lockValue ? lockValue : null;
}

async function releaseCatalogSyncLock(db, lockValue) {
    await db.prepare(`
        UPDATE catalog_sync_state SET value = '0:0'
        WHERE key = 'sync_lock' AND value = ?
    `).bind(lockValue).run();
}

async function syncCatalogIndex(env, context) {
    const db = env.CATALOG_DB;
    if (!db || !env.TMDB_ACCESS_TOKEN) {
        console.error("A sincronização do catálogo exige CATALOG_DB e TMDB_ACCESS_TOKEN.");
        return;
    }

    const lockValue = await acquireCatalogSyncLock(db);
    if (!lockValue) {
        return;
    }

    try {
        await runCatalogSync(env, context);
    } catch (error) {
        await setCatalogState(
            db,
            "next_refresh_at",
            Date.now() + CATALOG_ERROR_RETRY_INTERVAL_MS
        );
        throw error;
    } finally {
        await releaseCatalogSyncLock(db, lockValue);
    }
}

async function runCatalogSync(env, context) {
    const db = env.CATALOG_DB;
    let firstSyncComplete = await getCatalogState(db, "first_sync_complete") === "1";
    let syncInProgress = await getCatalogState(db, "sync_in_progress") === "1";
    let syncStartedAt = await getCatalogState(db, "sync_started_at");
    const nextRefreshAt = Number(await getCatalogState(db, "next_refresh_at") || 0);
    if (Date.now() < nextRefreshAt) {
        return;
    }

    if (firstSyncComplete && !syncInProgress) {
        syncStartedAt = new Date().toISOString();
        await db.batch([
            db.prepare("DELETE FROM catalog_seasons"),
            db.prepare("DELETE FROM catalog_items")
        ]);
        await setCatalogState(db, "active_stream", "all");
        await setCatalogState(db, "page", 1);
        await setCatalogState(db, "first_sync_complete", "0");
        await setCatalogState(db, "sync_started_at", syncStartedAt);
        await setCatalogState(db, "sync_in_progress", "1");
        firstSyncComplete = false;
        syncInProgress = true;
    } else if (!syncStartedAt) {
        syncStartedAt = new Date().toISOString();
        await db.batch([
            db.prepare("DELETE FROM catalog_seasons"),
            db.prepare("DELETE FROM catalog_items")
        ]);
        await setCatalogState(db, "sync_started_at", syncStartedAt);
        await setCatalogState(db, "sync_in_progress", "1");
        syncInProgress = true;
    }

    if (!firstSyncComplete) {
        let activeStream = await getCatalogState(db, "active_stream") || "all";
        if (!CATALOG_STREAM_LIMITS.has(activeStream)) {
            activeStream = "all";
        }
        let sitcomKeywordId = await getCatalogState(db, "sitcom_keyword_id");
        const params = new URLSearchParams({
            page: "1",
            include_adult: "false",
            include_null_first_air_dates: "false",
            sort_by: "popularity.desc"
        });

        if (activeStream === "sitcom") {
            if (!sitcomKeywordId) {
                const keywords = await getTmdbJson(
                    `/search/keyword?query=${encodeURIComponent("sitcom")}&page=1`,
                    env.TMDB_ACCESS_TOKEN,
                    context,
                    86400
                );
                const keyword = (keywords.results || []).find((entry) =>
                    entry.name?.toLocaleLowerCase("en-US") === "sitcom"
                );
                if (!keyword) {
                    throw new Error("Não foi possível localizar a keyword de sitcom no TMDB.");
                }
                sitcomKeywordId = String(keyword.id);
                await setCatalogState(db, "sitcom_keyword_id", sitcomKeywordId);
            }
            params.set("with_keywords", sitcomKeywordId);
            params.set("with_genres", "35");
        } else if (activeStream === "documentary") {
            params.set("with_genres", "99");
        } else if (activeStream === "anime") {
            params.set("with_genres", "16");
            params.set("with_original_language", "ja");
        } else if (activeStream === "dorama") {
            params.set("with_origin_country", "KR|JP|CN|TH");
            params.set("without_genres", "16");
        }

        const catalog = await getTmdbJson(
            `/discover/tv?${params}`,
            env.TMDB_ACCESS_TOKEN,
            context,
            300
        );
        if (!Array.isArray(catalog.results)) {
            throw new TypeError("O TMDB retornou resultados de catálogo inválidos.");
        }
        const rows = selectCatalogItemsForStream(catalog.results, activeStream)
            .map((show) => {
            const serialized = serializeCatalogResult(show);
            return db.prepare(`
            INSERT INTO catalog_items (
                tmdb_id, title, original_title, overview, poster_path, first_air_date,
                genre_ids_json, origin_countries_json, original_language, popularity, rating,
                is_sitcom
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(tmdb_id) DO UPDATE SET
                title = excluded.title,
                original_title = excluded.original_title,
                overview = excluded.overview,
                poster_path = excluded.poster_path,
                first_air_date = excluded.first_air_date,
                genre_ids_json = excluded.genre_ids_json,
                origin_countries_json = excluded.origin_countries_json,
                original_language = excluded.original_language,
                popularity = excluded.popularity,
                rating = excluded.rating,
                is_sitcom = MAX(catalog_items.is_sitcom, excluded.is_sitcom),
                details_status = CASE
                    WHEN catalog_items.last_synced_at IS NULL
                        OR julianday(catalog_items.last_synced_at) < julianday(?)
                    THEN 'pending'
                    ELSE catalog_items.details_status
                END,
                detail_attempts = CASE
                    WHEN catalog_items.last_synced_at IS NULL
                        OR julianday(catalog_items.last_synced_at) < julianday(?)
                    THEN 0
                    ELSE catalog_items.detail_attempts
                END,
                updated_at = CURRENT_TIMESTAMP
        `).bind(
            serialized.id,
            serialized.title,
            serialized.originalTitle || "",
            serialized.overview,
            show.poster_path || null,
            serialized.firstAirDate,
            JSON.stringify(serialized.genreIds),
            JSON.stringify(serialized.originCountries),
            serialized.originalLanguage,
            serialized.popularity,
            serialized.rating,
            activeStream === "sitcom" ? 1 : 0,
            syncStartedAt,
            syncStartedAt
        );
            });
        if (rows.length) {
            await db.batch(rows);
        }

        const nextStreamIndex = CATALOG_STREAMS.indexOf(activeStream) + 1;
        if (nextStreamIndex < CATALOG_STREAMS.length) {
            await setCatalogState(db, "active_stream", CATALOG_STREAMS[nextStreamIndex]);
            await setCatalogState(db, "page", 1);
        } else {
            await setCatalogState(db, "active_stream", "all");
            await setCatalogState(db, "page", 1);
            await setCatalogState(db, "first_sync_complete", "1");
            firstSyncComplete = true;
        }
    }

    const pendingDetails = await db.prepare(
        "SELECT tmdb_id FROM catalog_items " +
        "WHERE details_status = 'pending' AND detail_attempts < 3 " +
        "ORDER BY popularity DESC LIMIT ?"
    ).bind(CATALOG_DETAILS_PER_RUN).all();
    await Promise.all((pendingDetails.results || []).map(async ({ tmdb_id: showId }) => {
        try {
            const [details, watchData] = await Promise.all([
                getTmdbJson(`/tv/${showId}`, env.TMDB_ACCESS_TOKEN, context, 86400),
                getTmdbJson(`/tv/${showId}/watch/providers`, env.TMDB_ACCESS_TOKEN, context, 86400)
            ]);
            const seasons = (details.seasons || []).filter((season) =>
                season.season_number > 0 && season.episode_count > 0
            );
            const providers = [...(watchData.results?.BR?.flatrate || [])]
                .sort((left, right) => left.display_priority - right.display_priority)
                .map(formatProvider)
                .filter(Boolean)
                .filter((provider, index, list) =>
                    list.findIndex((candidate) => candidate.name === provider.name) === index
                );
            const seasonRows = seasons.map((season) => db.prepare(`
                INSERT INTO catalog_seasons (
                    series_id, season_number, name, episode_count
                ) VALUES (?, ?, ?, ?)
                ON CONFLICT(series_id, season_number) DO UPDATE SET
                    name = excluded.name,
                    episode_count = excluded.episode_count,
                    status = CASE
                        WHEN catalog_seasons.episode_count != excluded.episode_count
                        THEN 'pending'
                        ELSE catalog_seasons.status
                    END,
                    attempts = CASE
                        WHEN catalog_seasons.episode_count != excluded.episode_count
                        THEN 0
                        ELSE catalog_seasons.attempts
                    END
            `).bind(showId, season.season_number, season.name || "", season.episode_count));
            if (seasonRows.length) {
                await db.batch(seasonRows);
            }
            await db.prepare(`
                UPDATE catalog_items SET
                    original_title = ?,
                    overview = ?,
                    poster_path = ?,
                    first_air_date = ?,
                    genre_ids_json = ?,
                    origin_countries_json = ?,
                    original_language = ?,
                    episode_count = ?,
                    seasons_count = ?,
                    providers_json = ?,
                    details_status = 'complete',
                    pending_seasons = ?,
                    last_synced_at = CURRENT_TIMESTAMP
                WHERE tmdb_id = ?
            `).bind(
                details.original_name || "",
                details.overview || "",
                details.poster_path || null,
                details.first_air_date || "",
                JSON.stringify((details.genres || []).map((genre) => genre.id)),
                JSON.stringify(details.origin_country || []),
                details.original_language || "",
                Number.isFinite(details.number_of_episodes) ? details.number_of_episodes : 0,
                Number.isFinite(details.number_of_seasons) ? details.number_of_seasons : seasons.length,
                JSON.stringify(providers),
                seasons.length,
                showId
            ).run();
            await updateIndexedRuntime(db, showId);
        } catch (error) {
            console.error(`Falha ao indexar detalhes da série ${showId}.`, error);
            await db.prepare(`
                UPDATE catalog_items
                SET detail_attempts = detail_attempts + 1,
                    details_status = CASE
                        WHEN detail_attempts + 1 >= 3 THEN 'failed'
                        ELSE 'pending'
                    END
                WHERE tmdb_id = ?
            `).bind(showId).run();
        }
    }));

    const pendingSeasons = await db.prepare(`
        SELECT series_id, season_number, attempts
        FROM catalog_seasons
        WHERE status = 'pending' AND attempts < 3
        ORDER BY series_id, season_number
        LIMIT ?
    `).bind(CATALOG_SEASONS_PER_RUN).all();
    await Promise.all((pendingSeasons.results || []).map(async (season) => {
        try {
            const seasonInfo = await getTmdbJson(
                `/tv/${season.series_id}/season/${season.season_number}`,
                env.TMDB_ACCESS_TOKEN,
                context,
                86400
            );
            const stats = getEpisodeRuntimeStats(seasonInfo.episodes || []);
            await db.prepare(`
                UPDATE catalog_seasons
                SET runtime_episode_count = ?, estimated_minutes = ?, status = 'complete'
                WHERE series_id = ? AND season_number = ?
            `).bind(
                stats.episodeCount,
                stats.totalMinutes,
                season.series_id,
                season.season_number
            ).run();
        } catch (error) {
            console.error(
                `Falha ao indexar temporada ${season.season_number} da série ${season.series_id}.`,
                error
            );
            await db.prepare(`
                UPDATE catalog_seasons
                SET attempts = attempts + 1,
                    status = CASE WHEN attempts + 1 >= 3 THEN 'failed' ELSE 'pending' END
                WHERE series_id = ? AND season_number = ?
            `).bind(season.series_id, season.season_number).run();
        }
        await updateIndexedRuntime(db, season.series_id);
    }));

    if (firstSyncComplete) {
        const unfinished = await db.prepare(`
            SELECT
                (SELECT COUNT(*) FROM catalog_items WHERE details_status = 'pending') +
                (SELECT COUNT(*) FROM catalog_seasons WHERE status = 'pending')
                AS pending_count,
                (SELECT COUNT(*) FROM catalog_items WHERE details_status = 'failed') +
                (SELECT COUNT(*) FROM catalog_seasons WHERE status = 'failed')
                AS failed_count
        `).first();
        if (!unfinished?.pending_count && unfinished?.failed_count) {
            console.error(
                `O catálogo manteve a versão anterior: ${unfinished.failed_count} item(ns) falharam na indexação.`
            );
            await setCatalogState(db, "sync_in_progress", "0");
            await setCatalogState(
                db,
                "next_refresh_at",
                Date.now() + CATALOG_INCOMPLETE_RETRY_INTERVAL_MS
            );
        } else if (!unfinished?.pending_count && !unfinished?.failed_count) {
            await db.prepare(
                "DELETE FROM catalog_items WHERE updated_at < datetime('now', '-60 days')"
            ).run();
            const published = await publishCatalogSnapshot(db);
            if (published) {
                await setCatalogState(db, "ready", "1");
                await setCatalogState(db, "last_sync_at", new Date().toISOString());
                await setCatalogState(
                    db,
                    "next_refresh_at",
                    Date.now() + CATALOG_REFRESH_INTERVAL_MS
                );
            } else {
                console.error("O catálogo manteve a versão anterior: a atualização não retornou títulos.");
                await setCatalogState(
                    db,
                    "next_refresh_at",
                    Date.now() + CATALOG_INCOMPLETE_RETRY_INTERVAL_MS
                );
            }
            await setCatalogState(db, "sync_in_progress", "0");
        }
    }
}

async function claimCatalogRequest(db) {
    const usage = await db.prepare(`
        INSERT INTO catalog_daily_budget (id, utc_date, catalog_requests)
        VALUES (1, date('now'), 1)
        ON CONFLICT(id) DO UPDATE SET
            utc_date = date('now'),
            catalog_requests = CASE
                WHEN catalog_daily_budget.utc_date = date('now')
                THEN catalog_daily_budget.catalog_requests + 1
                ELSE 1
            END
        WHERE catalog_daily_budget.utc_date != date('now')
            OR catalog_daily_budget.catalog_requests < ?
        RETURNING catalog_requests
    `).bind(CATALOG_DAILY_REQUEST_LIMIT).first();

    return usage !== null;
}

function catalogLimitResponse(corsHeaders) {
    const now = new Date();
    const nextUtcDay = Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() + 1
    );
    const retryAfter = Math.max(1, Math.ceil((nextUtcDay - now.getTime()) / 1000));
    return jsonResponse({
        error: "O limite diário de consultas ao catálogo foi atingido. Tente novamente amanhã."
    }, 429, {
        ...corsHeaders,
        "Retry-After": String(retryAfter)
    });
}

async function getIndexedCatalog(requestUrl, env, corsHeaders) {
    if (!env.CATALOG_DB) {
        return jsonResponse(
            { error: "O índice do catálogo ainda não foi configurado no servidor." },
            503,
            corsHeaders
        );
    }

    if ((requestUrl.searchParams.get("region") || "BR").toUpperCase() !== "BR") {
        return jsonResponse(
            { error: "O catálogo indexado está disponível apenas para o Brasil." },
            400,
            corsHeaders
        );
    }

    if (await getCatalogState(env.CATALOG_DB, "ready") !== "1") {
        return jsonResponse(
            { error: "O catálogo está sendo indexado. Tente novamente mais tarde." },
            503,
            corsHeaders
        );
    }

    const snapshotValue = requestUrl.searchParams.get("snapshot");
    if (snapshotValue !== "1") {
        return jsonResponse(
            { error: "Use snapshot=1 para carregar o catálogo." },
            400,
            corsHeaders
        );
    }
    if (!await claimCatalogRequest(env.CATALOG_DB)) {
        return catalogLimitResponse(corsHeaders);
    }

    const activeVersion = await getCatalogState(
        env.CATALOG_DB,
        "active_snapshot_version"
    );
    if (!activeVersion) {
        return jsonResponse(
            { error: "O catálogo ainda não possui uma versão publicada." },
            503,
            corsHeaders
        );
    }

    const snapshot = await env.CATALOG_DB.prepare(
        "SELECT payload_json FROM catalog_snapshot_chunks " +
        "WHERE version = ? ORDER BY chunk_index"
    ).bind(activeVersion).all();
    const results = (snapshot.results || [])
        .flatMap(({ payload_json }) => parseCatalogJson(payload_json))
        .slice(0, CATALOG_MAX_ITEMS);
    const storedCount = Number(
        await getCatalogState(env.CATALOG_DB, "snapshot_count") || 0
    );
    const totalResults = Math.min(storedCount, CATALOG_MAX_ITEMS, results.length);
    const missingRuntimeCount = results
        .slice(0, totalResults)
        .filter((show) => !show.runtimeComplete).length;
    const nextRefreshAt = Number(
        await getCatalogState(env.CATALOG_DB, "next_refresh_at") || 0
    );
    const syncInProgress = await getCatalogState(
        env.CATALOG_DB,
        "sync_in_progress"
    ) === "1";
    const now = Date.now();
    const cacheExpiresAt = syncInProgress || nextRefreshAt <= now
        ? now + CATALOG_STALE_SNAPSHOT_CACHE_MS
        : Math.min(nextRefreshAt, now + CATALOG_REFRESH_INTERVAL_MS);
    const maxAgeSeconds = Math.max(0, Math.floor((cacheExpiresAt - now) / 1000));
    const responseBody = JSON.stringify({
        totalResults,
        missingRuntimeCount,
        cacheExpiresAt,
        results: results.slice(0, totalResults)
    });

    return new Response(responseBody, {
        status: 200,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": `public, max-age=${maxAgeSeconds}`,
            ...corsHeaders
        }
    });
}

function normalizeSearchQuery(value) {
    return value
        .normalize("NFC")
        .replace(/[\u0000-\u001F\u007F]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

async function getSeasonDetails(showId, seasons, token, context) {
    const seasonDetailsByNumber = new Map();
    const seasonsToFetch = seasons.filter((season) => {
        const hasNoEpisodes = Number.isFinite(season.episode_count) &&
            season.episode_count <= 0;
        if (hasNoEpisodes) {
            seasonDetailsByNumber.set(season.season_number, { episodes: [] });
            return false;
        }
        return true;
    });
    const batchSize = 4;

    for (let index = 0; index < seasonsToFetch.length; index += batchSize) {
        const batch = seasonsToFetch.slice(index, index + batchSize);
        const results = await Promise.all(batch.map(async (season) => ({
            season,
            details: await getTmdbJson(
                `/tv/${showId}/season/${season.season_number}`,
                token,
                context,
                86400
            )
        })));
        results.forEach(({ season, details }) => {
            seasonDetailsByNumber.set(season.season_number, details);
        });
    }

    return seasons.map((season) => ({
        season,
        details: seasonDetailsByNumber.get(season.season_number) || { episodes: [] }
    }));
}

function getEpisodeRuntimeStats(episodes) {
    return episodes.reduce((stats, episode) => {
        if (Number.isFinite(episode.runtime) && episode.runtime > 0) {
            stats.totalMinutes += episode.runtime;
            stats.episodeCount += 1;
        }
        return stats;
    }, { totalMinutes: 0, episodeCount: 0 });
}

function serializeSeries(details, watchData, region, seasonDetails) {
    const seasonRuntimeStats = seasonDetails.map(({ season, details: seasonInfo }) => {
        const runtimeStats = getEpisodeRuntimeStats(seasonInfo.episodes || []);
        return {
            number: season.season_number,
            name: season.name,
            episodeCount: Number.isFinite(season.episode_count)
                ? season.episode_count
                : (seasonInfo.episodes || []).length,
            runtimeEpisodeCount: runtimeStats.episodeCount,
            estimatedMinutes: runtimeStats.episodeCount ? runtimeStats.totalMinutes : null,
            runtimeStats
        };
    });
    const seriesRuntimeStats = seasonRuntimeStats.reduce((total, season) => ({
        totalMinutes: total.totalMinutes + season.runtimeStats.totalMinutes,
        episodeCount: total.episodeCount + season.runtimeStats.episodeCount
    }), { totalMinutes: 0, episodeCount: 0 });
    const averageRuntime = seriesRuntimeStats.episodeCount
        ? Math.round(seriesRuntimeStats.totalMinutes / seriesRuntimeStats.episodeCount)
        : null;
    const episodeCount = Number.isFinite(details.number_of_episodes)
        ? details.number_of_episodes
        : 0;
    const seasons = seasonRuntimeStats.map(({ runtimeStats, ...season }) => season);
    const regionProviders = watchData.results?.[region];
    const providers = [...(regionProviders?.flatrate || [])]
        .sort((left, right) => left.display_priority - right.display_priority)
        .map(formatProvider)
        .filter(Boolean)
        .filter((provider, index, list) =>
            list.findIndex((candidate) => candidate.name === provider.name) === index
        );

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
        runtimeEpisodeCount: seriesRuntimeStats.episodeCount,
        averageRuntime,
        estimatedMinutes: seriesRuntimeStats.episodeCount
            ? seriesRuntimeStats.totalMinutes
            : null,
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
            const query = normalizeSearchQuery(requestUrl.searchParams.get("query") || "");
            const queryLength = Array.from(query).length;
            if (queryLength < 2 || queryLength > 80) {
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
                {
                    ...corsHeaders,
                    "Cache-Control": "public, max-age=300"
                }
            );
        }

        if (requestUrl.pathname === "/api/catalog") {
            return getIndexedCatalog(requestUrl, env, corsHeaders);
        }

        const match = requestUrl.pathname.match(/^\/api\/tv\/(\d+)$/);
        if (match) {
            const showId = match[1];
            const [details, watchData] = await Promise.all([
                getTmdbJson(`/tv/${showId}`, env.TMDB_ACCESS_TOKEN, context, 86400),
                getTmdbJson(`/tv/${showId}/watch/providers`, env.TMDB_ACCESS_TOKEN, context, 86400)
            ]);
            const seasons = (details.seasons || [])
                .filter((season) => season.season_number > 0);
            const seasonDetails = await getSeasonDetails(
                showId,
                seasons,
                env.TMDB_ACCESS_TOKEN,
                context
            );

            return jsonResponse(
                serializeSeries(details, watchData, region, seasonDetails),
                200,
                {
                    ...corsHeaders,
                    "Cache-Control": "public, max-age=604800"
                }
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
    fetch: handleRequest,
    scheduled(controller, env, context) {
        context.waitUntil(
            syncCatalogIndex(env, context).catch((error) => {
                console.error("A sincronização agendada do catálogo falhou.", error);
            })
        );
    }
};
