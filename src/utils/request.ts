import type { Context } from "koishi"
import type { GeneralImageData, ImageMetaData, SourceProvider } from "./type"
import { processImage, detectImageFormat } from "./imageProcessing"
import { shouldRejectR18 } from "./r18Guard"
import { getProvider } from "../providers"
import type {} from "@koishijs/plugin-proxy-agent"
import type Config from "../config"

export const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"

/** 疑似 R18 内容的重试次数（isR18=true 时只取一次） */
const R18_GUARD_TRIES = 5
/** 命中守卫后重试的间隔（毫秒） */
const R18_GUARD_RETRY_DELAY = 300
/** 原图超过此体积时强制走图片处理，避免大图直发超时 */
const FORCE_PROCESS_BYTES = 6 * 1024 * 1024

export async function fetchImageBuffer(
  ctx: Context,
  config: Config,
  url: string,
  provider?: SourceProvider
): Promise<[Buffer, string]> {
  const meta = provider?.getMeta()
  const headers: Record<string, string> = { "User-Agent": meta?.userAgent || USER_AGENT }
  const referer = meta?.referer
  if (referer) headers.Referer = referer
  let response: ArrayBuffer
  try {
    response = await ctx.http.get<ArrayBuffer>(url, {
      responseType: "arraybuffer",
      proxyAgent: config.isProxy ? config.proxyHost : "",
      headers
    })
  } catch {
    throw new Error("图片下载失败，请检查图源、代理和图片反代设置")
  }
  const buffer = Buffer.isBuffer(response) ? response : Buffer.from(response)
  const mimeType = detectImageFormat(buffer)
  if (!mimeType) throw new Error("图源返回的不是支持的图片格式")
  return [buffer, mimeType]
}

export async function getRemoteImage(
  ctx: Context,
  tag: string | undefined,
  config: Config,
  specificProvider?: string
): Promise<
  GeneralImageData & {
    data: Buffer
    mimeType: string
    raw: GeneralImageData
  }
> {
  const provider = getProvider(ctx, config, specificProvider)
  const tries = config.isR18 === true ? 1 : R18_GUARD_TRIES
  let chosen: ImageMetaData | undefined

  for (let attempt = 0; attempt < tries; attempt++) {
    const r18 = config.isR18 && Math.random() < config.r18P
    const metadata = await provider.getMetaData(
      { context: ctx },
      {
        r18,
        excludeAI: config.excludeAI,
        tag: tag?.trim() || undefined,
        proxy: config.baseUrl || undefined
      }
    )
    if (metadata.status === "error") {
      throw metadata.data instanceof Error ? metadata.data : new Error("图源未返回符合条件的图片")
    }

    const raw = metadata.data.raw
    const rejected = shouldRejectR18(raw, config) || (!r18 && raw.r18)
    if (!rejected) {
      chosen = metadata.data
      break
    }
    if (attempt + 1 < tries) {
      await new Promise((resolve) => setTimeout(resolve, R18_GUARD_RETRY_DELAY))
    }
  }

  if (!chosen) {
    ctx
      .logger("pixluna")
      .warn("[pixluna-guard] 重试后仍未拿到合规图片，已拦截疑似 R18 内容")
    throw new Error("已拦截疑似 R18 图片，请稍后重试")
  }
  if (config.excludeAI && chosen.raw.aiType === 2) {
    throw new Error("图源返回的图片不符合内容过滤设置")
  }
  return downloadImage(ctx, config, chosen, provider)
}

export async function downloadImage(
  ctx: Context,
  config: Config,
  metadata: ImageMetaData,
  provider: SourceProvider
): Promise<GeneralImageData & { data: Buffer; mimeType: string; raw: GeneralImageData }> {
  const [original, mimeType] = await fetchImageBuffer(ctx, config, metadata.url, provider)
  const hasRegular =
    metadata.url === metadata.urls.regular && metadata.urls.regular !== metadata.urls.original
  const needsProcessing =
    config.imageProcessing.isFlip ||
    config.imageProcessing.confusion ||
    (config.imageProcessing.compress && !hasRegular) ||
    original.byteLength >= FORCE_PROCESS_BYTES
  let data: Buffer = original
  let resultMimeType = mimeType
  if (needsProcessing) {
    if (original.byteLength >= 32 * 1024 * 1024) {
      throw new Error("图片超过 32 MiB，无法安全进行图片处理")
    }
    data = await processImage(ctx, original, config)
    const processedMimeType = detectImageFormat(data)
    if (!processedMimeType) throw new Error("图片处理结果格式无效")
    resultMimeType = processedMimeType
  }
  return { ...metadata.raw, data, mimeType: resultMimeType, raw: metadata.raw }
}
