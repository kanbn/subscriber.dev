import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";

import type { dbClient } from "@subscriber.dev/db/client";
import * as environmentIntegrationsRepo from "@subscriber.dev/db/repository/environmentIntegrations.repo";
import * as managed from "@subscriber.dev/db/repository/managedSending.repo";
import * as workflowRepo from "@subscriber.dev/db/repository/workflow.repo";

import { decrypt, encrypt } from "../../common/encryption.js";
import { isSourceReady } from "../inbound/inboundSource.js";
import { INBOUND_SOURCES } from "../inbound/sources/index.js";
import { CONFIGURABLE_INTEGRATIONS } from "./providers/index.js";

function getProvider(type: string) {
  return Object.hasOwn(CONFIGURABLE_INTEGRATIONS, type)
    ? CONFIGURABLE_INTEGRATIONS[type]
    : undefined;
}

function checkVersion(
  version: string | undefined,
  current?: { updatedAt: Date },
) {
  if (
    version !== undefined &&
    version !== (current?.updatedAt.toISOString() ?? "new")
  )
    throw new ConflictException(
      "This integration changed. Reopen it to review the latest settings.",
    );
}

function toResponse(row: {
  encryptedSecret: string | null;
  type: string;
  config: Record<string, unknown>;
  updatedAt: Date;
  priority: number;
}) {
  return {
    type: row.type,
    ...row.config,
    ...getProvider(row.type)?.describe?.(row.config),
    ...(Object.hasOwn(INBOUND_SOURCES, row.type)
      ? { ready: isSourceReady(row) }
      : {}),
    priority: row.priority,
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function available(db: dbClient, env: number) {
  const row = await managed.get(db, env);
  return !!row && !row.plan.paused && managed.ready(row.domain);
}

@Injectable()
export class IntegrationsService {
  async upsert(
    db: dbClient,
    environmentId: number,
    type: string,
    body: Record<string, unknown>,
    updatedBy: number | null,
    version?: string,
  ) {
    const provider = getProvider(type);
    if (!provider) {
      throw new NotFoundException(`Unknown integration type: ${type}`);
    }

    const configResult = provider.configSchema.safeParse(body);
    if (!configResult.success) {
      throw new BadRequestException({
        message: "Validation failed",
        errors: configResult.error.issues,
      });
    }

    const current = await environmentIntegrationsRepo.getByEnvironmentAndType(
      db,
      environmentId,
      type,
    );
    checkVersion(version, current);
    const parsed = configResult.data as Record<string, unknown>;
    const hostChanged =
      type === "smtp" && current && current.config.host !== parsed.host;
    if (hostChanged && (!body.user || !body.password)) {
      throw new BadRequestException(
        "Enter the SMTP username and password for the new host.",
      );
    }
    let config = provider.prepareConfig
      ? (provider.prepareConfig(parsed, current?.config) as Record<
          string,
          unknown
        >)
      : parsed;
    const storedSecret =
      !hostChanged && current?.encryptedSecret
        ? (JSON.parse(decrypt(current.encryptedSecret)) as Record<
            string,
            unknown
          >)
        : {};
    const secretResult = provider.secretSchema.safeParse({
      ...storedSecret,
      ...body,
    });
    if (!secretResult.success) {
      throw new BadRequestException({
        message: "Validation failed",
        errors: secretResult.error.issues,
      });
    }

    if (provider.verify) {
      try {
        await provider.verify(config, secretResult.data);
      } catch (error) {
        throw new BadRequestException(
          error instanceof Error
            ? error.message
            : "Failed to verify integration",
        );
      }
    }

    // Verification can take time. Recheck under the lock before changing Stripe or writing.
    return environmentIntegrationsRepo.withIntegrationLock(
      db,
      environmentId,
      type,
      async (tx) => {
        const latest =
          await environmentIntegrationsRepo.getByEnvironmentAndType(
            tx,
            environmentId,
            type,
          );
        if (
          latest?.id !== current?.id ||
          latest?.updatedAt.getTime() !== current?.updatedAt.getTime()
        )
          throw new ConflictException(
            "This integration changed. Reopen it to review the latest settings.",
          );
        let secret: unknown = secretResult.data;
        if (provider.connect) {
          let connected: { config: unknown; secret: unknown };
          try {
            connected = await provider.connect(config, secret);
          } catch (error) {
            throw new BadRequestException(
              error instanceof Error
                ? error.message
                : "Failed to connect integration",
            );
          }
          config = connected.config as Record<string, unknown>;
          secret = connected.secret;
        }

        const encryptedSecret = encrypt(JSON.stringify(secret));

        const existing = await environmentIntegrationsRepo.listByEnvironment(
          tx,
          environmentId,
        );
        if (type !== "stripe" && existing.some((i) => i.type === "managed"))
          throw new ConflictException(
            "Contact support to switch away from managed sending.",
          );
        const priorities = existing.map((i) => i.priority);
        const priorityIfNew =
          priorities.length > 0 ? Math.max(...priorities) + 1 : 1;

        const row = await environmentIntegrationsRepo.upsertIntegration(
          tx,
          environmentId,
          type,
          config,
          encryptedSecret,
          updatedBy,
          priorityIfNew,
        );

        return toResponse(row);
      },
    );
  }

  async setPrimary(
    db: dbClient,
    environmentId: number,
    type: string,
    version?: string,
  ) {
    if (type === "managed")
      throw new ConflictException("Contact support to change managed sending.");
    const row = await environmentIntegrationsRepo.withIntegrationLock(
      db,
      environmentId,
      type,
      async (tx) => {
        if (version !== undefined)
          checkVersion(
            version,
            await environmentIntegrationsRepo.getByEnvironmentAndType(
              tx,
              environmentId,
              type,
            ),
          );
        return environmentIntegrationsRepo.setPrimary(tx, environmentId, type);
      },
    );
    if (!row) throw new NotFoundException("Integration not configured");

    return toResponse(row);
  }

  async get(db: dbClient, environmentId: number, type: string) {
    const row = await environmentIntegrationsRepo.getByEnvironmentAndType(
      db,
      environmentId,
      type,
    );
    if (!row) throw new NotFoundException("Integration not configured");

    if (type === "managed" && !(await available(db, environmentId)))
      return toResponse({ ...row, config: {} });
    if (!Object.hasOwn(INBOUND_SOURCES, type)) return toResponse(row);
    return {
      ...toResponse(row),
      triggerCount: await workflowRepo.countTriggersForSource(
        db,
        environmentId,
        type,
      ),
    };
  }

  async list(db: dbClient, environmentId: number) {
    const rows = await environmentIntegrationsRepo.listByEnvironment(
      db,
      environmentId,
    );
    const marker = rows.find((i) => i.type === "managed");
    if (marker && !(await available(db, environmentId))) marker.config = {};
    return { integrations: rows.map(toResponse) };
  }

  async delete(
    db: dbClient,
    environmentId: number,
    type: string,
    version?: string,
  ) {
    if (type === "managed")
      throw new ConflictException("Contact support to change managed sending.");
    const row = await environmentIntegrationsRepo.withIntegrationLock(
      db,
      environmentId,
      type,
      async (tx) => {
        if (version !== undefined)
          checkVersion(
            version,
            await environmentIntegrationsRepo.getByEnvironmentAndType(
              tx,
              environmentId,
              type,
            ),
          );
        return environmentIntegrationsRepo.deleteIntegration(
          tx,
          environmentId,
          type,
        );
      },
    );
    if (!row) throw new NotFoundException("Integration not configured");

    const provider = getProvider(type);
    if (provider?.disconnect && row.encryptedSecret) {
      try {
        await provider.disconnect(
          row.config,
          JSON.parse(decrypt(row.encryptedSecret)),
        );
      } catch {
        return;
      }
    }
  }
}
