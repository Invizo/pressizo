/**
 * LinkedIn adapter: Posts API with the versioned `Linkedin-Version` header, Images API, Videos API.
 * Docs read 2026-12-21 (see docs/network-apis.md): learn.microsoft.com/en-us/linkedin/marketing/community-management/
 * shares/posts-api, shares/images-api, shares/videos-api, shares/network-update-social-actions,
 * organizations/share-statistics, organizations/follower-statistics.
 */
import { authMethods } from "./base";
import { withLink } from "./counting";
import { PermanentError, isNetworkError } from "./errors";
import { bearerHeader, createHttp } from "./http";
import { NETWORK_LIMITS } from "./limits";
import type {
  AdapterDeps,
  AdapterTarget,
  Credentials,
  MetricSnapshot,
  NetworkAdapter,
  PostMedia,
  PublishInput,
  PublishResult,
  RemotePost,
} from "./types";

const PART_BYTES = 4 * 1024 * 1024; // the Videos API splits files into 4 MiB parts
const MAX_VIDEO_POLLS = 60;

/** Characters the post text format treats as markup. `#` stays so hashtags work. */
export const escapeCommentary = (text: string) => text.replace(/[\\|{}@[\]()<>*_~]/g, (c) => `\\${c}`);

const urnPath = (urn: string) => encodeURIComponent(urn);
const postUrl = (urn: string) => `https://www.linkedin.com/feed/update/${urn}/`;

