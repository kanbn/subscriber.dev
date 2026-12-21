import { ServiceUnavailableException } from "@nestjs/common";
import { AwsClient } from "aws4fetch";

export function privateStorage() {
  const {
    S3_ENDPOINT: endpoint,
    S3_ACCESS_KEY_ID: accessKeyId,
    S3_SECRET_ACCESS_KEY: secretAccessKey,
    IMPORTS_BUCKET: bucket,
  } = process.env;
  if (
    !endpoint ||
    !accessKeyId ||
    !secretAccessKey ||
    !bucket ||
    bucket === process.env.ASSETS_BUCKET ||
    !/^[a-z0-9][a-z0-9.-]+$/.test(bucket)
  )
    throw new ServiceUnavailableException(
      "Configure a private imports bucket before uploading a CSV.",
    );
  const client = new AwsClient({
    accessKeyId,
    secretAccessKey,
    service: "s3",
    region: process.env.S3_REGION ?? "us-east-1",
    retries: 2,
  });
  const url = (id: string) =>
    endpoint.replace(/\/$/, "") +
    "/" +
    bucket +
    "/subscriber-imports/" +
    id +
    ".csv";
  return {
    async sign(id: string, size: number) {
      const request = await client.sign(url(id) + "?X-Amz-Expires=900", {
        method: "PUT",
        headers: { "content-length": String(size) },
        aws: { signQuery: true, allHeaders: true },
      });
      return request.url;
    },
    async read(id: string, size: number) {
      const response = await client.fetch(url(id), {
        signal: AbortSignal.timeout(30 * 60000),
      });
      if (
        !response.ok ||
        !response.body ||
        Number(response.headers.get("content-length")) !== size
      ) {
        await response.body?.cancel();
        throw new ServiceUnavailableException(
          "The uploaded CSV could not be read.",
        );
      }
      return response.body;
    },
    async remove(id: string) {
      const response = await client.fetch(url(id), {
        method: "DELETE",
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok && response.status !== 404)
        throw new ServiceUnavailableException("CSV cleanup failed.");
    },
  };
}
