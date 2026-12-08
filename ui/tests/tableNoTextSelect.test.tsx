import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { DataTable } from "../src/components/ui/DataTable";

afterEach(cleanup);

describe("tables", () => {
  it("do not let a click-and-drag highlight text, but fields inside stay selectable", () => {
    const { container } = render(
      <DataTable
        columns={[{ key: "name", header: "Name" }]}
        rows={[{ id: "a", name: "Alpha" }]}
        getRowId={(r: { id: string }) => r.id}
      />,
    );
    const cls = container.querySelector("table")!.className;
    expect(cls).toContain("select-none");
    expect(cls).toContain("[&_input]:select-text");
    expect(cls).toContain("[&_textarea]:select-text");
  });
});
