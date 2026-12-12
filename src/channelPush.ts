import type { Context } from "koishi"
import type Config from "./config"
import { getRemoteImage } from "./utils/request"

interface PushStore {
  ids: string[]
  last: number
}

const DEFAULT_CLI = "tencent-channel-cli"

/**
 * 频道定时推送：按配置间隔从图源取图，通过 tencent-channel-cli 以帖子形式发布到指定频道板块。
 * 只推送图片 + 标题（正文可模板化），支持去重、R18 过滤、手动触发与状态查看。
 */
export function setupChannelPush(ctx: Context, config: Config) {
  const push = config.channelPush
  if (!push?.enabled) return

  const logger = ctx.logger("pixluna-push")
  const fs = require("node:fs")
  const path = require("node:path")
  const os = require("node:os")
  const { execFile } = require("node:child_process")

  const baseDir = (ctx as any).baseDir || process.cwd()
  const storeFile = path.join(baseDir, "data", "pixluna-push.json")

  const loadStore = (): PushStore => {
    try {
      return JSON.parse(fs.readFileSync(storeFile, "utf8"))
    } catch {
      return { ids: [], last: 0 }
    }
  }

  const saveStore = (value: PushStore) => {
    try {
      fs.mkdirSync(path.dirname(storeFile), { recursive: true })
      fs.writeFileSync(storeFile, JSON.stringify(value))
    } catch {}
  }

  const cli = push.cliPath || DEFAULT_CLI
  const cliEnv = () => {
    const dir = path.dirname(cli)
    return {
      ...process.env,
      HOME: process.env.HOME || os.homedir(),
      PATH: (dir && dir !== "." ? dir + ":" : "") + (process.env.PATH || "")
    }
  }

  const runCli = (args: string[]) =>
    new Promise<string>((resolve, reject) => {
      execFile(
        cli,
        args,
        { stdio: ["ignore", "pipe", "pipe"], timeout: 120000, env: cliEnv() },
        (error: any, stdout: string, stderr: string) => {
          if (error) reject(new Error(String(stderr || stdout || error).slice(0, 300)))
          else resolve(stdout)
        }
      )
    })

  /** 用频道名/频道号 + 板块名解析出 guild_id / channel_id */
  const resolveTarget = async () => {
    let guildId = ""
    let channelId = ""

    if (push.guildName) {
      try {
        const raw = JSON.parse(await runCli(["manage", "get-my-join-guild-info", "--json"]))
        const data = raw.data || {}
        const all = [
          ...(data.created_guilds || []),
          ...(data.joined_guilds || []),
          ...(data.managed_guilds || [])
        ]
        const hit = all.find(
          (item: any) =>
            item.name === push.guildName ||
            item.guild_number === push.guildName ||
            String(item.guild_id) === push.guildName
        )
        if (hit) guildId = String(hit.guild_id)
        else logger.warn("未找到频道 " + push.guildName)
      } catch (error) {
        logger.warn("解析频道失败 " + String(error).slice(0, 200))
      }
    }

    if (guildId && push.channelName) {
      try {
        const raw = JSON.parse(
          await runCli(["manage", "get-guild-channel-list", "--guild-id", guildId, "--json"])
        )
        const list = (raw.data && raw.data.channels) || []
        const hit = list.find(
          (item: any) =>
            (item.channel_name || item.name) === push.channelName ||
            String(item.channel_id) === push.channelName
        )
        if (hit) channelId = String(hit.channel_id)
        else logger.warn("未找到板块 " + push.channelName)
      } catch (error) {
        logger.warn("解析板块失败 " + String(error).slice(0, 200))
      }
    }

    return { guildId, channelId }
  }

  const run = async (): Promise<number> => {
    const store = loadStore()
    const target = await resolveTarget()
    if (!target.guildId || !target.channelId) {
      logger.warn("目标频道/板块未解析出来")
      return 0
    }

    let pushed = 0
    const total = Math.max(1, push.maxImages)

    for (let index = 0; index < total; index++) {
      let image: any
      try {
        image = await getRemoteImage(ctx, push.tag || undefined, config, push.source || undefined)
      } catch (error) {
        logger.warn("获取图片失败 " + String(error))
        break
      }
      if (!image?.data) {
        logger.warn("图源未返回图片")
        break
      }
      if (!push.allowR18 && image.r18) {
        logger.info("跳过 R18 图片")
        continue
      }

      const imageId = String(image.id ?? "")
      if (push.dedupe && imageId && store.ids.includes(imageId)) {
        logger.info("跳过重复图片 " + imageId)
        continue
      }

      const file = path.join(os.tmpdir(), `pixluna-push-${Date.now()}-${index}.png`)
      try {
        fs.writeFileSync(file, image.data)
      } catch {
        continue
      }

      let content = String(push.content || "{{title}}")
        .replaceAll("{{title}}", image.title || "")
        .replaceAll("{{tags}}", Array.isArray(image.tags) ? image.tags.join(" ") : image.tags || "")
        .replaceAll("{{id}}", imageId)
      if (push.appendText && push.appendContent) {
        content += "\n" + push.appendContent
      }
      content = content.slice(0, 2000)

      try {
        await runCli([
          "feed",
          "publish-feed",
          "--guild-id",
          target.guildId,
          "--channel-id",
          target.channelId,
          "--content",
          content,
          "--image",
          file,
          "--json"
        ])
        logger.info("推送成功 " + (image.title || imageId))
        if (imageId) store.ids.push(imageId)
        pushed++
      } catch (error) {
        logger.warn("发帖失败 " + String(error).slice(0, 300))
      } finally {
        try {
          fs.unlinkSync(file)
        } catch {}
      }
    }

    store.ids = store.ids.slice(-500)
    store.last = Date.now()
    saveStore(store)
    return pushed
  }

  const minutes = Math.max(1, Number(push.intervalMinutes) || 60)
  if (minutes < 30) {
    logger.warn(`推送间隔 ${minutes} 分钟低于建议值 30，可能触发审核限流`)
  }

  ctx
    .command("pixluna.push.now", "立即推送一条频道帖子")
    .action(async () => `已推送 ${await run()} 条`)

  ctx
    .command("pixluna.push.status", "查看频道推送状态")
    .action(async () => {
      const store = loadStore()
      const target = await resolveTarget()
      const last = store.last ? new Date(store.last).toLocaleString() : "无"
      return [
        `开关: ${push.enabled ? "开" : "关"}`,
        `频道: ${push.guildName || target.guildId}`,
        `板块: ${push.channelName || target.channelId}`,
        `间隔: ${minutes} 分钟`,
        `已推: ${store.ids.length} 张`,
        `上次: ${last}`
      ].join("\n")
    })

  if (!push.guildName || !push.channelName) {
    logger.warn("频道推送缺少目标，请配置 guildName 与 channelName")
    return
  }

  const schedule = () => {
    const base = minutes * 60000 * (0.8 + Math.random() * 0.4)
    const timer = setTimeout(async () => {
      try {
        await run()
      } catch {}
      schedule()
    }, base)
    ctx.on("dispose", () => clearTimeout(timer))
  }

  schedule()
}
