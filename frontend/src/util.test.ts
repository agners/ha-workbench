import { describe, expect, it } from "vitest";

import { basename, dirname, extension, fuzzyScore, isImage, isInside, join, relativeTo } from "./util";

describe("paths", () => {
  it("splits names and directories", () => {
    expect(basename("/config/packages/climate.yaml")).toBe("climate.yaml");
    expect(basename("/config/packages/")).toBe("packages");
    expect(dirname("/config/packages/climate.yaml")).toBe("/config/packages");
    expect(dirname("/config")).toBe("/");
    expect(join("/config/", "a.yaml")).toBe("/config/a.yaml");
  });

  it("reads extensions without treating dotfiles as one", () => {
    expect(extension("/config/A.YAML")).toBe("yaml");
    expect(extension("/config/.gitignore")).toBe("");
    expect(extension("/config/README")).toBe("");
    expect(isImage("/config/www/logo.SVG")).toBe(true);
    expect(isImage("/config/logo.svg.txt")).toBe(false);
  });

  it("only treats real descendants as inside", () => {
    expect(isInside("/config", "/config/a.yaml")).toBe(true);
    expect(isInside("/config", "/config")).toBe(true);
    expect(isInside("/config", "/config2/a.yaml")).toBe(false);
    expect(relativeTo("/config", "/config/packages/a.yaml")).toBe("packages/a.yaml");
    expect(relativeTo("/config", "/config2/a.yaml")).toBe("/config2/a.yaml");
    expect(relativeTo("/config", "/config")).toBe("");
  });
});

describe("fuzzyScore", () => {
  it("rejects text that lacks the characters in order", () => {
    expect(fuzzyScore("xyz", "configuration.yaml")).toBeNull();
    expect(fuzzyScore("lmay", "automations.yaml")).toBeNull();
  });

  it("matches scattered characters case-insensitively", () => {
    expect(fuzzyScore("CFG", "configuration.yaml")).not.toBeNull();
    expect(fuzzyScore("", "anything")).toBe(0);
  });

  it("ranks substring matches in the file name first", () => {
    const inName = fuzzyScore("climate", "packages/climate.yaml")!;
    const inDirectory = fuzzyScore("climate", "climate/packages.yaml")!;
    const scattered = fuzzyScore("clmt", "packages/climate.yaml")!;
    expect(inName).toBeGreaterThan(inDirectory);
    expect(inDirectory).toBeGreaterThan(scattered);
  });
});
