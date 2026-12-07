import assert from "node:assert/strict";
import { after, test } from "node:test";
import worker, { selectCatalogItemsForStream } from "./worker.mjs";

const originalFetch = globalThis.fetch;
const originalCaches = globalThis.caches;
after(() => {
    globalThis.fetch = originalFetch;
    if (originalCaches === undefined) {
        delete globalThis.caches;
    } else {
        globalThis.caches = originalCaches;
    }
});

function createCatalogDatabase({
    ready = "1",
    rows = [],
    totalResults = rows.length,
    states = {},
    dailyBudgetRequests = 1,
    snapshotPayload = [],
    beforeStateRead,
    failedSyncItems = 0
} = {}) {
    const statements = [];
    let syncLock = null;
    const execute = (sql, values) => ({
        async first() {
            statements.push({ sql, values });
            if (sql.includes("INSERT INTO catalog_sync_state") &&
                sql.includes("sync_lock") &&
                sql.includes("RETURNING value")) {
                if (syncLock) {
                    return null;
                }
                syncLock = values[0];
                return { value: syncLock };
            }
            if (sql.includes("RETURNING catalog_requests")) {
                return dailyBudgetRequests === null
                    ? null
                    : { catalog_requests: dailyBudgetRequests };
            }
            if (sql.includes("SELECT value FROM catalog_sync_state")) {
                const key = values[0];
                await beforeStateRead?.(key);
                const defaultStates = {
                    ready,
                    active_snapshot_version: "test-version",
                    snapshot_count: String(snapshotPayload.length),
                    snapshot_missing_runtime_count: "0",
                    next_refresh_at: String(Date.now() + 30 * 24 * 60 * 60 * 1000),
                    sync_in_progress: "0"
                };
                return { value: states[key] ?? defaultStates[key] ?? null };
            }
            if (sql.includes("AS total_results")) {
                return {
                    total_results: totalResults,
                    missing_runtime_count: rows.filter((row) =>
                        !row.runtime_complete
                    ).length
                };
            }
            if (sql.includes("AS pending_count")) {
                return { pending_count: 0, failed_count: failedSyncItems };
            }
            if (sql.includes("AS count")) {
                return { count: 0 };
            }
            return null;
        },
        async run() {
            statements.push({ sql, values });
            if (sql.includes("INSERT INTO catalog_sync_state") && values.length === 2) {
                states[values[0]] = values[1];
            }
            if (
                sql.includes("UPDATE catalog_sync_state") &&
                sql.includes("sync_lock") &&
                syncLock === values[0]
            ) {
                syncLock = null;
            }
            return { success: true };
        },
        async all() {
            statements.push({ sql, values });
            if (sql.includes("catalog_snapshot_chunks")) {
                return {
                    results: snapshotPayload.length
                        ? [{ payload_json: JSON.stringify(snapshotPayload) }]
                        : []
                };
            }
            if (sql.includes("SELECT c.* FROM catalog_items")) {
                return { results: rows };
            }
            if (
                sql.includes("SELECT tmdb_id FROM catalog_items") ||
                sql.includes("FROM catalog_seasons")
            ) {
                return { results: [] };
            }
            return { results: rows };
        }
    });

    return {
        statements,
        prepare(sql) {
            return {
                ...execute(sql, []),
                bind(...values) {
                    return execute(sql, values);
                }
            };
        },
        async batch(batchStatements) {
            statements.push({
                sql: "D1 batch",
                values: batchStatements.map((statement) => statement.sql)
            });
            return { success: true };
        }
    };
}

const env = {
    ALLOWED_ORIGINS: "https://example.github.io",
    TMDB_ACCESS_TOKEN: "test-token",
    CATALOG_DB: createCatalogDatabase(),
    API_RATE_LIMITER: {
        async limit() {
            return { success: true };
        }
    }
};

const context = { waitUntil() {} };
const request = (path, origin = "https://example.github.io") =>
    new Request(`https://worker.example${path}`, {
        headers: origin ? { Origin: origin } : {}
    });

test("rejects requests from origins outside the allowlist", async () => {
    const response = await worker.fetch(
        request("/api/search?query=Lost", "https://untrusted.example"),
        env,
        context
    );

    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: "Origem não autorizada." });
});

test("validates search query length before calling TMDB", async () => {
    globalThis.fetch = () => {
        assert.fail("TMDB must not be called for an invalid query");
    };

    const response = await worker.fetch(
        request("/api/search?query=a"),
        env,
        context
    );

    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /entre 2 e 80 caracteres/);
});

