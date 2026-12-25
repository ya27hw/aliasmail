import { describe, expect, it } from "vitest";
import { paginate } from "./paging";

const twentyFive = Array.from({ length: 25 }, (_, index) => index + 1);

describe("paginate", () => {
  it("shows the first page and the range it covers", () => {
    const view = paginate(twentyFive, 1, 12);
    expect(view.items).toHaveLength(12);
    expect(view.items[0]).toBe(1);
    expect(view).toMatchObject({ page: 1, pages: 3, from: 1, to: 12, total: 25 });
  });

  it("shows a partial last page", () => {
    const view = paginate(twentyFive, 3, 12);
    expect(view.items).toEqual([25]);
    expect(view).toMatchObject({ page: 3, pages: 3, from: 25, to: 25 });
  });

  it("clamps a page past the end or before the start", () => {
    expect(paginate(twentyFive, 9, 12).page).toBe(3);
    expect(paginate(twentyFive, 0, 12).page).toBe(1);
  });

  it("has one empty page for an empty list", () => {
    expect(paginate([], 1, 12)).toMatchObject({ items: [], page: 1, pages: 1, from: 0, to: 0, total: 0 });
  });
});
