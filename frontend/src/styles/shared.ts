import { css } from "lit";

/** Styles shared by all components: buttons, inputs, lists. */
export const sharedStyles = css`
  :host {
    font-family: var(--ha-font-family-body);
  }
  *,
  *::before,
  *::after {
    box-sizing: border-box;
  }
  [hidden] {
    display: none !important;
  }

  button {
    font: inherit;
    color: inherit;
  }

  .icon-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 40px;
    flex: none;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: none;
    color: var(--icon-button-color, var(--secondary-text-color));
    cursor: pointer;
    transition: background-color 120ms;
  }
  .icon-button.small {
    width: 28px;
    height: 28px;
    --icon-size: 18px;
  }
  .icon-button:hover {
    background: rgba(var(--rgb-primary-text-color), 0.08);
  }
  .icon-button:focus-visible,
  .button:focus-visible {
    outline: 2px solid var(--primary-color);
    outline-offset: 1px;
  }
  .icon-button:disabled,
  .button:disabled {
    color: var(--disabled-text-color);
    cursor: default;
    pointer-events: none;
  }

  .button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    height: 40px;
    padding: 0 16px;
    border: none;
    border-radius: var(--ha-border-radius-pill);
    background: none;
    color: var(--primary-color);
    font-size: 14px;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition: background-color 120ms;
    --icon-size: 20px;
  }
  .button.small {
    height: 32px;
    padding: 0 12px;
    font-size: 13px;
  }
  .button:hover {
    background: rgba(var(--rgb-primary-color), 0.1);
  }
  .button.filled {
    background: var(--primary-color);
    color: var(--text-primary-color);
  }
  .button.filled:hover {
    background: color-mix(in srgb, var(--primary-color) 88%, black);
  }
  .button.filled:disabled {
    background: rgba(var(--rgb-primary-text-color), 0.12);
    color: var(--disabled-text-color);
  }
  .button.tonal {
    background: rgba(var(--rgb-primary-color), 0.12);
  }
  .button.tonal:hover {
    background: rgba(var(--rgb-primary-color), 0.2);
  }
  .button.danger {
    color: var(--error-color);
  }
  .button.danger:hover {
    background: rgba(var(--rgb-error-color), 0.1);
  }
  .button.danger.filled {
    background: var(--error-color);
    color: #fff;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .field > span {
    font-size: 12px;
    color: var(--secondary-text-color);
  }
  input[type="text"],
  input[type="password"],
  input[type="number"],
  input[type="search"],
  select,
  textarea {
    width: 100%;
    min-height: 40px;
    padding: 8px 12px;
    border: none;
    border-bottom: 1px solid var(--input-idle-line-color);
    border-radius: var(--ha-border-radius-sm) var(--ha-border-radius-sm) 0 0;
    background: var(--input-fill-color);
    color: var(--primary-text-color);
    font: inherit;
    outline: none;
  }
  select {
    padding-right: 28px;
  }
  textarea {
    resize: vertical;
    font-family: var(--ha-font-family-code);
    font-size: 13px;
  }
  input:focus,
  select:focus,
  textarea:focus {
    border-bottom: 2px solid var(--primary-color);
    padding-bottom: 7px;
  }
  input::placeholder,
  textarea::placeholder {
    color: var(--secondary-text-color);
  }
  input[type="search"]::-webkit-search-cancel-button {
    display: none;
  }

  /* Home Assistant style switch */
  input[type="checkbox"].switch {
    appearance: none;
    position: relative;
    flex: none;
    width: 36px;
    height: 14px;
    margin: 8px 2px;
    border-radius: 7px;
    background: rgba(var(--rgb-primary-text-color), 0.38);
    cursor: pointer;
    transition: background-color 120ms;
  }
  input[type="checkbox"].switch::after {
    content: "";
    position: absolute;
    top: -3px;
    left: -2px;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: #fafafa;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4);
    transition: transform 120ms, background-color 120ms;
  }
  input[type="checkbox"].switch:checked {
    background: rgba(var(--rgb-primary-color), 0.5);
  }
  input[type="checkbox"].switch:checked::after {
    transform: translateX(20px);
    background: var(--primary-color);
  }
  input[type="checkbox"].switch:focus-visible {
    outline: 2px solid var(--primary-color);
    outline-offset: 4px;
  }

  .secondary {
    color: var(--secondary-text-color);
  }
  .ellipsis {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .empty {
    padding: 24px 16px;
    color: var(--secondary-text-color);
    text-align: center;
  }
  code,
  pre,
  .mono {
    font-family: var(--ha-font-family-code);
    font-size: 13px;
  }
  a {
    color: var(--primary-color);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    height: 24px;
    padding: 0 8px;
    border-radius: var(--ha-border-radius-pill);
    background: rgba(var(--rgb-primary-text-color), 0.1);
    font-size: 12px;
  }
`;
