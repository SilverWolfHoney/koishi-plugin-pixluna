# 修改记录（相对上游 koishi-plugin-pixluna 2.4.0）

- 上游仓库：<https://github.com/PixLunaLab/pixluna>
- 基线版本：`2.4.0`
- 基线 commit：`454e8d1`（refactor: 重构代码，移除过渡防御性编程）
- 许可证：MPL-2.0（与上游一致，保留上游 `LICENSE`）

本修改版只做两件事：R18 兜底守卫、输出限边 / 大图强制处理。其余行为与上游一致。

## 1. R18 兜底守卫

**问题**：原版只依赖图源返回的 `r18` 字段（pixiv 即 `xRestrict`）。只打了 `R-18` 标签但未设置分级的作品
会被判为 `r18: false` 而漏出（实测 75 张样本中 12 张，约 16%）。

**修改**：

- 新增 `src/utils/r18Guard.ts`：`shouldRejectR18(raw, config)`
  - `r18 === true` 直接拒绝；
  - 标签归一化（小写、去空格/下划线）后，以 `r18` / `r-18` 开头即拒绝（覆盖 `R-18`、`R-18G` 等变体）；
  - 命中 `nsfw|explicit|hentai|erotic|ero|porn|adult|18禁|成人向|成人内容|色情|无码|里番` 拒绝；
  - `isR18: true` 时整体不生效（尊重用户显式开启 R18）。
- `src/utils/request.ts` → `getRemoteImage()`：命中守卫时最多重试 **5 次**（间隔 300ms），
  仍不合格则报错「已拦截疑似 R18 图片」。
- `src/providers/pixiv.ts`
  - `PixivGetByIDProvider.getImageWithBuffer()`：按 PID 取图时直接拦截；
  - `getAllImagesWithAtMessage()`：多图路径同样拦截。

## 2. 输出限边 + 大图强制处理

**背景**：2.4.0 在 `compress: true` 时输出 WebP（`Q = 100 - compressionLevel×8`），体积已大幅降低；
但长边没有上限，4500px 级原图输出仍偏大；且 `compress: false` 时大图会跳过处理直发。

**修改**：

- `src/config.ts`：`imageProcessing` 新增 `maxSize`（默认 **2560**，`0` = 不限制，范围 0–8192）；
- `src/utils/imageProcessing.ts`：输出前按 `maxSize` 等比缩小长边（wasm-vips `resize(scale)`）；
- `src/utils/request.ts` → `downloadImage()`：`needsProcessing` 增加「**原图 ≥6MB 强制处理**」

**未改动**：WebP/PNG 输出选择、`compressionLevel` 语义、32MiB 处理上限、混淆/翻转逻辑。

## 关于 compressionLevel

2.4.0 下它是 WebP 质量：`Q = 100 - level×8`。

| level | 输出质量 | 说明 |
|---|---|---|
| 0 | Q100 | 最高画质 |
| 5 | Q60 | 推荐 |
| 6 | Q52 | 默认 |
| 9 | Q28 | 体积最小、画质明显偏低 |

## 构建与发布

```bash
npm install
npm run build      # tsdown -> lib/
npm publish        # 需要先 npm login；包名使用 @silverwolfhoney/koishi-plugin-pixluna
```

## 许可

本修改版以 **MPL-2.0** 发布（与上游相同）。原版版权归 PixLunaLab 所有；分发时请保留上游 `LICENSE`
与本文件。修改涉及的文件见上文，均以 MPL-2.0 提供。
