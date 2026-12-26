// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { networkReach } from "@studio/networks/accounts/config";
import type { NetworkId } from "@studio/networks/media-limits";
import { afterEach, describe, expect, it } from "vitest";
import { AddressOverview } from "./address-overview";

afterEach(cleanup);

const show = (app: string, files: string, ids: NetworkId[] = ["linkedin", "instagram"]) =>
  render(
    <AddressOverview
      address={app}
      networks={ids.map((id) => ({ id, name: id, reach: networkReach(id, app, files) }))}
    />,
  );

describe("what works at this address", () => {
  it("names the address, and a reason for every no", () => {
    show("http://localhost:3010", "http://localhost:9010");
    const box = screen.getByTestId("address-overview");
    expect(box.textContent).toContain("http://localhost:3010");
    const instagram = screen.getByTestId("reach-instagram");
    expect(within(instagram).getByTestId("reach-files").textContent).toContain("No");
    expect(instagram.textContent).toContain("http://localhost:9010");
    const linkedin = screen.getByTestId("reach-linkedin");
    expect(linkedin.textContent).not.toContain("No");
  });

  it("drops the reason once the files have a public address", () => {
    show("https://studio-dev.example.com", "https://studio-dev-files.example.com");
    expect(screen.getByTestId("reach-instagram").textContent).not.toContain("fetches");
    expect(within(screen.getByTestId("reach-instagram")).getByTestId("reach-files").textContent).toContain(
      "Yes",
    );
  });

  it("lists only the networks it is given", () => {
    show("http://localhost:3010", "http://localhost:9010", ["x"]);
    expect(screen.queryByTestId("reach-linkedin")).toBeNull();
  });
});
