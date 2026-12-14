/** Actions on the connected Home Assistant instance. */

import { html } from "lit";
import { api } from "./api";
import { confirmDialog, toast, toastError } from "./ui";
import { workspace } from "./workspace";

async function unsavedGuard(): Promise<boolean> {
  if (!workspace.hasDirty) return true;
  const answer = await confirmDialog({
    title: "Unsaved changes",
    text: "Home Assistant only sees saved files. Save all files first?",
    confirmText: "Save all",
    alternative: "Continue without saving",
  });
  if (answer === false) return false;
  if (answer === true) await workspace.saveAll();
  return true;
}

export async function checkConfig(): Promise<void> {
  if (!(await unsavedGuard())) return;
  toast("Checking configuration…", { duration: 60000 });
  const check = await workspace.checkConfig();
  if (check.failure) {
    toast(`Configuration check failed: ${check.failure}`, { error: true });
  } else if (!check.problems.length) {
    toast("Configuration is valid");
  } else {
    toast(check.valid ? "Configuration is valid, with warnings" : "Configuration is invalid", {
      error: !check.valid,
    });
    workspace.setBottom("problems");
  }
}

export async function restart(): Promise<void> {
  if (!(await unsavedGuard())) return;
  const confirmed = await confirmDialog({
    title: "Restart Home Assistant?",
    text: "The configuration is checked first. Automations and scripts are interrupted while Home Assistant restarts.",
    confirmText: "Restart",
    destructive: true,
  });
  if (confirmed !== true) return;
  try {
    toast("Checking configuration…", { duration: 60000 });
    const check = await workspace.checkConfig();
    if (check.failure) throw new Error(check.failure);
    if (!check.valid) {
      toast("Configuration is invalid", { error: true });
      workspace.setBottom("problems");
      const anyway = await confirmDialog({
        title: "Configuration invalid",
        text: html`<ul style="margin: 0 0 12px; padding-left: 20px">
            ${check.problems
              .filter((problem) => problem.severity === "error")
              .map((problem) => html`<li>${problem.message}</li>`)}
          </ul>
          <p>Home Assistant may not start with this configuration.</p>`,
        confirmText: "Restart anyway",
        destructive: true,
      });
      if (anyway !== true) return;
    }
    // The connection drops while restarting, so a failure here is expected
    api.callService("homeassistant", "restart").catch(() => undefined);
    toast("Home Assistant is restarting…", { duration: 8000 });
  } catch (error) {
    toastError(error, "Restart failed");
  }
}

export async function reload(domain: string, service: string, label: string): Promise<void> {
  if (!(await unsavedGuard())) return;
  try {
    await api.callService(domain, service);
    toast(`${label} reloaded`);
  } catch (error) {
    toastError(error, `Reloading ${label.toLowerCase()} failed`);
  }
}

export interface Reloadable {
  domain: string;
  service: string;
  label: string;
}

const LABELS: Record<string, string> = {
  automation: "Automations",
  script: "Scripts",
  scene: "Scenes",
  group: "Groups",
  template: "Template entities",
  input_boolean: "Input booleans",
  input_number: "Input numbers",
  input_select: "Input selects",
  input_text: "Input texts",
  input_datetime: "Input date times",
  input_button: "Input buttons",
  timer: "Timers",
  counter: "Counters",
  zone: "Zones",
  person: "People",
  schedule: "Schedules",
  frontend: "Themes",
  conversation: "Conversation",
  mqtt: "MQTT entities",
  rest: "REST entities",
  command_line: "Command line entities",
};

/** Everything Home Assistant can reload without a restart, from its actions. */
export function reloadables(): Reloadable[] {
  const items: Reloadable[] = [];
  for (const { service } of workspace.hass?.services ?? []) {
    const [domain, name] = service.split(".");
    if (domain === "homeassistant") continue;
    if (name === "reload" || (domain === "frontend" && name === "reload_themes")) {
      const pretty = domain.replace(/_/g, " ");
      items.push({
        domain,
        service: name,
        label: LABELS[domain] ?? pretty.charAt(0).toUpperCase() + pretty.slice(1),
      });
    }
  }
  return items.sort((a, b) => a.label.localeCompare(b.label));
}
