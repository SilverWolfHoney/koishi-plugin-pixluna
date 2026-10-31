import { describe, expect, it } from "vitest"
import type Config from "../src/config"
import { shouldRejectR18 } from "../src/utils/r18Guard"

const safeConfig = { isR18: false } as Pick<Config, "isR18">
const r18Config = { isR18: true } as Pick<Config, "isR18">

describe("shouldRejectR18", () => {
  it("rejects when r18 flag is true", () => {
    expect(shouldRejectR18({ r18: true }, safeConfig)).toBe(true)
  })

  it("rejects tags starting with r-18 / r18", () => {
    expect(shouldRejectR18({ tags: ["R-18"] }, safeConfig)).toBe(true)
    expect(shouldRejectR18({ tags: ["R-18G"] }, safeConfig)).toBe(true)
    expect(shouldRejectR18({ tags: ["R18"] }, safeConfig)).toBe(true)
    expect(shouldRejectR18({ tags: ["r-18g-violence"] }, safeConfig)).toBe(true)
  })

  it("rejects normalized variants (spaces / underscores / case)", () => {
    expect(shouldRejectR18({ tags: ["R 18"] }, safeConfig)).toBe(true)
    expect(shouldRejectR18({ tags: ["r_18"] }, safeConfig)).toBe(true)
  })

  it("rejects common nsfw tags", () => {
    for (const tag of ["NSFW", "explicit", "hentai", "porn", "色情", "成人向"]) {
      expect(shouldRejectR18({ tags: [tag] }, safeConfig)).toBe(true)
    }
  })

  it("allows safe tags", () => {
    expect(shouldRejectR18({ tags: ["女の子", "巨乳", "オリジナル"] }, safeConfig)).toBe(false)
    expect(shouldRejectR18({ tags: [] }, safeConfig)).toBe(false)
    expect(shouldRejectR18(null, safeConfig)).toBe(false)
  })

  it("is disabled when isR18 is true", () => {
    expect(shouldRejectR18({ r18: true }, r18Config)).toBe(false)
    expect(shouldRejectR18({ tags: ["R-18"] }, r18Config)).toBe(false)
  })
})
