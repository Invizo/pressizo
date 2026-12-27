import { Validator } from "@seriousme/openapi-schema-validator";
import { answerCategories, answerPicture, answerPost, answerPosts } from "@studio/core/website/http";
import { websiteOpenApi } from "@studio/core/website/openapi";
import { ask, createWebsiteFixture, type WebsiteFixture } from "@studio/core/website/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

let fx: WebsiteFixture;
let key: string;
beforeAll(async () => {
  fx = await createWebsiteFixture();
  ({ key } = await fx.makeKey());
});
afterAll(() => fx.auth.close());

const description = websiteOpenApi("https://studio.example.com");

/** The schema of an answer with every reference filled in. */
function schemaOf(path: keyof typeof description.paths, status: string) {
  const { responses } = description.paths[path].get;
  const { content } = (
    responses as unknown as Record<string, { content: Record<string, { schema: object }> }>
  )[status]!;
  const filled = JSON.parse(JSON.stringify(content["application/json"]!.schema), (_, value: unknown) => {
    const name = (value as { $ref?: string } | null)?.$ref?.split("/").at(-1);
    return name ? description.components.schemas[name as "Post"] : value;
  }) as Parameters<typeof z.fromJSONSchema>[0];
  return z.fromJSONSchema(filled);
}

describe("the description of the API for websites", () => {
  it("is valid OpenAPI", async () => {
    const result = await new Validator().validate(JSON.parse(JSON.stringify(description)));
    expect(result.errors).toBeUndefined();
    expect(result.valid).toBe(true);
  });

  it("fits the real answers of every address", async () => {
    const p = await fx.addPicture();
    await fx.addPost({
      slug: "full",
      cover: p.src,
      category: "Guides",
      tags: ["a"],
      seoTitle: "S",
      body: `![x](${p.src})`,
    });
    await fx.addPost({ slug: "plain" });
    const posts = "/{app}/posts";
    const post = "/{app}/posts/{slug}";
    const categories = "/{app}/categories";
    const cases: [Response, keyof typeof description.paths][] = [
      [await answerPosts(fx.deps, ask("shop/posts?limit=1", key), "shop"), posts],
      [await answerPosts(fx.deps, ask("shop/posts?limit=0", key), "shop"), posts],
      [await answerPosts(fx.deps, ask("shop/posts"), "shop"), posts],
      [await answerPosts(fx.deps, ask("notes/posts", key), "notes"), posts],
      [await answerPost(fx.deps, ask("shop/posts/full", key), "shop", "full"), post],
      [await answerPost(fx.deps, ask("shop/posts/plain", key), "shop", "plain"), post],
      [await answerPost(fx.deps, ask("shop/posts/none", key), "shop", "none"), post],
      [await answerCategories(fx.deps, ask("shop/categories", key), "shop"), categories],
      [await answerCategories(fx.deps, ask("shop/categories"), "shop"), categories],
      [await answerPicture(fx.deps, ask("shop/images/x"), "shop", "x"), "/{app}/images/{file}"],
    ];
    expect(cases.map(([res]) => res.status)).toEqual([200, 400, 401, 404, 200, 200, 404, 200, 401, 404]);
    for (const [res, path] of cases) {
      const parsed = schemaOf(path, String(res.status)).safeParse(await res.json());
      expect([path, res.status, parsed.error?.issues]).toEqual([path, res.status, undefined]);
    }
    // The comparison itself notices a field that is not described.
    expect(schemaOf("/{app}/posts", "200").safeParse({ posts: [], nextCursor: null, more: 1 }).success).toBe(
      false,
    );
  });
});