export function createLinkedInAdapter(deps: AdapterDeps): NetworkAdapter {
  const http = createHttp(deps, "LinkedIn");
  const api = deps.settings.apiUrl;
  const headers = (creds: Credentials) => ({
    ...bearerHeader(creds.accessToken),
    "linkedin-version": deps.settings.linkedinVersion,
    "x-restli-protocol-version": "2.0.0",
  });

  async function uploadImage(creds: Credentials, owner: string, media: PostMedia): Promise<string> {
    const init = await http.call(
      `${api}/rest/images?action=initializeUpload`,
      { method: "POST", headers: headers(creds), json: { initializeUploadRequest: { owner } } },
      creds,
    );
    const { uploadUrl, image } = init.body?.value ?? {};
    if (!uploadUrl || !image)
      throw new PermanentError("LinkedIn did not give an upload address", init.status, "rejected");
    await http.call(
      uploadUrl,
      {
        method: "PUT",
        headers: { ...bearerHeader(creds.accessToken), "content-type": "application/octet-stream" },
        bytes: await media.read(),
      },
      creds,
    );
    return String(image);
  }

  async function uploadVideo(creds: Credentials, owner: string, media: PostMedia): Promise<string> {
    const bytes = await media.read();
    const init = await http.call(
      `${api}/rest/videos?action=initializeUpload`,
      {
        method: "POST",
        headers: headers(creds),
        json: {
          initializeUploadRequest: {
            owner,
            fileSizeBytes: bytes.length,
            uploadCaptions: false,
            uploadThumbnail: false,
          },
        },
      },
      creds,
    );
    const value = init.body?.value;
    const instructions: Array<{ uploadUrl: string; firstByte: number; lastByte: number }> =
      value?.uploadInstructions ?? [];
    if (!value?.video || instructions.length === 0)
      throw new PermanentError("LinkedIn did not give video upload instructions", init.status, "rejected");
    const etags: string[] = [];
    for (const part of instructions) {
      const res = await http.call(
        part.uploadUrl,
        {
          method: "PUT",
          headers: { ...bearerHeader(creds.accessToken), "content-type": "application/octet-stream" },
          bytes: bytes.slice(part.firstByte, Math.min(part.lastByte + 1, part.firstByte + PART_BYTES)),
        },
        creds,
      );
      const etag = res.headers.get("etag");
      if (!etag)
        throw new PermanentError("LinkedIn did not return an ETag for a video part", res.status, "rejected");
      etags.push(etag);
    }
    await http.call(
      `${api}/rest/videos?action=finalizeUpload`,
      {
        method: "POST",
        headers: headers(creds),
        json: {
          finalizeUploadRequest: {
            video: value.video,
            uploadToken: value.uploadToken ?? "",
            uploadedPartIds: etags,
          },
        },
      },
      creds,
    );
    for (let polls = 0; polls < MAX_VIDEO_POLLS; polls += 1) {
      const res = await http.call(
        `${api}/rest/videos/${urnPath(value.video)}`,
        { headers: headers(creds) },
        creds,
      );
      const status = res.body?.status;
      if (status === "AVAILABLE") return String(value.video);
      if (status === "PROCESSING_FAILED")
        throw new PermanentError(
          `LinkedIn could not process ${media.fileName}: ${String(res.body?.processingFailureReason ?? "processing failed")}`,
          422,
          "content",
        );
      await http.sleep(2000);
    }
    throw new PermanentError(`LinkedIn was still processing ${media.fileName} after waiting`, 408, "content");
  }

  async function content(creds: Credentials, owner: string, post: PublishInput) {
    const images = post.media.filter((m) => m.kind === "image");
    const video = post.media.find((m) => m.kind === "video");
    if (video) return { media: { id: await uploadVideo(creds, owner, video) } };
    if (images.length === 0) return undefined;
    const uploaded: Array<{ id: string; altText?: string }> = [];
    for (const image of images) {
      uploaded.push({
        id: await uploadImage(creds, owner, image),
        ...(image.altText ? { altText: image.altText.slice(0, 4086) } : {}),
      });
    }
    return uploaded.length === 1 ? { media: uploaded[0]! } : { multiImage: { images: uploaded } };
  }

  return {
    network: "linkedin",
    limits: NETWORK_LIMITS.linkedin,
    ...authMethods("linkedin", deps),

    async publish(creds, target, post, _idempotencyKey): Promise<PublishResult> {
      const owner = target.externalId;
      const media = await content(creds, owner, post);
      const res = await http.call(
        `${api}/rest/posts`,
        {
          method: "POST",
          headers: headers(creds),
          json: {
            author: owner,
            commentary: escapeCommentary(withLink(post.text, post.link?.url)),
            visibility: "PUBLIC",
            distribution: {
              feedDistribution: "MAIN_FEED",
              targetEntities: [],
              thirdPartyDistributionChannels: [],
            },
            ...(media ? { content: media } : {}),
            lifecycleState: "PUBLISHED",
            isReshareDisabledByAuthor: false,
          },
        },
        creds,
      );
      const id = res.headers.get("x-restli-id");
      if (!id)
        throw new PermanentError(
          "LinkedIn accepted the post but did not return its id",
          res.status,
          "rejected",
        );
      return { remoteId: id, url: postUrl(id) };
    },

    commentRepeatable: false,
    async comment(creds, target, remoteId, text): Promise<string> {
      const res = await http.call(
        `${api}/rest/socialActions/${encodeURIComponent(remoteId)}/comments`,
        {
          method: "POST",
          headers: headers(creds),
          json: { actor: target.externalId, object: remoteId, message: { text } },
        },
        creds,
      );
      const id = res.headers.get("x-restli-id") ?? String(res.body?.id ?? "");
      if (!id)
        throw new PermanentError(
          "LinkedIn accepted the comment but did not return its id",
          res.status,
          "rejected",
        );
      return id;
    },

    async findRecent(creds, target, since): Promise<RemotePost[]> {
      const res = await http.call(
        `${api}/rest/posts?author=${urnPath(target.externalId)}&q=author&count=50&sortBy=LAST_MODIFIED`,
        { headers: headers(creds) },
        creds,
      );
      return (res.body?.elements ?? [])
        .filter((p: { createdAt?: number }) => (p.createdAt ?? 0) >= since.getTime())
        .map((p: { id: string; commentary: string; createdAt: number }) => ({
          remoteId: String(p.id),
          url: postUrl(String(p.id)),
          text: String(p.commentary ?? ""),
          createdAt: new Date(p.createdAt).toISOString(),
        }));
    },

    async metrics(creds, target, remoteIds): Promise<MetricSnapshot[]> {
      if (remoteIds.length === 0) return [];
      if (target.externalId.startsWith("urn:li:organization:")) {
        const list = remoteIds.map(urnPath).join(",");
        const res = await http.call(
          `${api}/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${urnPath(target.externalId)}&shares=List(${list})`,
          { headers: headers(creds) },
          creds,
        );
        const by = new Map<string, Record<string, number>>();
        for (const e of res.body?.elements ?? []) {
          if (e.share) by.set(String(e.share), numbers(e.totalShareStatistics));
        }
        return remoteIds.map((id) =>
          by.has(id)
            ? { remoteId: id, metrics: by.get(id)! }
            : { remoteId: id, metrics: {}, unavailable: "LinkedIn returned no statistics for this post" },
        );
      }
      // A member's own posts: only likes and comments are readable (r_member_social is restricted).
      const out: MetricSnapshot[] = [];
      for (const id of remoteIds) {
        try {
          const res = await http.call(
            `${api}/rest/socialActions/${urnPath(id)}`,
            { headers: headers(creds) },
            creds,
          );
          out.push({
            remoteId: id,
            metrics: {
              totalLikes: Number(res.body?.likesSummary?.totalLikes ?? 0),
              totalFirstLevelComments: Number(res.body?.commentsSummary?.totalFirstLevelComments ?? 0),
            },
          });
        } catch (error) {
          if (!isNetworkError(error) || error.kind !== "permanent") throw error;
          out.push({
            remoteId: id,
            metrics: {},
            unavailable: "LinkedIn does not share numbers for personal posts with this app",
          });
        }
      }
      return out;
    },

    async remove(creds, _target, remoteId) {
      await http.call(
        `${api}/rest/posts/${urnPath(remoteId)}`,
        { method: "DELETE", headers: headers(creds) },
        creds,
      );
    },

    async followers(creds, target: AdapterTarget): Promise<number | null> {
      if (!target.externalId.startsWith("urn:li:organization:")) return null;
      const res = await http.call(
        `${api}/rest/networkSizes/${urnPath(target.externalId)}?edgeType=COMPANY_FOLLOWED_BY_MEMBER`,
        { headers: headers(creds) },
        creds,
      );
      const n = res.body?.firstDegreeSize;
      return typeof n === "number" ? n : null;
    },
  };
}

function numbers(source: Record<string, unknown> | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(source ?? {})) if (typeof v === "number") out[k] = v;
  return out;
}
