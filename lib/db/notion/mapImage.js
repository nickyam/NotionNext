import BLOG from '@/blog.config'
import { convertFileCdnUrl } from '@/lib/db/notion/convertFileCdnUrl'
import UNSPLASH_MAP from '@/conf/unsplash-map'
import IMAGE_FALLBACK from '@/conf/broken-image-fallback'
import { siteConfig } from '../../config'

/**
 * 图片映射
 *
 * @param {*} img 图片地址，可能是相对路径，可能是外链
 * @param {*} block 数据块，可能是单个内容块，可能是Page
 * @param {*} type block 单个内容块 ； collection 集合列表
 * @param {*} from 来自
 * @returns
 */
/**
 * 自家图床域名清单（见 conf/image.config.js 的 SELF_IMAGE_HOSTS）
 * 这些域名下的图片是固定地址，不需要 t=${block.id} 防缓存参数
 */
const SELF_IMAGE_HOSTS = (BLOG.SELF_IMAGE_HOSTS || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean)

const isSelfImageHost = url =>
  !!url && SELF_IMAGE_HOSTS.some(host => url.indexOf(host) > -1)

const mapImgUrl = (img, block, type = 'block', needCompress = true) => {
  if (!img) {
    return null
  }

  let ret = null
  // 相对目录，则视为notion的自带图片
  if (img.startsWith('/')) {
    ret = BLOG.NOTION_HOST + img
  } else {
    ret = img
  }
  const sourceUrl = ret

  // 新CDN签名直链还原为 attachment: 标识，复用旧图床的转换逻辑（不受签名过期影响）
  const attachmentUrl = convertFileCdnUrl(ret)
  if (attachmentUrl) {
    ret = attachmentUrl
  }

  const hasConverted =
    ret.indexOf('https://www.notion.so/image') === 0 ||
    // 已转换的反代链接不再二次包装
    ret.indexOf(BLOG.NOTION_HOST + '/image/') === 0 ||
    ret.includes('notion.site/images/page-cover/')

  // 需要转化的URL ; 识别aws图床地址，或者bookmark类型的外链图片
  // Notion新图床资源 格式为 attachment:${id}:${name}
  // 外链 http(s) 图片也走 Notion /image/ 中转：直出时浏览器会带上本站
  // Referer，部分图床（如 smzdm）的 Referer 防盗链会直接拒绝（HTTP 567），
  // 而 Notion 原站经 img.notionusercontent.com 服务端转发不受影响。
  //
  // 【本地定制】上面这条规则要排除两类地址：
  // 1. 自家图床（SELF_IMAGE_HOSTS，如 yun.nickyam.com）不受 Referer 防盗链限制，
  //    经 Notion 中转只会多一跳，且回国链路要绕美国，反而更慢；
  // 2. 已停服的图床（conf/broken-image-fallback.js）必须留给下方兜底逻辑整段替换，
  //    一旦被 encodeURIComponent 编进代理地址，兜底匹配就会失效，破图以代理形式复活。
  const isExternalHttpImage =
    /^https?:\/\//i.test(ret) &&
    !isSelfImageHost(ret) &&
    // Unsplash 封面会在下方被 unsplash-map 迁移到自家图床、停服图床会被兜底整段替换；
    // 这两类一旦先被 notion 代理 encodeURIComponent（斜杠变 %2F），后面的替换正则
    // 就匹配不到原始 URL，封面会退回外链并被绕道美国。
    !(ret.indexOf('images.unsplash.com') > -1) &&
    !Object.keys(IMAGE_FALLBACK.BROKEN_IMAGE_HOSTS).some(
      host => ret.indexOf(host) > -1
    )
  const needConvert =
    !hasConverted &&
    (block.type === 'bookmark' ||
      isExternalHttpImage ||
      ret.includes('secure.notion-static.com') ||
      ret.includes('prod-files-secure') ||
      ret.indexOf('attachment') === 0)

  // 先应用源站压缩参数再交给 Notion 代理；放大时可再次调整源图尺寸。
  if (isExternalHttpImage && needCompress) {
    ret = compressImage(ret, block?.format?.block_width)
  }

  // Notion旧图床
  if (needConvert) {
    ret =
      BLOG.NOTION_HOST +
      '/image/' +
      encodeURIComponent(ret) +
      '?table=' +
      type +
      '&id=' +
      block.id
  }

  if (!isEmoji(ret) && ret.indexOf('notion.so/images/page-cover') < 0) {
    if (BLOG.RANDOM_IMAGE_URL) {
      // 只有配置了随机图片接口，才会替换图片
      const texts = BLOG.RANDOM_IMAGE_REPLACE_TEXT
      let isReplace = false
      if (texts) {
        const textArr = texts.split(',')
        // 原图地址尚未被代理编码，同时兼容既有的代理地址匹配规则。
        textArr.forEach(text => {
          if (sourceUrl.includes(text) || ret.includes(text)) {
            isReplace = true
          }
        })
      } else {
        isReplace = true
      }
      if (isReplace) {
        ret = BLOG.RANDOM_IMAGE_URL
      }
    }

    // 图片url优化，确保每一篇文章的图片url唯一
    // 自家图床跳过 t=：固定图片不需要防缓存参数，否则同一张图会因 block.id 不同
    // 变成多个 URL，被 CDN 当成多份缓存，白白拉低命中率。
    if (
      ret &&
      ret.length > 4 &&
      !ret.includes('https://www.notion.so/images/') &&
      !isSelfImageHost(ret)
    ) {
      // 图片接口拼接唯一识别参数，防止请求的图片被缓，而导致随机结果相同
      const separator = ret.includes('?') ? '&' : '?'
      ret = `${ret.trim()}${separator}t=${block.id}`
    }
  }

  // Unsplash 图片迁移到自家图床（映射表见 conf/unsplash-map.js）
  // 仅当图片 ID 命中映射表才替换，未命中保持原地址，不影响今后新增的图片。
  // 刻意放在 t=${block.id} 追加【之后】：那个参数是为了防止随机图接口被缓存，
  // 自家图床是固定图片，加上它只会让同一张图产生多个缓存副本。
  if (ret && ret.indexOf('images.unsplash.com') > -1) {
    const m = ret.match(/images\.unsplash\.com\/(photo-[A-Za-z0-9_-]+)/)
    if (m && UNSPLASH_MAP[m[1]]) {
      ret = UNSPLASH_MAP[m[1]]
    }
  }

  // 已停服的外部图片服务 → 本地兜底图（见 conf/broken-image-fallback.js）
  // 放在这里是有意的：此时 t=${block.id} 已经追加过，整段替换可以把这个参数一起去掉，
  // 否则本地静态文件会被打散成 204 个不同 URL，缓存全部落空。
  // 同时比对 sourceUrl（替换前的原始地址），防止图像被别处包装后匹配不到。
  const brokenHost = Object.keys(IMAGE_FALLBACK.BROKEN_IMAGE_HOSTS).find(
    host =>
      (ret && ret.indexOf(host) > -1) ||
      (sourceUrl && sourceUrl.indexOf(host) > -1)
  )
  if (brokenHost) {
    ret = IMAGE_FALLBACK.BROKEN_IMAGE_HOSTS[brokenHost]
  }

  // 统一压缩图片
  if (needCompress) {
    const width = block?.format?.block_width
    ret = compressImage(ret, width)
  }

  return ret
}

