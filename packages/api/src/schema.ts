import { z } from "zod";
import type { Operation } from "./operation";

export type JsonSchema = {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  [key: string]: unknown;
};

const convert = (shape: z.ZodObject, io: "input" | "output"): JsonSchema => {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(shape, {
    target: "draft-2020-12",
    io,
    // A program checks answers against the description it read when it started. With a closed one, every field that a
    // later version adds would make the calls of open chats fail.
    override: ({ jsonSchema }) => {
      if (io === "output" && jsonSchema.additionalProperties === false)
        delete jsonSchema.additionalProperties;
    },
  }) as JsonSchema;
  return schema;
};

const cache = new WeakMap<Operation, { input: JsonSchema; output: JsonSchema }>();

/** The JSON Schemas of an operation, made from the same definitions that check its input. */
export function schemasOf(operation: Operation): { input: JsonSchema; output: JsonSchema } {
  let schemas = cache.get(operation);
  if (!schemas) {
    schemas = { input: convert(operation.input, "input"), output: convert(operation.output, "output") };
    cache.set(operation, schemas);
  }
  return schemas;
}

export const pathParams = (operation: Operation): string[] =>
  [...operation.http.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);
