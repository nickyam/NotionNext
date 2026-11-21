/**
 * 失效图片兜底表
 *
 * 背景：Notion 的「随机图封面」接口 source.unsplash.com/random/... 已停服，
 * 现在一律返回 HTTP 503。站内仍有两篇文章拿它当封面：
 *   - article/chatgpt_apk
 *   - article/shadowshare-for-shadowrocket
 * 表现是首页卡片、归档页、分类页出现破图。
 *
 * 处理方式：构建期把命中 host 的图片地址替换成 public/ 下的本地文件，
 * 走同域 + Cloudflare 边缘缓存，不再产生任何外部请求。
 *
 * 维护：今后发现别的外部图片服务停服，往 BROKEN_IMAGE_HOSTS 加一条即可。
 * 键是域名关键字（用 indexOf 匹配，写域名主体就行），值是 public/ 下的绝对路径。
 */
module.exports = {
  BROKEN_IMAGE_HOSTS: {
    'source.unsplash.com': '/bg_image.jpg'
  },

  /**
   * 站点图标本地化
   *
   * Notion 图床里的站点 icon 会被包成 www.notion.so/image/... 代理地址，
   * 请求后 302 跳转到 img.notionusercontent.com，多一跳且在大陆实测
   * TTFB 1~17s 不等，首屏每次都要等这个图标。改用本地文件。
   * 置空字符串可关闭此行为，回退到 Notion 里的原始图标。
   */
  LOCAL_SITE_ICON: '/logo.svg'
}
