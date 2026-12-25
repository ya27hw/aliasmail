import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

// The K7 review captures: the same app and fakes as the end-to-end suite, with the review specs.
export default defineConfig({
  ...base,
  testDir: "./review",
});