test("counts Unicode code points when enforcing the search limit", async () => {
    globalThis.fetch = () => {
        assert.fail("TMDB must not be called for an overlong query");
    };

    const query = encodeURIComponent("😀".repeat(81));
    const response = await worker.fetch(
        request(`/api/search?query=${query}`),
        env,
        context
    );

    assert.equal(response.status, 400);
});

test("serializes search results and returns the allowed CORS origin", async () => {
    globalThis.fetch = async (url, options) => {
        assert.equal(new URL(url).pathname, "/3/search/tv");
        assert.equal(new URL(url).searchParams.get("query"), "Breaking Bad");
        assert.equal(options.headers.Authorization, "Bearer test-token");
        return new Response(JSON.stringify({
            results: [{
                id: 1396,
                name: "Breaking Bad",
                original_name: "Breaking Bad",
                overview: "A chemistry teacher turns to crime.",
                poster_path: "/poster.jpg",
                first_air_date: "2008-01-20",
                vote_average: 8.9
            }]
        }), { status: 200 });
    };

    const response = await worker.fetch(
        request(`/api/search?query=${encodeURIComponent("  Breaking\tBad\u0000 ")}`),
        env,
        context
    );

    assert.equal(response.status, 200);
    assert.equal(
        response.headers.get("Access-Control-Allow-Origin"),
        "https://example.github.io"
    );
    assert.equal(response.headers.get("Cache-Control"), "public, max-age=300");
    assert.deepEqual(await response.json(), {
        results: [{
            id: 1396,
            title: "Breaking Bad",
            originalTitle: "Breaking Bad",
            overview: "A chemistry teacher turns to crime.",
            posterUrl: "https://image.tmdb.org/t/p/w185/poster.jpg",
            firstAirDate: "2008-01-20",
            year: "2008",
            rating: 8.9
        }]
    });
});

test("sums available episode runtimes and serializes Brazilian providers", async () => {
    const requestedPaths = [];
    const cachePolicies = [];
    globalThis.caches = {
        default: {
            async match() {
                return null;
            },
            async put(request, response) {
                cachePolicies.push(response.headers.get("Cache-Control"));
            }
        }
    };

    globalThis.fetch = async (url) => {
        const path = new URL(url).pathname;
        requestedPaths.push(path);
        if (path.endsWith("/watch/providers")) {
            return new Response(JSON.stringify({
                results: {
                    BR: {
                        link: "https://www.themoviedb.org/tv/1396/watch",
                        flatrate: [
                            {
                                provider_id: 8,
                                provider_name: "Netflix",
                                logo_path: "/netflix.jpg",
                                display_priority: 0
                            },
                            {
                                provider_id: 1796,
                                provider_name: "Netflix Standard with Ads",
                                logo_path: "/netflix-ads.jpg",
                                display_priority: 42
                            },
                            {
                                provider_id: 119,
                                provider_name: "Amazon Prime Video",
                                logo_path: "/prime-video.jpg",
                                display_priority: 3
                            },
                            {
                                provider_id: 9,
                                provider_name: "Amazon Prime Video",
                                logo_path: "/prime-video-duplicate.jpg",
                                display_priority: 4
                            },
                            {
                                provider_id: 2100,
                                provider_name: "Amazon Prime Video with Ads",
                                logo_path: "/prime-video-ads.jpg",
                                display_priority: 79
                            },
                            {
                                provider_id: 337,
                                provider_name: "Disney Plus",
                                logo_path: "/disney-plus.jpg",
                                display_priority: 5
                            },
                            {
                                provider_id: 1899,
                                provider_name: "HBO Max",
                                logo_path: "/max.jpg",
                                display_priority: 6
                            },
                            {
                                provider_id: 1825,
                                provider_name: "HBO Max Amazon Channel",
                                logo_path: "/max-amazon-channel.jpg",
                                display_priority: 49
                            },
                            {
                                provider_id: 283,
                                provider_name: "Crunchyroll",
                                logo_path: "/crunchyroll.jpg",
                                display_priority: 7
                            },
                            {
                                provider_id: 15,
                                provider_name: "Hulu",
                                logo_path: "/hulu.jpg",
                                display_priority: 8
                            },
                            {
                                provider_id: 9999,
                                provider_name: "Unknown add-on channel",
                                logo_path: "/unknown-provider.jpg",
                                display_priority: 9
                            }
                        ]
                    }
                }
            }), { status: 200 });
        }

        if (path.endsWith("/season/1")) {
            return new Response(JSON.stringify({
                episodes: [
                    { runtime: 47 },
                    { runtime: 46 },
                    { runtime: null },
                    { runtime: 0 },
                    { runtime: 50 },
                    { runtime: 48 },
                    { runtime: 47 }
                ]
            }), { status: 200 });
        }

        return new Response(JSON.stringify({
            id: 1396,
            name: "Breaking Bad",
            original_name: "Breaking Bad",
            overview: "A chemistry teacher turns to crime.",
            poster_path: "/poster.jpg",
            first_air_date: "2008-01-20",
            last_air_date: "2013-09-29",
            status: "Ended",
            number_of_seasons: 2,
            number_of_episodes: 7,
            genres: [{ name: "Drama" }],
            networks: [{ name: "AMC", logo_path: "/amc.jpg" }],
            seasons: [{
                season_number: 1,
                name: "Season 1",
                episode_count: 7
            }, {
                season_number: 2,
                name: "Upcoming Season",
                episode_count: 0
            }]
        }), { status: 200 });
    };

    const response = await worker.fetch(
        request("/api/tv/1396?region=BR"),
        env,
        context
    );
    const series = await response.json();

    assert.equal(response.status, 200);
    assert.equal(series.lastAirDate, "2013-09-29");
    assert.equal(series.averageRuntime, 48);
    assert.equal(series.runtimeEpisodeCount, 5);
    assert.equal(series.estimatedMinutes, 238);
    assert.equal(series.seasons[0].estimatedMinutes, 238);
    assert.equal(series.seasons[0].runtimeEpisodeCount, 5);
    assert.equal(series.seasons[1].estimatedMinutes, null);
    assert.equal(series.seasons[1].runtimeEpisodeCount, 0);
    assert.equal(series.primaryProvider.name, "Netflix");
    assert.deepEqual(
        series.providers.map((provider) => provider.name),
        ["Netflix", "Prime Video", "Disney+", "Max", "Crunchyroll", "Hulu"]
    );
    assert.equal(series.providerDataSource, "JustWatch");
    assert.deepEqual(requestedPaths.sort(), [
        "/3/tv/1396",
        "/3/tv/1396/season/1",
        "/3/tv/1396/watch/providers"
    ]);
    assert.equal(cachePolicies.length, 3);
    assert(cachePolicies.every((policy) => policy === "public, max-age=86400"));
    assert.equal(response.headers.get("Cache-Control"), "public, max-age=604800");
});

