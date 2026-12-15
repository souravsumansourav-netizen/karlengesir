import { AwsClient } from "aws4fetch";
import { MULTIPART_THRESHOLD_BYTES, MULTIPART_PART_SIZE_BYTES } from "../constants";
import { formatContentDisposition } from "../utils";
import { getEnvVar } from "../env";
import type {
  StorageProvider,
  CreateUploadResult,
  StoragePart,
  StaleMultipartUpload,
} from "./types";

/**
 * Backblaze B2 (S3-compatible API) via aws4fetch.
 *
 * aws4fetch is a ~6 KB SigV4 signer built on WebCrypto. It replaces the AWS SDK,
 * which added megabytes to the Worker bundle and a lot of CPU per request —
 * important on Cloudflare's free plan (10 ms CPU per request).
 */

const PRESIGN_SECONDS = 3600;

/** Encode each path segment of an object key (keep the slashes). */
function encodeKey(key: string): string {
  return key
    .split("/")
    .map((seg) =>
      encodeURIComponent(seg).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    )
    .join("/");
}

function xmlValues(xml: string, tag: string): string[] {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g");
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) out.push(decodeXml(m[1]));
  return out;
}

function decodeXml(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);
}

async function s3Error(res: Response, action: string): Promise<Error> {
  const body = await res.text().catch(() => "");
  const code = xmlValues(body, "Code")[0];
  const message = xmlValues(body, "Message")[0];
  return new Error(`B2 ${action} failed (${res.status}${code ? ` ${code}` : ""})${message ? `: ${message}` : ""}`);
}

export class B2Provider implements StorageProvider {
  public readonly name = "b2";
  private aws: AwsClient;
  private base: string; // https://endpoint/bucket

  constructor() {
    const keyId = getEnvVar("B2_KEY_ID");
    const appKey = getEnvVar("B2_APPLICATION_KEY");
    const bucket = getEnvVar("B2_BUCKET");
    let endpoint = getEnvVar("B2_ENDPOINT") || "s3.us-east-005.backblazeb2.com";
    const region = getEnvVar("B2_REGION") || "us-east-005";

    if (!keyId || !appKey || !bucket) {
      console.warn(
        "B2Provider initialized without complete credentials (B2_KEY_ID, B2_APPLICATION_KEY, B2_BUCKET)."
      );
    }
    if (!endpoint.startsWith("http://") && !endpoint.startsWith("https://")) {
      endpoint = `https://${endpoint}`;
    }

    this.base = `${endpoint.replace(/\/+$/, "")}/${bucket || ""}`;
    this.aws = new AwsClient({
      accessKeyId: keyId || "dummy-key-id",
      secretAccessKey: appKey || "dummy-app-key",
      service: "s3",
      region,
    });
  }

  private objectUrl(key: string, query?: Record<string, string>): string {
    const url = new URL(`${this.base}/${encodeKey(key)}`);
    if (query) for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    return url.toString();
  }

