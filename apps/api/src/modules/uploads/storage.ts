import { AwsClient } from "aws4fetch";
import sharp from "sharp";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const IMAGE_FORMATS: Record<string, { type: string; ext: string }> = {
  png: { type: "image/png", ext: "png" },
  jpeg: { type: "image/jpeg", ext: "jpg" },
  gif: { type: "image/gif", ext: "gif" },
  webp: { type: "image/webp", ext: "webp" },
};

export async function detectImage(bytes: Uint8Array) {
  try {
    const { format } = await sharp(bytes).metadata();
    return IMAGE_FORMATS[format] ?? null;
  } catch {
    return null;
  }
}

function config() {
  const endpoint = process.env.S3_ENDPOINT;
  const accessKeyId = process.env.S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;
  const bucket = process.env.ASSETS_BUCKET;
  const publicUrl = process.env.ASSETS_URL;
  if (!endpoint || !accessKeyId || !secretAccessKey || !bucket || !publicUrl) {
    return null;
  }
  const region = process.env.S3_REGION ?? "us-east-1";
  return { endpoint, accessKeyId, secretAccessKey, bucket, publicUrl, region };
}

export function storageConfigured() {
  return config() !== null;
}

export async function putPublicObject(
  key: string,
  body: Uint8Array,
  contentType: string,
): Promise<string> {
  const settings = config();
  if (!settings) throw new Error("File storage isn't configured");
  const client = storageClient(settings);
  const response = await client.fetch(
    `${settings.endpoint.replace(/\/$/, "")}/${settings.bucket}/${key}`,
    {
      method: "PUT",
      body: new Uint8Array(body),
      headers: {
        "Content-Type": contentType,
        "Cache-Control": key.startsWith("avatars/")
          ? "no-store"
          : "public, max-age=31536000, immutable",
      },
    },
  );
  if (!response.ok) {
    throw new Error(`Upload failed with status ${response.status}`);
  }
  return `${settings.publicUrl.replace(/\/$/, "")}/${key}`;
}

function storageClient(settings: NonNullable<ReturnType<typeof config>>) {
  return new AwsClient({
    accessKeyId: settings.accessKeyId,
    secretAccessKey: settings.secretAccessKey,
    service: "s3",
    region: settings.region,
  });
}

export function avatarKey(userPublicId: string, url: string) {
  const base = process.env.ASSETS_URL?.replace(/\/$/, "");
  if (!base || !/^[a-z0-9]+$/.test(userPublicId)) return;
  const prefix = "avatars/" + userPublicId + "/";
  if (!url.startsWith(base + "/" + prefix)) return;
  const file = url.slice(base.length + 1 + prefix.length);
  if (/^[a-z0-9]+\.webp$/.test(file)) return prefix + file;
}

export async function deleteAvatar(userPublicId: string, url: string) {
  const key = avatarKey(userPublicId, url);
  if (!key) return;
  const settings = config();
  if (!settings) throw new Error("File storage isn't configured");
  const response = await storageClient(settings).fetch(
    settings.endpoint.replace(/\/$/, "") + "/" + settings.bucket + "/" + key,
    { method: "DELETE" },
  );
  if (!response.ok && response.status !== 404)
    throw new Error("Avatar deletion failed");
}