test("serves one bounded, cacheable D1 catalog snapshot", async () => {
    const catalogDb = createCatalogDatabase({
        snapshotPayload: [{
            id: 555,
            title: "Community",
            original_title: "Community",
            overview: "A study group forms at a community college.",
            posterUrl: "https://image.tmdb.org/t/p/w342/community.jpg",
            first_air_date: "2009-09-17",
            year: "2009",
            genreIds: [35],
            originCountries: ["US"],
            original_language: "en",
            originalLanguage: "en",
            popularity: 42,
            rating: 8.0,
            episode_count: 110,
            seasons_count: 6,
            runtime_episode_count: 110,
            estimated_minutes: 2640,
            runtime_complete: 1,
            runtimeComplete: true,
            isSitcom: true,
            providers: []
        }],
        states: {
            snapshot_count: "1",
            snapshot_missing_runtime_count: "0",
            next_refresh_at: String(Date.now() + 30 * 24 * 60 * 60 * 1000)
        }
    });

    const response = await worker.fetch(
        request("/api/catalog?snapshot=1"),
        { ...env, CATALOG_DB: catalogDb },
        context
    );
    const snapshot = await response.json();

    assert.equal(response.status, 200);
    const cacheAge = Number(response.headers.get("Cache-Control").match(/max-age=(\d+)/)[1]);
    assert.ok(cacheAge > 2591990 && cacheAge <= 2592000);
    assert.ok(snapshot.cacheExpiresAt > Date.now());
    assert.ok(catalogDb.statements.some(({ sql }) => sql.includes("catalog_snapshot_chunks")));
    assert.equal(snapshot.totalResults, 1);
    assert.equal(snapshot.results[0].isSitcom, true);
    assert.deepEqual(snapshot.results[0].originCountries, ["US"]);
});

