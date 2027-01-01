import assert from "node:assert/strict";
import { composioToolkits } from "../composio.ts";

Deno.test("full Composio catalog pages through 2000+ apps with curated apps first", () => {
  const page = composioToolkits({ limit: 5, offset: 0 });
  assert.ok(Number(page.catalog_total) > 2000);
  assert.equal(page.total, page.catalog_total);
  assert.equal(page.count, 5);
  assert.equal(page.offset, 0);
  assert.equal(page.has_more, true);
  assert.equal((page.toolkits as Array<Record<string, unknown>>).length, 5);
  assert.equal((page.toolkits as Array<Record<string, unknown>>)[0].slug, "gmail");
});

Deno.test("Composio catalog search and category filters cover all apps", () => {
  const found = composioToolkits({ query: "stripe", limit: 10 });
  assert.ok(
    (found.toolkits as Array<Record<string, unknown>>).some(
      (app) => app.slug === "stripe",
    ),
  );

  const category = composioToolkits({ category: "crm", limit: 10 });
  assert.ok(Number(category.total) > 0);
  assert.ok(
    (category.toolkits as Array<Record<string, unknown>>).every(
      (app) => String(app.category).toLowerCase() === "crm",
    ),
  );

  const underscore = composioToolkits({ query: "_2chat", limit: 10 });
  assert.ok(
    (underscore.toolkits as Array<Record<string, unknown>>).some(
      (app) => app.slug === "_2chat",
    ),
  );
});

Deno.test("Composio catalog reports the final page correctly", () => {
  const total = Number(composioToolkits({ limit: 1 }).catalog_total);
  const last = composioToolkits({ limit: 5, offset: total - 5 });
  assert.equal(last.has_more, false);
  assert.equal(last.count, 5);
});
