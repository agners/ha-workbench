import { describe, expect, it } from "vitest";

import { parseCheckOutput, resolveReportedFile } from "./config-check";

describe("parseCheckOutput", () => {
  it("returns nothing for an empty result", () => {
    expect(parseCheckOutput(null, "error")).toEqual([]);
    expect(parseCheckOutput("", "error")).toEqual([]);
  });

  it("reads file and line of schema errors", () => {
    const text = [
      "Invalid config for 'iot_domain' at configuration.yaml, line 6: required key 'platform' not provided",
      "Invalid config for 'iot_domain' from integration 'non_adr_0007' at packages/a b.yaml, line 12: 'no_such_option' is an invalid option for 'non_adr_0007.iot_domain', check: no_such_option",
    ].join("\n");
    expect(parseCheckOutput(text, "error")).toEqual([
      {
        severity: "error",
        message: "Invalid config for 'iot_domain': required key 'platform' not provided",
        file: "configuration.yaml",
        line: 6,
      },
      {
        severity: "error",
        message:
          "Invalid config for 'iot_domain' from integration 'non_adr_0007': 'no_such_option' is an invalid option for 'non_adr_0007.iot_domain', check: no_such_option",
        file: "packages/a b.yaml",
        line: 12,
      },
    ]);
  });

  it("keeps a multi-line YAML error together and uses its last mark", () => {
    const text = [
      "Error loading /config/configuration.yaml: while parsing a block mapping",
      '  in "/config/configuration.yaml", line 1, column 1',
      "expected <block end>, but found '<block mapping start>'",
      '  in "/config/packages/x.yaml", line 43, column 3',
      "Invalid config for 'sensor' at configuration.yaml, line 2: Broken",
    ].join("\n");
    const problems = parseCheckOutput(text, "error");
    expect(problems).toHaveLength(2);
    expect(problems[0]).toEqual({
      severity: "error",
      message:
        "Error loading /config/configuration.yaml: while parsing a block mapping expected <block end>, but found '<block mapping start>'",
      file: "/config/packages/x.yaml",
      line: 43,
      column: 3,
    });
    expect(problems[1].line).toBe(2);
  });

  it("keeps messages without a location", () => {
    expect(parseCheckOutput("Integration error: foo - No module named 'bar'", "warning")).toEqual([
      { severity: "warning", message: "Integration error: foo - No module named 'bar'" },
    ]);
    expect(parseCheckOutput("File not found: /config/configuration.yaml", "error")[0].file).toBeUndefined();
  });

  it("starts a new problem for an unknown message", () => {
    const text = "Invalid config for 'a' at a.yaml, line 1: x\nSomething new happened";
    expect(parseCheckOutput(text, "error").map((item) => item.message)).toEqual([
      "Invalid config for 'a': x",
      "Something new happened",
    ]);
  });
});

describe("resolveReportedFile", () => {
  it("places relative files below the base folder", () => {
    expect(resolveReportedFile("packages/a.yaml", "/config/")).toBe("/config/packages/a.yaml");
  });

  it("translates the configuration folder of Home Assistant", () => {
    expect(resolveReportedFile("/config/a.yaml", "/home/ha/.homeassistant", "/config")).toBe(
      "/home/ha/.homeassistant/a.yaml",
    );
    expect(resolveReportedFile("/config/a.yaml", "/config", "/config")).toBe("/config/a.yaml");
    expect(resolveReportedFile("/etc/other.yaml", "/data", "/config")).toBe("/etc/other.yaml");
  });
});
