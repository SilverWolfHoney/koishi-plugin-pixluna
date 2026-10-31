import type Config from "../config"

/**
 * R18 兜底守卫。
 *
 * 原版只依赖图源返回的 `r18` 字段（如 pixiv 的 xRestrict），但只打 `R-18` 标签、
 * 未设置分级的作品会被判为 `r18: false` 而漏出。本修改版额外检查标签：
 * - 以 `r18` / `r-18` 开头的标签（覆盖 `R-18`、`R-18G` 等变体）
 * - 常见成人 / NSFW 标签
 *
 * `isR18: true` 时整体不生效（尊重用户显式开启 R18 的配置）。
 */
export function shouldRejectR18(
  raw:
    | { r18?: boolean; tags?: readonly (string | null | undefined)[] | null }
    | null
    | undefined,
  config: Pick<Config, "isR18">
): boolean {
  if (!raw) return false
  if (config.isR18 === true) return false
  if (raw.r18 === true) return true

  const tags = Array.isArray(raw.tags) ? raw.tags : []
  for (const tag of tags) {
    const normalized = String(tag ?? "")
      .trim()
      .toLowerCase()
      .replace(/[\s_]+/g, "")
    if (!normalized) continue
    if (normalized.startsWith("r18") || normalized.startsWith("r-18")) return true
    if (
      /^(nsfw|explicit|hentai|erotic|ero|porn|adult|18禁|成人向|成人内容|色情|无码|里番)$/.test(
        normalized
      )
    ) {
      return true
    }
  }
  return false
}
