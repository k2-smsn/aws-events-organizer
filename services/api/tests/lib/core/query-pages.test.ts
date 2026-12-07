import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => vi.fn());
vi.mock("../../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/core/db")>()),
  ddb: { send },
}));

import { queryAll, queryPages } from "../../../src/lib/core/query-pages";

const INPUT = { TableName: "t", KeyConditionExpression: "PK = :pk", ExpressionAttributeValues: { ":pk": "ORG#o1" } };

beforeEach(() => send.mockReset());

describe("queryPages", () => {
  it("reads page after page, each from the key the last one ended at", async () => {
    send
      .mockResolvedValueOnce({ Items: [{ a: 1 }], LastEvaluatedKey: { k: 1 } })
      .mockResolvedValueOnce({ Items: [{ a: 2 }], LastEvaluatedKey: { k: 2 } })
      .mockResolvedValueOnce({});
    const pages = [];
    for await (const page of queryPages(INPUT)) pages.push(page);
    expect(pages).toEqual([[{ a: 1 }], [{ a: 2 }], []]);
    expect(send.mock.calls[0]![0].input).toEqual(INPUT);
    expect(send.mock.calls[0]![0].input).not.toHaveProperty("ExclusiveStartKey");
    expect(send.mock.calls[1]![0].input).toEqual({ ...INPUT, ExclusiveStartKey: { k: 1 } });
    expect(send.mock.calls[2]![0].input).toEqual({ ...INPUT, ExclusiveStartKey: { k: 2 } });
  });

  it("reads no further page once the loop stops", async () => {
    send.mockResolvedValueOnce({ Items: [{ a: 1 }], LastEvaluatedKey: { k: 1 } });
    for await (const page of queryPages(INPUT)) if (page.length) break;
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("queryAll", () => {
  it("joins the items of every page", async () => {
    send.mockResolvedValueOnce({ Items: [{ a: 1 }], LastEvaluatedKey: { k: 1 } }).mockResolvedValueOnce({ Items: [{ a: 2 }, { a: 3 }] });
    expect(await queryAll(INPUT)).toEqual([{ a: 1 }, { a: 2 }, { a: 3 }]);
  });
});
