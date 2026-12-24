import { expect, it } from "vitest";
import { getInitialOptions } from "./options-store.ts";

it("starts with one recommended look, with no adjustments needed after importing photos", () => {
  expect(getInitialOptions()).toEqual({
    aspect: "portrait", swap: "jump", character: "standard",
    color_filter: "auto", light: "on", filter: "blur-strong",
  });
});
