import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { test } from "node:test";

const source = await readFile(new URL("./streaming-providers.js", import.meta.url), "utf8");

function loadProviders(savedPreferences) {
    const window = {
        localStorage: {
            getItem(key) {
                assert.equal(key, "cep_streaming_preferences");
                return savedPreferences;
            }
        }
    };
    runInNewContext(source, {
        window,
        console: { warn() {} }
    });
    return window.CurtinhoProviders;
}

test("reads a single saved service and maps it to the catalog filter", () => {
    const providers = loadProviders(JSON.stringify({ service: "Prime Video" }));

    assert.equal(providers.getPreferredService(), "Prime Video");
    assert.equal(providers.catalogFilterValue(), "119");
});

test("supports old multi-service preferences by using the first recognized service", () => {
    const providers = loadProviders(JSON.stringify({
        services: ["Disney+", "Netflix"]
    }));

    assert.equal(providers.getPreferredService(), "Disney+");
    assert.equal(providers.matchesService([{ id: 337 }]), true);
    assert.equal(providers.matchesService([{ id: 8 }]), false);
});

test("keeps all providers eligible when no preference was supplied", () => {
    const providers = loadProviders(null);

    assert.equal(providers.getPreferredService(), "");
    assert.equal(providers.matchesService([]), true);
});
