/**
 * v1/email-access part C: the pure decisions behind the landing (sample company first, with a note pointing to the
 * live organisation) and the header's organisation switcher (hidden with one organisation). Fictional names only.
 */
import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { landingOrg, liveOrgOf, sampleNote, switchOptions, type MyOrg } from "../../src/lib/clearline/sample/orgs";
import { sampleLandingNote } from "../../src/lib/clearline/sample/labels";
import { dataLabel, isDataMode, usesUploadPipeline } from "../../src/lib/clearline/data-mode";
import { OrgSwitchMenu } from "../../src/components/control/OrgSwitchMenu";
import { SampleNote } from "../../src/components/merchant/SampleNote";

const live: MyOrg = { slug: "clearline", name: "Clearline", kind: "merchant", dataMode: "live" };
const wool: MyOrg = { slug: "wool-world", name: "Wool World Pty Ltd", kind: "merchant", dataMode: "live" };
const sample: MyOrg = { slug: "sample-co", name: "Sample company (fictional)", kind: "merchant", dataMode: "sample_company" };
const dragon: MyOrg = { slug: "dragon-bank", name: "Dragon Bank", kind: "provider", dataMode: "live" };
const rc5: MyOrg = { slug: "northwind", name: "Northwind sample", kind: "merchant", dataMode: "sample" };

describe("where a person lands with no organisation selected", () => {
  it("the sample company, only when they also belong to a live organisation", () => {
    expect(landingOrg([live, sample])).toBe("sample-co");
    expect(landingOrg([sample, live, dragon])).toBe("sample-co");
    expect(landingOrg([sample])).toBe(null);
    expect(landingOrg([live])).toBe(null);
    expect(landingOrg([live, wool])).toBe(null);
    expect(landingOrg([rc5, live])).toBe(null); // an rc5 sample workspace is not a sample company
    expect(landingOrg([])).toBe(null);
  });
  it("with several, the first sample company and the first live organisation by name", () => {
    const sample2: MyOrg = { ...sample, slug: "a-sample", name: "A sample company (fictional)" };
    expect(landingOrg([sample, sample2, wool, live])).toBe("a-sample");
    expect(liveOrgOf([wool, live, sample])?.slug).toBe("clearline");
  });
});

describe("the sample company's note", () => {
  it("names the live organisation, in the sample company only", () => {
    expect(sampleNote([live, sample], "sample-co")).toEqual({ text: "You're viewing sample data. Switch to Clearline for the live workspace.", liveName: "Clearline", liveSlug: "clearline" });
    expect(sampleNote([live, sample], "sample-co")!.text).toBe(sampleLandingNote("Clearline"));
    expect(sampleNote([live, sample], "clearline")).toBe(null);
    expect(sampleNote([sample], "sample-co")).toBe(null);
    expect(sampleNote([live, sample], "unknown")).toBe(null);
  });
  it("renders as a note with a switch button", () => {
    const html = renderToStaticMarkup(h(SampleNote, { text: sampleLandingNote("Clearline"), liveName: "Clearline", liveSlug: "clearline" }));
    expect(html).toContain('role="note"');
    expect(html).toContain("You&#x27;re viewing sample data. Switch to Clearline for the live workspace.");
    expect(html).toMatch(/<button type="button"[^>]*data-testid="sample-note-switch"[^>]*>Switch to Clearline<\/button>/);
  });
});

describe("the header's organisation switcher", () => {
  it("hidden with one organisation (or none)", () => {
    expect(switchOptions([live], "clearline")).toEqual([]);
    expect(switchOptions([], "")).toEqual([]);
    expect(switchOptions([live, live], "clearline")).toEqual([]);
    expect(renderToStaticMarkup(h(OrgSwitchMenu, { options: [] }))).toBe("");
  });
  it("lists organisations by name, sample companies suffixed, the current one marked", () => {
    expect(switchOptions([sample, live, dragon], "sample-co")).toEqual([
      { slug: "clearline", label: "Clearline", current: false },
      { slug: "dragon-bank", label: "Dragon Bank", current: false },
      { slug: "sample-co", label: "Sample company (fictional) · Sample", current: true },
    ]);
  });
  it("renders a labelled native select (current preselected and marked) and a submit button", () => {
    const html = renderToStaticMarkup(h(OrgSwitchMenu, { options: switchOptions([sample, live], "clearline") }));
    expect(html).toContain('aria-label="Switch organisation"');
    expect(html).toMatch(/<label[^>]*for="([^"]+)"[^>]*>Organisation<\/label><select[^>]*id="\1"/);
    expect(html).toContain('<option value="clearline" selected="">Clearline (current)</option>');
    expect(html).toContain('<option value="sample-co">Sample company (fictional) · Sample</option>');
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Switch<\/button>/);
  });
});

describe("the sample company's data mode", () => {
  it("is a data mode with its own label, through the normal services", () => {
    expect(isDataMode("sample_company")).toBe(true);
    expect(dataLabel("sample_company")).toBe("Sample · fictional data");
    expect(usesUploadPipeline("sample_company")).toBe(true);
  });
});