/**
 * 是否是emoji图标
 * @param {*} str
 * @returns
 */
function isEmoji(str) {
  const emojiRegex =
    /[\u{1F300}-\u{1F6FF}\u{1F1E0}-\u{1F1FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F900}-\u{1F9FF}\u{1F018}-\u{1F270}\u{238C}\u{2B06}\u{2B07}\u{2B05}\u{27A1}\u{2194}-\u{2199}\u{2194}\u{21A9}\u{21AA}\u{2934}\u{2935}\u{25AA}\u{25AB}\u{25FE}\u{25FD}\u{25FB}\u{25FC}\u{25B6}\u{25C0}\u{1F200}-\u{1F251}]/u
  return emojiRegex.test(str)
}

/**
 * 压缩图片
 * 1. Notion图床可以通过指定url-query参数来压缩裁剪图片 例如 ?xx=xx&width=400
 * 2. UnPlash 图片可以通过api q=50 控制压缩质量 width=400 控制图片尺寸
 * @param {*} image
 */
const compressImage = (image, width, quality = 50, fmt = 'webp') => {
  if (!image || image.indexOf('http') !== 0) {
    return image
  }

  if (image.includes('.svg')) return image

  if (!width || width === 0) {
    width = siteConfig('IMAGE_COMPRESS_WIDTH')
  }

  let urlObj
  let params
  try {
    urlObj = new URL(image)
    params = new URLSearchParams(urlObj.search)
  } catch (err) {
    // 如果解析失败，尝试 decodeURIComponent 再解析
    try {
      const decoded = decodeURIComponent(image)
      urlObj = new URL(decoded)
      params = new URLSearchParams(urlObj.search)
    } catch (e) {
      console.error('compressImage: Invalid URL:', image, err)
      return image
    }
  }

  // 放大图片时更新代理路径内的源图参数，保留外层 table、id 等代理信息。
  const proxyPrefix = [
    `${BLOG.NOTION_HOST}/image/`,
    'https://www.notion.so/image/'
  ].find(prefix => image.startsWith(prefix))
  if (proxyPrefix) {
    const proxyPath = new URL(proxyPrefix).pathname
    let sourceUrl
    try {
      sourceUrl = decodeURIComponent(urlObj.pathname.slice(proxyPath.length))
    } catch {
      return image
    }
    if (sourceUrl.startsWith('https://images.unsplash.com/')) {
      urlObj.pathname =
        proxyPath +
        encodeURIComponent(compressImage(sourceUrl, width, quality, fmt))
      return urlObj.toString()
    }
  }

  // Notion图床
  if (
    image.indexOf(BLOG.NOTION_HOST) === 0 &&
    image.indexOf('amazonaws.com') > 0
  ) {
    params.set('width', width)
    params.set('cache', 'v2')
    // 生成新的URL
    urlObj.search = params.toString()
    return urlObj.toString()
  } else if (image.indexOf('https://images.unsplash.com/') === 0) {
    // 压缩unsplash图片
    // 将q参数的值替换
    params.set('q', quality)
    // 尺寸
    params.set('width', width)
    // 格式
    params.set('fmt', fmt)
    params.set('fm', fmt)
    // 生成新的URL
    urlObj.search = params.toString()
    return urlObj.toString()
  } else if (image.indexOf('https://your_picture_bed') === 0) {
    // 此处还可以添加您的自定义图传的封面图压缩参数。
    // .e.g
    return 'do_somethin_here'
  }

  return image
}

export { compressImage, mapImgUrl }