test("limits oversized TMDB results to each stream budget", () => {
    const results = Array.from({ length: 500 }, (_, index) => ({ id: index + 1 }));
    const streams = [
        ["all", 20],
        ["sitcom", 20],
        ["documentary", 20],
        ["anime", 10],
        ["dorama", 10]
    ];

    const selected = streams.map(([stream, limit]) => {
        const rows = selectCatalogItemsForStream(results, stream);
        assert.equal(rows.length, limit);
        return rows;
    });

    assert.ok(selected.reduce((total, rows) => total + rows.length, 0) <= 80);
    assert.deepEqual(selectCatalogItemsForStream({}, "all"), []);
});

test("caps previously published catalog snapshots at 80 titles", async () => {
    const snapshotPayload = Array.from({ length: 85 }, (_, index) => ({
        id: index + 1,
        title: `Title ${index + 1}`,
        runtimeComplete: true
    }));
    const catalogDb = createCatalogDatabase({
        snapshotPayload,
        states: {
            snapshot_count: "85",
            snapshot_missing_runtime_count: "0"
        }
    });

    const response = await worker.fetch(
        request("/api/catalog?snapshot=1"),
        { ...env, CATALOG_DB: catalogDb },
        context
    );
    const catalog = await response.json();

    assert.equal(response.status, 200);
    assert.equal(catalog.totalResults, 80);
    assert.equal(catalog.results.length, 80);
});

test("stops catalog reads at the daily D1 budget", async () => {
    const catalogDb = createCatalogDatabase({ dailyBudgetRequests: null });
    const response = await worker.fetch(
        request("/api/catalog?snapshot=1"),
        { ...env, CATALOG_DB: catalogDb },
        context
    );

    assert.equal(response.status, 429);
    assert.ok(Number(response.headers.get("Retry-After")) > 0);
    assert.match((await response.json()).error, /limite diário/);
    assert.equal(
        catalogDb.statements.some(({ sql }) => sql.includes("catalog_snapshot_chunks")),
        false
    );
});

test("returns a clear not-ready response while the D1 index is building", async () => {
    const response = await worker.fetch(
        request("/api/catalog"),
        { ...env, CATALOG_DB: createCatalogDatabase({ ready: "0" }) },
        context
    );

    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /está sendo indexado/);
});

test("rejects catalog access when the D1 binding is missing", async () => {
    const response = await worker.fetch(
        request("/api/catalog"),
        { ...env, CATALOG_DB: undefined },
        context
    );

    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /não foi configurado/);
});

test("skips scheduled catalog work until the monthly refresh is due", async () => {
    const catalogDb = createCatalogDatabase({
        states: {
            first_sync_complete: "1",
            sync_started_at: "2026-12-01T00:00:00.000Z",
            next_refresh_at: String(Date.now() + 24 * 60 * 60 * 1000)
        }
    });
    const scheduledTasks = [];
    globalThis.fetch = () => {
        assert.fail("TMDB must not be called before the refresh is due");
    };

    worker.scheduled(
        { cron: "*/5 * * * *" },
        { CATALOG_DB: catalogDb, TMDB_ACCESS_TOKEN: "test-token" },
        { waitUntil(task) { scheduledTasks.push(task); } }
    );
    await Promise.all(scheduledTasks);

    assert.equal(
        catalogDb.statements.some(({ sql }) => sql.includes("catalog_items")),
        false
    );
    assert.ok(catalogDb.statements.some(({ sql }) =>
        sql.includes("INSERT INTO catalog_sync_state") && sql.includes("sync_lock")
    ));
    assert.ok(catalogDb.statements.some(({ sql }) =>
        sql.includes("UPDATE catalog_sync_state") && sql.includes("sync_lock")
    ));
});

test("serializes concurrent scheduled catalog updates with a D1 lock", async () => {
    let signalStateRead;
    const stateReadStarted = new Promise((resolve) => {
        signalStateRead = resolve;
    });
    let releaseStateRead;
    const stateReadGate = new Promise((resolve) => {
        releaseStateRead = resolve;
    });
    let shouldPause = true;
    const catalogDb = createCatalogDatabase({
        ready: "0",
        states: {
            first_sync_complete: "0",
            sync_started_at: "",
            sync_in_progress: "0",
            active_stream: "all",
            next_refresh_at: "0"
        },
        beforeStateRead: async (key) => {
            if (key === "first_sync_complete" && shouldPause) {
                shouldPause = false;
                signalStateRead();
                await stateReadGate;
            }
        }
    });
    const requestedPaths = [];
    globalThis.caches = {
        default: {
            async match() {
                return null;
            },
            async put() {}
        }
    };
    globalThis.fetch = async (url) => {
        requestedPaths.push(new URL(url).pathname);
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
    };

    const firstTasks = [];
    worker.scheduled(
        { cron: "*/5 * * * *" },
        { CATALOG_DB: catalogDb, TMDB_ACCESS_TOKEN: "test-token" },
        { waitUntil(task) { firstTasks.push(task); } }
    );
    await stateReadStarted;

    const secondTasks = [];
    worker.scheduled(
        { cron: "*/5 * * * *" },
        { CATALOG_DB: catalogDb, TMDB_ACCESS_TOKEN: "test-token" },
        { waitUntil(task) { secondTasks.push(task); } }
    );
    await Promise.all(secondTasks);
    releaseStateRead();
    await Promise.all(firstTasks);

    assert.deepEqual(requestedPaths, ["/3/discover/tv"]);
    assert.ok(catalogDb.statements.some(({ sql }) =>
        sql.includes("UPDATE catalog_sync_state") && sql.includes("sync_lock")
    ));
});

