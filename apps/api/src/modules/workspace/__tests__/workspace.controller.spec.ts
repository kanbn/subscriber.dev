import { NotFoundException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { UserService } from "../../user/user.service.js";
import { UpdateWorkspaceSchema } from "../dto/update-workspace.dto.js";
import { WorkspaceController } from "../workspace.controller.js";
import { WorkspaceService } from "../workspace.service.js";

vi.mock("@subscriber.dev/db/client", () => ({
  createDrizzleClient: vi.fn().mockReturnValue({}),
}));

const mockUser = {
  id: 1,
  email: "user@example.com",
  publicId: "user_abc",
  name: "Alex",
  emailVerified: true,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const mockWorkspaceService = {
  getWorkspaceForUser: vi.fn(),
  createEnvironment: vi.fn(),
  renameEnvironment: vi.fn(),
  updateWorkspace: vi.fn(),
};

const mockUserService = {
  getUser: vi.fn(),
};

let controller: WorkspaceController;

beforeEach(async () => {
  vi.clearAllMocks();

  const module = await Test.createTestingModule({
    controllers: [WorkspaceController],
    providers: [
      { provide: WorkspaceService, useValue: mockWorkspaceService },
      { provide: UserService, useValue: mockUserService },
    ],
  }).compile();

  controller = module.get(WorkspaceController);
});

describe("createEnvironment", () => {
  it("delegates to the service when the workspace exists", async () => {
    mockWorkspaceService.getWorkspaceForUser.mockResolvedValue({
      id: 10,
      publicId: "ws_abc",
    });
    mockWorkspaceService.createEnvironment.mockResolvedValue({
      publicId: "env_abc",
      name: "Staging",
      slug: "staging",
    });

    const result = await controller.createEnvironment(mockUser, "ws_abc", {
      name: "Staging",
    });

    expect(result).toEqual({
      publicId: "env_abc",
      name: "Staging",
      slug: "staging",
    });
    expect(mockWorkspaceService.createEnvironment).toHaveBeenCalledWith(
      {},
      10,
      1,
      { name: "Staging" },
    );
  });

  it("throws NotFoundException when the workspace doesn't exist or the user has no access", async () => {
    mockWorkspaceService.getWorkspaceForUser.mockResolvedValue(undefined);

    await expect(
      controller.createEnvironment(mockUser, "ws_missing", {
        name: "Staging",
      }),
    ).rejects.toThrow(NotFoundException);
    expect(mockWorkspaceService.createEnvironment).not.toHaveBeenCalled();
  });
});

describe("updateWorkspace", () => {
  it("trims names, clears blank addresses and keeps workspace identifiers out of the update", async () => {
    const input = UpdateWorkspaceSchema.parse({
      name: "  New name  ",
      slug: "replace",
      publicId: "other",
      postalAddress: "   ",
      poweredBy: false,
    });
    mockWorkspaceService.getWorkspaceForUser.mockResolvedValue({
      id: 10,
      publicId: "ws_abc",
    });
    await controller.updateWorkspace(mockUser, "ws_abc", input);
    expect(mockWorkspaceService.getWorkspaceForUser).toHaveBeenCalledWith(
      {},
      mockUser.id,
      "ws_abc",
    );
    expect(mockWorkspaceService.updateWorkspace).toHaveBeenCalledWith(
      {},
      10,
      mockUser.id,
      { name: "New name", postalAddress: null, poweredBy: false },
    );
  });

  it("allows footer-only changes and rejects invalid names", () => {
    expect(UpdateWorkspaceSchema.parse({ postalAddress: "1 Main St" })).toEqual(
      { postalAddress: "1 Main St" },
    );
    for (const name of [" ", "a".repeat(256), null]) {
      expect(UpdateWorkspaceSchema.safeParse({ name }).success).toBe(false);
    }
  });

  it("does not update inaccessible workspaces", async () => {
    mockWorkspaceService.getWorkspaceForUser.mockResolvedValue(undefined);
    await expect(
      controller.updateWorkspace(mockUser, "ws_missing", { name: "New name" }),
    ).rejects.toThrow(NotFoundException);
    expect(mockWorkspaceService.updateWorkspace).not.toHaveBeenCalled();
  });
});

describe("renameEnvironment", () => {
  it("scopes updates to a workspace the user belongs to", async () => {
    mockWorkspaceService.getWorkspaceForUser.mockResolvedValue({ id: 10 });
    await controller.renameEnvironment(mockUser, "ws_abc", "env_abc", {
      name: "QA",
    });
    expect(mockWorkspaceService.getWorkspaceForUser).toHaveBeenCalledWith(
      {},
      mockUser.id,
      "ws_abc",
    );
    expect(mockWorkspaceService.renameEnvironment).toHaveBeenCalledWith(
      {},
      10,
      mockUser.id,
      "env_abc",
      "QA",
    );
  });
  it("does not rename anything if membership is missing", async () => {
    mockWorkspaceService.getWorkspaceForUser.mockResolvedValue(undefined);
    await expect(
      controller.renameEnvironment(mockUser, "ws_missing", "env_abc", {
        name: "QA",
      }),
    ).rejects.toThrow(NotFoundException);
    expect(mockWorkspaceService.renameEnvironment).not.toHaveBeenCalled();
  });
});
