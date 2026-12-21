import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import sharp from "sharp";

import type { dbClient } from "@subscriber.dev/db/client";
import * as userRepo from "@subscriber.dev/db/repository/user.repo";
import { generateUID } from "@subscriber.dev/shared/utils";

import {
  deleteAvatar,
  detectImage,
  MAX_IMAGE_BYTES,
  putPublicObject,
  storageConfigured,
} from "../uploads/storage.js";

@Injectable()
export class UserService {
  async getUser(db: dbClient, userId: number) {
    const result = await userRepo.getById(db, userId);

    if (!result) {
      throw new NotFoundException("User not found");
    }

    return {
      ...result,
    };
  }

  async updateUser(
    db: dbClient,
    userId: string,
    data: { name?: string; image?: string | null },
  ) {
    const name = data.name === "" ? undefined : data.name;
    const image = data.image === "" ? null : data.image;
    if (name === undefined && image === undefined)
      throw new BadRequestException("Provide a name or profile picture.");
    const result = await userRepo.update(db, userId, { name, image });

    if (!result) {
      throw new NotFoundException("User not found");
    }

    if (result.previousImage && result.previousImage !== result.profile.image)
      await this.cleanupAvatar(userId, result.previousImage);
    return result.profile;
  }

  private async cleanupAvatar(userId: string, url: string) {
    try {
      await deleteAvatar(userId, url);
    } catch {
      // A cleanup failure must never roll back a committed profile or remove its new picture.
      Logger.warn("Could not delete an unused avatar", UserService.name);
    }
  }

  async uploadAvatar(
    db: dbClient,
    userId: string,
    bytes: Uint8Array,
    name?: string,
  ) {
    if (!storageConfigured())
      throw new ServiceUnavailableException(
        "Profile picture uploads aren’t configured on this server.",
      );
    if (bytes.length > MAX_IMAGE_BYTES || !(await detectImage(bytes)))
      throw new BadRequestException(
        "Choose a PNG, JPEG, GIF or WebP image up to 5 MB.",
      );
    let image: Buffer;
    try {
      image = await sharp(bytes, { limitInputPixels: 40_000_000 })
        .rotate()
        .resize(256, 256)
        .webp()
        .toBuffer();
    } catch {
      throw new BadRequestException(
        "Couldn’t read this picture. Try another image.",
      );
    }
    let url: string;
    try {
      url = await putPublicObject(
        `avatars/${userId}/${generateUID()}.webp`,
        image,
        "image/webp",
      );
    } catch {
      throw new ServiceUnavailableException(
        "Couldn’t upload your picture. Try again.",
      );
    }
    try {
      if (url.length > 255 || !URL.canParse(url) || !/^https?:\/\//i.test(url))
        throw new ServiceUnavailableException(
          "Profile picture storage URL is invalid.",
        );
      return await this.updateUser(db, userId, { name, image: url });
    } catch (error) {
      await this.cleanupAvatar(userId, url);
      throw error;
    }
  }

  async listAgents(db: dbClient, userId: number) {
    const agents = await userRepo.listAgents(db, userId);
    // A client can have more than one consent. Revocation covers all of them.
    const seen = new Set<string>();
    return agents.flatMap((agent) => {
      if (seen.has(agent.clientId)) return [];
      seen.add(agent.clientId);
      return [{ ...agent, connectedAt: agent.connectedAt.toISOString() }];
    });
  }

  async disconnectAgent(db: dbClient, userId: number, clientId: string) {
    const disconnected = await userRepo.disconnectAgent(db, userId, clientId);

    if (!disconnected) {
      throw new NotFoundException("Agent not found");
    }
  }
}