test("backs off after TMDB errors instead of retrying at every Cron tick", async () => {
    const catalogDb = createCatalogDatabase({
        ready: "0",
        states: {
            first_sync_complete: "0",
            sync_started_at: "",
            sync_in_progress: "0",
            active_stream: "all",
            next_refresh_at: "0"
        }
    });
    let tmdbRequests = 0;
    globalThis.caches = {
        default: {
            async match() {
                return null;
            },
            async put() {}
        }
    };
    globalThis.fetch = async () => {
        tmdbRequests += 1;
        throw new TypeError("TMDB unavailable");
    };

    const originalConsoleError = console.error;
    console.error = () => {};
    try {
        const firstTasks = [];
        worker.scheduled(
            { cron: "*/5 * * * *" },
            { CATALOG_DB: catalogDb, TMDB_ACCESS_TOKEN: "test-token" },
            { waitUntil(task) { firstTasks.push(task); } }
        );
        await Promise.all(firstTasks);

        const secondTasks = [];
        worker.scheduled(
            { cron: "*/5 * * * *" },
            { CATALOG_DB: catalogDb, TMDB_ACCESS_TOKEN: "test-token" },
            { waitUntil(task) { secondTasks.push(task); } }
        );
        await Promise.all(secondTasks);
    } finally {
        console.error = originalConsoleError;
    }

    assert.equal(tmdbRequests, 1);
    assert.ok(Number(catalogDb.statements
        .find(({ sql, values }) =>
            sql.includes("INSERT INTO catalog_sync_state") &&
            values[0] === "next_refresh_at"
        ).values[1]) > Date.now());
});

test("keeps the previous snapshot when D1 fails to publish a new version", async () => {
    const previousSnapshot = [{
        id: 700,
        title: "Previously published title",
        runtimeComplete: true
    }];
    const catalogDb = createCatalogDatabase({
        ready: "1",
        rows: [{
            tmdb_id: 701,
            title: "New title",
            original_title: "New title",
            overview: "",
            poster_path: null,
            first_air_date: "2025-01-01",
            genre_ids_json: "[]",
            origin_countries_json: "[]",
            original_language: "en",
            popularity: 10,
            rating: null,
            episode_count: 1,
            seasons_count: 1,
            runtime_episode_count: 1,
            estimated_minutes: 20,
            runtime_complete: 1,
            is_sitcom: 0,
            providers_json: "[]"
        }],
        snapshotPayload: previousSnapshot,
        states: {
            first_sync_complete: "1",
            sync_started_at: "2026-11-01T00:00:00.000Z",
            sync_in_progress: "1",
            next_refresh_at: "0",
            snapshot_count: "1"
        }
    });
    catalogDb.batch = async () => {
        throw new Error("D1 batch failed");
    };
    const scheduledTasks = [];

    const originalConsoleError = console.error;
    console.error = () => {};
    try {
        worker.scheduled(
            { cron: "*/5 * * * *" },
            { CATALOG_DB: catalogDb, TMDB_ACCESS_TOKEN: "test-token" },
            { waitUntil(task) { scheduledTasks.push(task); } }
        );
        await Promise.all(scheduledTasks);
    } finally {
        console.error = originalConsoleError;
    }

    const response = await worker.fetch(
        request("/api/catalog?snapshot=1"),
        { ...env, CATALOG_DB: catalogDb },
        context
    );
    const snapshot = await response.json();

    assert.equal(response.status, 200);
    assert.equal(snapshot.results[0].title, "Previously published title");
    assert.equal(
        catalogDb.statements.some(({ sql }) => sql.includes("INSERT INTO catalog_snapshot_chunks")),
        false
    );
});

