import assert from "node:assert/strict";
import { after, test } from "node:test";
import worker from "./worker.mjs";

const originalFetch = globalThis.fetch;
after(() => {
    globalThis.fetch = originalFetch;
});

const env = {
    ALLOWED_ORIGINS: "https://example.github.io",
    TMDB_ACCESS_TOKEN: "test-token",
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

test("serializes search results and returns the allowed CORS origin", async () => {
    globalThis.fetch = async (url, options) => {
        assert.equal(new URL(url).pathname, "/3/search/tv");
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
        request("/api/search?query=Breaking%20Bad"),
        env,
        context
    );

    assert.equal(response.status, 200);
    assert.equal(
        response.headers.get("Access-Control-Allow-Origin"),
        "https://example.github.io"
    );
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

test("serializes series details and Brazilian streaming providers", async () => {
    globalThis.fetch = async (url) => {
        const path = new URL(url).pathname;
        if (path.endsWith("/watch/providers")) {
            return new Response(JSON.stringify({
                results: {
                    BR: {
                        link: "https://www.themoviedb.org/tv/1396/watch",
                        flatrate: [{
                            provider_id: 8,
                            provider_name: "Netflix",
                            logo_path: "/netflix.jpg",
                            display_priority: 1
                        }]
                    }
                }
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
            number_of_seasons: 5,
            number_of_episodes: 62,
            episode_run_time: [47],
            genres: [{ name: "Drama" }],
            networks: [{ name: "AMC", logo_path: "/amc.jpg" }],
            seasons: [{
                season_number: 1,
                name: "Season 1",
                episode_count: 7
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
    assert.equal(series.estimatedMinutes, 2914);
    assert.equal(series.primaryProvider.name, "Netflix");
    assert.equal(series.providerDataSource, "JustWatch");
});
