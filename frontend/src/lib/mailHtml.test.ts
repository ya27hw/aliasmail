import { describe, expect, it } from "vitest";
import { prepareMailHtml } from "./mailHtml";

const off = { allowRemoteImages: false };

describe("prepareMailHtml", () => {
  it("removes scripts and event handlers", () => {
    const { srcDoc } = prepareMailHtml('<p onclick="steal()">Hello</p><script>alert(1)</script><img src="cid:logo" onerror="alert(2)">', off);
    expect(srcDoc).toContain("<p>Hello</p>");
    expect(srcDoc).not.toContain("<script");
    expect(srcDoc).not.toContain("onclick");
    expect(srcDoc).not.toContain("onerror");
  });

  it("blocks remote pictures unless they are allowed, and counts the ones it blocks", () => {
    const html = '<p>Hi</p><img src="https://tracker.example.net/open.gif" alt="logo"><img src="data:image/png;base64,AAAA" alt="dot">';
    const blocked = prepareMailHtml(html, off);
    expect(blocked.blockedImages).toBe(1);
    expect(blocked.srcDoc).not.toContain("tracker.example.net");
    expect(blocked.srcDoc).toContain("data:image/png;base64,AAAA");
    expect(blocked.srcDoc).toContain("img-src data:;");

    const allowed = prepareMailHtml(html, { allowRemoteImages: true });
    expect(allowed.blockedImages).toBe(0);
    expect(allowed.srcDoc).toContain("https://tracker.example.net/open.gif");
    expect(allowed.srcDoc).toContain("img-src data: https: http:");
  });

  it("stores only validated destinations outside the frame, with no native navigation", () => {
    const html = '<a data-mail-link="2" href="https://bank.example.org/login">Sign in</a><a href="javascript:alert(1)">here</a>';
    const { srcDoc, links } = prepareMailHtml(html, off);
    expect(links).toEqual(["https://bank.example.org/login"]);
    expect(srcDoc).toContain('data-mail-link="0"');
    expect(srcDoc).not.toMatch(/ href=|javascript:|data-mail-link="2"/);
    expect(srcDoc).toContain("here");
  });

  it("retains button styling and turns mail links into recipient-only actions", () => {
    const { srcDoc, links } = prepareMailHtml('<a class="btn" style="color: red" href="mailto:sam@example.org?bcc=other@example.org">Write</a>', off);
    expect(srcDoc).toContain('class="btn" style="color: red"');
    expect(links).toEqual(["mailto:sam@example.org"]);
    expect(srcDoc).not.toContain("bcc");
  });

  it("refuses local protocols, credentials, relative links and control characters", () => {
    const urls = ["file:///tmp/page", "tauri://localhost", "data:text/html,x", "/foo", "https://user@example.org/", "mailto:a@example.org%0D%0ABcc:b@example.org"];
    expect(prepareMailHtml(urls.map(url => `<a href="${url}">Link</a>`).join(""), off).links).toEqual([]);
  });

  it("offers picture controls for backgrounds and tracks missing embedded images separately", () => {
    const html = '<div style="background-image:url(https://images.example.org/a)"></div><table background="//images.example.org/b"></table><img src="cid:logo">';
    expect(prepareMailHtml(html, off)).toMatchObject({ blockedImages: 2, missingImages: 1 });
    expect(prepareMailHtml(html, { allowRemoteImages: true }).srcDoc).toContain('background="https://images.example.org/b"');
  });

  it("removes forms, frames, redirects and base addresses", () => {
    const html =
      '<meta http-equiv="refresh" content="0;url=https://x.example/"><base href="https://x.example/">' +
      '<form action="https://x.example/steal"><input name="pw"><button>Send</button></form>' +
      '<iframe src="https://x.example/frame"></iframe><p>Kept</p>';
    const { srcDoc } = prepareMailHtml(html, off);
    expect(srcDoc).toContain("<p>Kept</p>");
    expect(srcDoc).not.toMatch(/<form|<input|<button|<iframe|<base |http-equiv="refresh"|x\.example\/steal/);
  });

  it("removes SVG, which can carry scripts", () => {
    const { srcDoc } = prepareMailHtml('<svg onload="run()"><script>run()</script></svg><p>Plain</p>', off);
    expect(srcDoc).not.toContain("<svg");
    expect(srcDoc).toContain("<p>Plain</p>");
  });

  it("keeps the message's own styles", () => {
    const { srcDoc } = prepareMailHtml('<style>p { color: red; }</style><p style="font-weight: bold">Styled</p>', off);
    expect(srcDoc).toContain("<style>p { color: red; }</style>");
    expect(srcDoc).toContain('style="font-weight: bold"');
  });

  it("starts the frame with a policy that allows no scripts, forms or frames", () => {
    const { srcDoc } = prepareMailHtml("<p>x</p>", off);
    expect(srcDoc).toContain("default-src 'none'");
    expect(srcDoc).toContain("script-src 'none'");
    expect(srcDoc).toContain("form-action 'none'");
  });
});