test("keeps the previous snapshot and retries later when an update is empty", async () => {
    const catalogDb = createCatalogDatabase({
        ready: "1",
        snapshotPayload: [{
            id: 700,
            title: "Previously published title",
            runtimeComplete: true
        }],
        states: {
            first_sync_complete: "1",
            sync_started_at: "2026-12-01T00:00:00.000Z",
            sync_in_progress: "1",
            next_refresh_at: "0",
            snapshot_count: "1"
        }
    });
    const scheduledTasks = [];
    const originalConsoleError = console.error;
    console.error = () => {};
    try {
        worker.scheduled(
            { cron: "*/5 * * * *" },
            { CATALOG_DB: catalogDb, TMDB_ACCESS_TOKEN: "test-token" },
            { waitUntil(task) { scheduledTasks.push(task); } }
        );
        await Promise.all(scheduledTasks);
    } finally {
        console.error = originalConsoleError;
    }

    const response = await worker.fetch(
        request("/api/catalog?snapshot=1"),
        { ...env, CATALOG_DB: catalogDb },
        context
    );
    const snapshot = await response.json();

    assert.equal(response.status, 200);
    assert.equal(snapshot.results[0].title, "Previously published title");
    assert.equal(
        catalogDb.statements.some(({ sql }) => sql === "D1 batch"),
        false
    );
    assert.ok(Number(catalogDb.statements
        .find(({ sql, values }) =>
            sql.includes("INSERT INTO catalog_sync_state") &&
            values[0] === "next_refresh_at"
        ).values[1]) > Date.now());
});

test("keeps the previous snapshot and backs off after repeated TMDB failures", async () => {
    const catalogDb = createCatalogDatabase({
        ready: "1",
        snapshotPayload: [{
            id: 700,
            title: "Previously published title",
            runtimeComplete: true
        }],
        failedSyncItems: 1,
        states: {
            first_sync_complete: "1",
            sync_started_at: "2026-12-01T00:00:00.000Z",
            sync_in_progress: "1",
            next_refresh_at: "0",
            snapshot_count: "1"
        }
    });
    const scheduledTasks = [];

    const originalConsoleError = console.error;
    console.error = () => {};
    try {
        worker.scheduled(
            { cron: "*/5 * * * *" },
            { CATALOG_DB: catalogDb, TMDB_ACCESS_TOKEN: "test-token" },
            { waitUntil(task) { scheduledTasks.push(task); } }
        );
        await Promise.all(scheduledTasks);
    } finally {
        console.error = originalConsoleError;
    }

    const response = await worker.fetch(
        request("/api/catalog?snapshot=1"),
        { ...env, CATALOG_DB: catalogDb },
        context
    );
    const snapshot = await response.json();

    assert.equal(response.status, 200);
    assert.equal(snapshot.results[0].title, "Previously published title");
    assert.ok(Number(catalogDb.statements
        .find(({ sql, values }) =>
            sql.includes("INSERT INTO catalog_sync_state") &&
            values[0] === "next_refresh_at"
        ).values[1]) > Date.now());
    assert.equal(
        catalogDb.statements.some(({ sql }) => sql === "D1 batch"),
        false
    );
});

test("returns null duration metrics when no episode runtime is available", async () => {
    globalThis.fetch = async (url) => {
        const path = new URL(url).pathname;
        if (path.endsWith("/watch/providers")) {
            return new Response(JSON.stringify({ results: {} }), { status: 200 });
        }
        if (path.endsWith("/season/1")) {
            return new Response(JSON.stringify({
                episodes: [{ runtime: null }, { runtime: 0 }]
            }), { status: 200 });
        }
        return new Response(JSON.stringify({
            id: 1,
            name: "Series without runtime data",
            number_of_seasons: 1,
            number_of_episodes: 2,
            seasons: [{
                season_number: 1,
                name: "Season 1",
                episode_count: 2
            }]
        }), { status: 200 });
    };

    const response = await worker.fetch(
        request("/api/tv/1?region=BR"),
        env,
        context
    );
    const series = await response.json();

    assert.equal(response.status, 200);
    assert.equal(series.averageRuntime, null);
    assert.equal(series.estimatedMinutes, null);
    assert.equal(series.runtimeEpisodeCount, 0);
    assert.equal(series.seasons[0].estimatedMinutes, null);
    assert.equal(series.seasons[0].runtimeEpisodeCount, 0);
});
