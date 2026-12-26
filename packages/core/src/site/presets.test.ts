import { expect, it } from "vitest";
import { SITE_PRESETS } from "./presets";
import { readProfile } from "./validate";

it.each(SITE_PRESETS)("$label is a setup that can be saved with an address and a branch", ({ profile }) => {
  const whole = { ...profile, siteUrl: "https://blog.example.com", siteBranch: "main" };
  expect(readProfile(whole)).toEqual({ ok: true, profile: whole });
});
