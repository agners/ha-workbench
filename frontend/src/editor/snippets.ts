/** YAML building blocks for automations, inserted at the cursor. */

export interface Snippet {
  label: string;
  text: string;
}

export const TRIGGERS: Snippet[] = [
  { label: "State", text: "- trigger: state\n  entity_id: \n  from: \n  to: \n  for: \"00:00:00\"" },
  {
    label: "Numeric state",
    text: "- trigger: numeric_state\n  entity_id: \n  above: \n  below: ",
  },
  { label: "Time", text: '- trigger: time\n  at: "07:00:00"' },
  { label: "Time pattern", text: '- trigger: time_pattern\n  minutes: "/5"' },
  { label: "Sun", text: '- trigger: sun\n  event: sunset\n  offset: "-00:30:00"' },
  { label: "Template", text: '- trigger: template\n  value_template: "{{ }}"' },
  { label: "Event", text: "- trigger: event\n  event_type: \n  event_data: {}" },
  { label: "Home Assistant", text: "- trigger: homeassistant\n  event: start" },
  { label: "MQTT", text: "- trigger: mqtt\n  topic: \n  payload: " },
  { label: "Zone", text: "- trigger: zone\n  entity_id: \n  zone: zone.home\n  event: enter" },
  { label: "Webhook", text: "- trigger: webhook\n  webhook_id: \n  allowed_methods:\n    - POST\n  local_only: true" },
  { label: "Calendar", text: '- trigger: calendar\n  entity_id: \n  event: start\n  offset: "-00:15:00"' },
  { label: "Tag", text: "- trigger: tag\n  tag_id: " },
];

export const CONDITIONS: Snippet[] = [
  { label: "State", text: "- condition: state\n  entity_id: \n  state: " },
  {
    label: "Numeric state",
    text: "- condition: numeric_state\n  entity_id: \n  above: \n  below: ",
  },
  { label: "Time", text: '- condition: time\n  after: "07:00:00"\n  before: "22:00:00"\n  weekday:\n    - mon\n    - tue\n    - wed\n    - thu\n    - fri' },
  { label: "Sun", text: "- condition: sun\n  after: sunset\n  before: sunrise" },
  { label: "Template", text: '- condition: template\n  value_template: "{{ }}"' },
  { label: "Zone", text: "- condition: zone\n  entity_id: \n  zone: zone.home" },
  { label: "Trigger", text: "- condition: trigger\n  id: " },
  { label: "And", text: "- condition: and\n  conditions:\n    - " },
  { label: "Or", text: "- condition: or\n  conditions:\n    - " },
  { label: "Not", text: "- condition: not\n  conditions:\n    - " },
];

export const ACTIONS: Snippet[] = [
  { label: "Perform action", text: "- action: \n  target:\n    entity_id: \n  data: {}" },
  { label: "Delay", text: '- delay: "00:00:05"' },
  { label: "Wait for template", text: '- wait_template: "{{ }}"\n  timeout: "00:01:00"\n  continue_on_timeout: true' },
  { label: "Wait for trigger", text: '- wait_for_trigger:\n    - trigger: state\n      entity_id: \n      to: \n  timeout: "00:01:00"' },
  { label: "If / then", text: "- if:\n    - condition: state\n      entity_id: \n      state: \n  then:\n    - \n  else:\n    - " },
  { label: "Choose", text: "- choose:\n    - conditions:\n        - condition: state\n          entity_id: \n          state: \n      sequence:\n        - \n  default:\n    - " },
  { label: "Repeat", text: "- repeat:\n    count: 3\n    sequence:\n      - " },
  { label: "Variables", text: "- variables:\n    name: value" },
  { label: "Fire event", text: "- event: \n  event_data: {}" },
  { label: "Stop", text: '- stop: "Reason"' },
];

export const BLOCKS: Snippet[] = [
  {
    label: "Automation",
    text: '- id: "{{uuid}}"\n  alias: \n  description: ""\n  triggers:\n    - trigger: state\n      entity_id: \n  conditions: []\n  actions:\n    - action: \n  mode: single',
  },
  {
    label: "Script",
    text: "script_name:\n  alias: \n  sequence:\n    - action: \n  mode: single",
  },
  {
    label: "Template sensor",
    text: 'template:\n  - sensor:\n      - name: \n        unit_of_measurement: \n        state: "{{ }}"',
  },
];
