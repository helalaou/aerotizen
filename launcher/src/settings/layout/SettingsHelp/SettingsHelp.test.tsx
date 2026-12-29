import { screen } from "@testing-library/preact";
import { expect, test } from "vitest";

import { renderWithEnglish } from "../../../test/renderWithEnglish";

import { SettingsHelp } from "./SettingsHelp";

test("renders decorative arrows with the remote help text", () => {
  const { container } = renderWithEnglish(<SettingsHelp />);
  expect(container.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(4);
  expect(screen.queryByRole("img")).toBeNull();
});

test("shows a double Back arrow for closing Settings", () => {
  renderWithEnglish(<SettingsHelp />);
  expect(screen.getByText("Back").querySelectorAll("path")).toHaveLength(1);
  expect(screen.getByText("Close settings").querySelectorAll("path")).toHaveLength(2);
});
