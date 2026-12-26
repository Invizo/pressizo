import { sniffFile } from "../media/sniff";
import { createCaller, modelIds, type AiCallOptions } from "./call";
import type { ImageMaker } from "./provider";

type ImagesAnswer = { data?: { b64_json?: unknown }[] };

export type ImageOptions = AiCallOptions & {
  /** Where a picture is asked for. */
  path: string;
  /** Where the provider lists the models that make pictures. */
  listPath: string;
  /** Leaves out the other models, when the list holds every kind. */
  keep?: (id: string) => boolean;
  /** The provider's own way to ask for a 16:9 picture. */
  extra: Record<string, unknown>;
};

/** Photos and drawings made of pixels. An SVG is code and a GIF may move, so neither becomes a cover. */
const PICTURES = ["image/jpeg", "image/png", "image/webp"];

/**
 * Providers that answer with the picture itself, as base64 in `data[0].b64_json`. One that answers with a link does not
 * fit here: the server would have to call an address it read in an answer.
 */
export function createImageMaker(options: ImageOptions): ImageMaker {
  const api = createCaller(options);
  return {
    async listModels(credential) {
      const ids = modelIds(await api.get(options.listPath, credential));
      return options.keep ? ids.filter(options.keep) : ids;
    },

    async make({ credential, model, prompt }) {
      const json = (await api.post(options.path, credential, {
        model,
        prompt,
        ...options.extra,
      })) as ImagesAnswer | null;
      const encoded = json?.data?.[0]?.b64_json;
      if (typeof encoded !== "string") throw api.fail("empty");
      const bytes = Buffer.from(encoded, "base64");
      const type = await sniffFile(bytes);
      if (!type || !PICTURES.includes(type.mime)) throw api.fail("empty");
      return bytes;
    },
  };
}
