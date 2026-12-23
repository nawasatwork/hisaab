import { describe, expect, it } from "vitest";
import { whatsappReminderUrl } from "./whatsapp";

describe("whatsappReminderUrl", () => {
  it("builds a wa.me link with the whole message encoded", () => {
    const url = whatsappReminderUrl({
      debtorName: "Bilal",
      amount: "Rs 1,200",
      groupName: "Flat 4B & friends",
      groupUrl: "https://hisaab.example/groups/123",
    });
    expect(url.startsWith("https://wa.me/?text=")).toBe(true);
    // Nothing that could break out of the query string.
    expect(url.slice("https://wa.me/?text=".length)).not.toMatch(/[ &#?]/);
    const text = decodeURIComponent(url.split("text=")[1]!);
    expect(text).toBe(
      'Hi Bilal! A quick reminder from Hisaab: you owe me Rs 1,200 in "Flat 4B & friends". ' +
        "The details are here: https://hisaab.example/groups/123",
    );
  });
});
