import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { test } from "node:test";

const source = await readFile(new URL("./tmdb-api.js", import.meta.url), "utf8");
const apiBaseUrl = "https://api.example";
const catalogPath = "/api/catalog?snapshot=1&region=BR&revision=2";
const cacheKey = `curtinho-api-cache-v2:${encodeURIComponent(apiBaseUrl + catalogPath)}`;

function createApi({ cachedData, fetchImpl }) {
    const values = new Map();
    if (cachedData) {
        values.set(cacheKey, JSON.stringify(cachedData));
    }

    const localStorage = {
        get length() {
            return values.size;
        },
        getItem(key) {
            return values.get(key) ?? null;
        },
        setItem(key, value) {
            values.set(key, value);
        },
        removeItem(key) {
            values.delete(key);
        },
        key(index) {
            return [...values.keys()][index] ?? null;
        }
    };
    const window = {
        CURTINHO_API_CONFIG: { apiBaseUrl },
        localStorage
    };

    runInNewContext(source, {
        window,
        URLSearchParams,
        Date,
        JSON,
        DOMException,
        console: { warn() {} },
        fetch: fetchImpl
    });

    return { api: window.CurtinhoApi, localStorage };
}

function expiredCatalogCache() {
    return {
        savedAt: Date.now() - 31 * 24 * 60 * 60 * 1000,
        data: {
            cacheExpiresAt: Date.now() - 24 * 60 * 60 * 1000,
            results: [{ id: 42, title: "Snapshot em cache" }]
        }
    };
}

test("uses and retains an expired catalog cache when the network is unavailable", async () => {
    const { api, localStorage } = createApi({
        cachedData: expiredCatalogCache(),
        fetchImpl: async () => {
            throw new TypeError("Network unavailable");
        }
    });

    const snapshot = await api.catalogSnapshot();

    assert.equal(snapshot.results[0].id, 42);
    assert.ok(localStorage.getItem(cacheKey));
});

test("uses stale catalog data for temporary server errors", async () => {
    const { api } = createApi({
        cachedData: expiredCatalogCache(),
        fetchImpl: async () => ({
            ok: false,
            status: 503,
            async json() {
                return { error: "Unavailable" };
            }
        })
    });

    const snapshot = await api.catalogSnapshot();

    assert.equal(snapshot.results[0].title, "Snapshot em cache");
});

test("does not hide client errors behind stale cached data", async () => {
    const { api } = createApi({
        cachedData: expiredCatalogCache(),
        fetchImpl: async () => ({
            ok: false,
            status: 400,
            async json() {
                return { error: "Invalid request" };
            }
        })
    });

    await assert.rejects(api.catalogSnapshot(), /Invalid request/);
});
