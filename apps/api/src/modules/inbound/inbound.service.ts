import { Injectable } from "@nestjs/common";

import type { dbClient } from "@subscriber.dev/db/client";
import * as environmentIntegrationsRepo from "@subscriber.dev/db/repository/environmentIntegrations.repo";
import * as inboundEventRepo from "@subscriber.dev/db/repository/inboundEvent.repo";
import { topics } from "@subscriber.dev/db/repository/list.repo";

import { isSourceReady } from "./inboundSource.js";
import { listEvents } from "./listEvents.js";
import { INBOUND_SOURCES } from "./sources/index.js";

@Injectable()
export class InboundService {
  async listEvents(
    db: dbClient,
    environmentId: number,
    opts: { source?: string; limit: number; offset: number },
  ) {
    const rows = await inboundEventRepo.listInboundEvents(
      db,
      environmentId,
      opts,
    );
    return {
      events: rows.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
        processedAt: row.processedAt?.toISOString() ?? null,
      })),
      limit: opts.limit,
      offset: opts.offset,
    };
  }

  async listTriggerSources(db: dbClient, environmentId: number) {
    const integrations = await environmentIntegrationsRepo.listByEnvironment(
      db,
      environmentId,
    );
    const lists = await topics(db, environmentId);
    const sources = Object.values(INBOUND_SOURCES).map((source) => ({
      source: source.source,
      name: source.name,
      connected: integrations.some(
        (i) => i.type === source.source && isSourceReady(i),
      ),
      events: source.events.map((e) => ({ name: e.name, label: e.label })),
    }));
    if (lists.length)
      sources.push({
        source: "lists",
        name: "Lists",
        connected: true,
        events: listEvents(lists),
      });
    return { sources };
  }
}
