import { describe, expect, it } from "vitest";

import { checkYaml } from "./lint";

describe("checkYaml", () => {
  it("accepts the Home Assistant tags", () => {
    const source = [
      "automation: !include automations.yaml",
      "script: !include_dir_merge_named scripts/",
      "sensor: !include_dir_merge_list sensors",
      "api_key: !secret api_key",
      "name: !env_var HOME",
      "entity: !input target_entity",
      "",
    ].join("\n");
    expect(checkYaml(source)).toEqual([]);
  });

  it("does not complain about tags of other tools", () => {
    expect(checkYaml('lambda: !lambda "return 1;"\n')).toEqual([]);
  });

  it("accepts YAML 1.1 merge keys", () => {
    const source = "base: &base\n  a: 1\nother:\n  <<: *base\n  b: 2\n";
    expect(checkYaml(source)).toEqual([]);
  });

  it("accepts a merge key that includes another file", () => {
    expect(checkYaml("<<: !include ../secrets.yaml\n")).toEqual([]);
  });

  it("reports syntax errors with a position", () => {
    const source = "a:\n  b: 1\n c: 2\n";
    const problems = checkYaml(source);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems[0].severity).toBe("error");
    expect(problems[0].from).toBeGreaterThan(0);
    expect(problems[0].to).toBeLessThanOrEqual(source.length);
    expect(problems[0].message).not.toContain(" at line ");
  });

  it("warns about duplicate keys", () => {
    const problems = checkYaml("light: 1\nlight: 2\n");
    expect(problems).toHaveLength(1);
    expect(problems[0].severity).toBe("warning");
  });

  it("checks every document of a stream", () => {
    expect(checkYaml("a: 1\n---\nb: [1, 2\n").length).toBeGreaterThan(0);
  });
});