  /**
   * Signed request to B2. We sign first and then pass the original bytes straight to
   * fetch, instead of using aws.fetch(): that wraps the body in a Request object, and
   * Next.js's patched fetch re-sends such bodies as a chunked stream with no
   * Content-Length — which B2 rejects with "411 MissingContentLength".
   * Retries B2's transient 5xx / 429 responses a couple of times.
   */
  private async send(
    url: string,
    init: { method: string; headers?: Record<string, string>; body?: Uint8Array | string }
  ): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const signed = await this.aws.sign(url, init as RequestInit);
      const res = await fetch(signed.url, {
        method: init.method,
        headers: signed.headers,
        body: init.body as BodyInit | undefined,
        cache: "no-store",
      });
      if ((res.status < 500 && res.status !== 429) || attempt >= 2) return res;
      await res.body?.cancel().catch(() => {});
      await new Promise((r) => setTimeout(r, 200 * 2 ** attempt));
    }
  }

  /** Presigned URL (signature in the query string) that a browser can call directly. */
  private async presign(method: "GET" | "PUT", url: string): Promise<string> {
    const u = new URL(url);
    u.searchParams.set("X-Amz-Expires", String(PRESIGN_SECONDS));
    const signed = await this.aws.sign(u.toString(), { method, aws: { signQuery: true } });
    return signed.url;
  }

  async createUpload({
    key,
    contentType,
    sizeBytes,
    partSize = MULTIPART_PART_SIZE_BYTES,
    multipartThreshold = MULTIPART_THRESHOLD_BYTES,
  }: {
    key: string;
    contentType: string;
    sizeBytes: number;
    partSize?: number;
    multipartThreshold?: number;
  }): Promise<CreateUploadResult> {
    if (sizeBytes <= multipartThreshold) {
      return { mode: "single", uploadUrl: await this.presign("PUT", this.objectUrl(key)), key };
    }

    // B2 minimum part size is 5 MB (last part can be smaller)
    const effectivePartSize = Math.max(partSize, 5 * 1024 * 1024);
    const totalParts = Math.ceil(sizeBytes / effectivePartSize);

    const res = await this.send(this.objectUrl(key, { uploads: "" }), {
      method: "POST",
      headers: { "Content-Type": contentType || "application/octet-stream" },
    });
    if (!res.ok) throw await s3Error(res, "CreateMultipartUpload");
    const uploadId = xmlValues(await res.text(), "UploadId")[0];
    if (!uploadId) {
      throw new Error("Failed to initialize multipart upload: No UploadId received from Backblaze B2");
    }

    const parts = await Promise.all(
      Array.from({ length: totalParts }, async (_, idx) => {
        const partNumber = idx + 1;
        const url = await this.presign(
          "PUT",
          this.objectUrl(key, { partNumber: String(partNumber), uploadId })
        );
        return { partNumber, url };
      })
    );

    return { mode: "multipart", uploadId, key, partSize: effectivePartSize, parts };
  }

  async completeUpload({
    key,
    uploadId,
    parts,
  }: {
    key: string;
    uploadId: string;
    parts: StoragePart[];
  }): Promise<{ location?: string }> {
    const body =
      "<CompleteMultipartUpload>" +
      [...parts]
        .sort((a, b) => a.partNumber - b.partNumber)
        .map(
          (p) =>
            `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>"${escapeXml(p.etag.replace(/^"|"$/g, ""))}"</ETag></Part>`
        )
        .join("") +
      "</CompleteMultipartUpload>";

    const res = await this.send(this.objectUrl(key, { uploadId }), {
      method: "POST",
      headers: { "Content-Type": "application/xml" },
      body,
    });
    const text = await res.text();
    // S3 can return 200 with an <Error> body for this call
    if (!res.ok || text.includes("<Error>")) {
      const code = xmlValues(text, "Code")[0];
      const message = xmlValues(text, "Message")[0];
      throw new Error(`B2 CompleteMultipartUpload failed (${res.status}${code ? ` ${code}` : ""})${message ? `: ${message}` : ""}`);
    }
    return { location: xmlValues(text, "Location")[0] };
  }

  async abortUpload({ key, uploadId }: { key: string; uploadId: string }): Promise<void> {
    const res = await this.send(this.objectUrl(key, { uploadId }), { method: "DELETE" });
    if (!res.ok && res.status !== 404) throw await s3Error(res, "AbortMultipartUpload");
  }

  async getDownloadUrl({
    key,
    originalFilename,
    expiresInSeconds = 300,
  }: {
    key: string;
    originalFilename: string;
    expiresInSeconds?: number;
  }): Promise<string> {
    const u = new URL(this.objectUrl(key));
    u.searchParams.set("response-content-disposition", formatContentDisposition("attachment", originalFilename));
    u.searchParams.set("X-Amz-Expires", String(expiresInSeconds));
    const signed = await this.aws.sign(u.toString(), { method: "GET", aws: { signQuery: true } });
    return signed.url;
  }

  async uploadDirect({
    key,
    body,
    contentType,
  }: {
    key: string;
    body: Buffer | Uint8Array;
    contentType?: string;
  }): Promise<void> {
    const res = await this.send(this.objectUrl(key), {
      method: "PUT",
      headers: { "Content-Type": contentType || "application/octet-stream" },
      body: body as Uint8Array,
    });
    if (!res.ok) throw await s3Error(res, "PutObject");
  }

  async uploadPartDirect({
    key,
    uploadId,
    partNumber,
    body,
  }: {
    key: string;
    uploadId: string;
    partNumber: number;
    body: Buffer | Uint8Array;
  }): Promise<{ etag: string }> {
    const res = await this.send(this.objectUrl(key, { partNumber: String(partNumber), uploadId }), {
      method: "PUT",
      body: body as Uint8Array,
    });
    if (!res.ok) throw await s3Error(res, "UploadPart");
    return { etag: (res.headers.get("ETag") || "").replace(/^"|"$/g, "") };
  }

  async getObjectStream({
    key,
  }: {
    key: string;
  }): Promise<{ stream: ReadableStream | null; contentType?: string; contentLength?: number }> {
    const res = await this.send(this.objectUrl(key), { method: "GET" });
    if (!res.ok) throw await s3Error(res, "GetObject");
    const len = res.headers.get("Content-Length");
    return {
      stream: res.body,
      contentType: res.headers.get("Content-Type") || undefined,
      contentLength: len ? Number(len) : undefined,
    };
  }

  /**
   * Delete an object for good. B2 keeps every version of a file: a plain DeleteObject only
   * hides it, and the hidden copy still counts toward the 10 GB of free storage. So we list
   * the key's versions (and hide markers) and delete each one by version id.
   */
  async deleteObject(key: string): Promise<void> {
    let versions: string[] = [];
    try {
      const res = await this.send(`${this.base}?${new URLSearchParams({ versions: "", prefix: key, "max-keys": "100" })}`, {
        method: "GET",
      });
      if (!res.ok) throw await s3Error(res, "ListObjectVersions");
      const xml = await res.text();
      versions = [...xmlValues(xml, "Version"), ...xmlValues(xml, "DeleteMarker")]
        .filter((block) => xmlValues(block, "Key")[0] === key)
        .map((block) => xmlValues(block, "VersionId")[0])
        .filter(Boolean);
    } catch (err) {
      console.warn("B2 version listing failed, falling back to a plain delete:", err);
    }

    if (!versions.length) {
      const res = await this.send(this.objectUrl(key), { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw await s3Error(res, "DeleteObject");
      return;
    }
    for (const versionId of versions) {
      const res = await this.send(this.objectUrl(key, { versionId }), { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw await s3Error(res, "DeleteObject");
    }
  }

  async listStaleMultipartUploads(olderThanHours = 24): Promise<StaleMultipartUpload[]> {
    const res = await this.send(`${this.base}?uploads=`, { method: "GET" });
    if (!res.ok) throw await s3Error(res, "ListMultipartUploads");
    const xml = await res.text();
    const cutoff = Date.now() - olderThanHours * 60 * 60 * 1000;

    return xmlValues(xml, "Upload")
      .map((block) => ({
        uploadId: xmlValues(block, "UploadId")[0] ?? "",
        key: xmlValues(block, "Key")[0] ?? "",
        initiated: xmlValues(block, "Initiated")[0] ? new Date(xmlValues(block, "Initiated")[0]) : undefined,
      }))
      .filter((u) => u.uploadId && u.key && u.initiated && u.initiated.getTime() < cutoff);
  }
}
