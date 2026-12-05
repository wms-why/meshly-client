import type { Dict } from './en'

/**
 * Simplified Chinese dictionary. Per AGENTS.md: "v1 ships en only.
 * zh is a stub — copy meshly-web's `src/features/i18n/dictionaries/{en,zh}.ts`
 * when you actually want it."
 *
 * Wire v1 ships en + zh so the i18n infrastructure is in place; zh is
 * filled in as a translation pass — copy keys verbatim from en.ts and
 * translate, do not invent new sections.
 */
export const zh: Dict = {
  common: { appName: 'meshly' },
  theme: {
    cardTitle: '外观',
    option: {
      light: '浅色',
      dark: '深色',
      system: '跟随系统',
    },
    hint: '选择 meshly-client 的外观。「跟随系统」会匹配 macOS 的外观设置。',
  },
  app: {
    welcome: '欢迎',
    tabs: {
      overview: '概览',
      services: '服务',
      devices: '设备',
      preferences: '偏好',
    },
    signedOutHint:
      '你无需登录即可使用 meshly-client —— 在 {services} 标签页粘贴一个 NodeID 即可直连。右上角的 {signin} 按钮会在你的默认浏览器里打开 {web}，回到应用时会自动恢复会话。',
    identityCardTitle: '本地身份',
    nodeIdLabel: 'NodeID',
    identityPathLabel: '身份文件',
    overviewFooter: '通过左侧标签管理服务、查看可消费项，以及启动 sidecar。',
  },
  signIn: {
    topbar: {
      signIn: '登录',
      openingBrowser: '正在打开浏览器…',
      awaiting: '等待登录…',
      retry: '重试登录',
      titleAttr: '在你的浏览器中打开 meshly.link',
    },
    banner: {
      awaiting: '请在浏览器里完成登录。本窗口会在你回来时自动接上。',
      cancel: '取消',
      cancelTitle: '放弃正在进行的登录',
    },
    nudge: {
      title: '只需登录一次',
      copy: '解锁云端面板、设备同步与 Stripe 账单。隧道和直连 NodeID 不需要登录也能用。',
      cta: '登录',
      learnMore: '了解更多',
      dismissLabel: '关闭登录提示',
    },
  },
  signInError: {
    timeout: '登录超时。请重试。',
    exchange: '无法完成登录。请重试。',
    browser: '无法打开浏览器。请重试，或直接在 meshly.link 页面登录。',
  },
  userMenu: {
    cloudDashboard: '云端面板',
    accountSettings: '账户设置',
    signOut: '退出登录',
  },
  errors: {
    openBrowserFailed: '无法打开浏览器。请重试，或直接在 {web} 页面登录。',
  },
  pairing: {
    title: '通过配对码添加',
    hint: '用摄像头对准提供方显示的二维码，或选择图片、粘贴配对码。无需登录账号。',
    pastePlaceholder: '粘贴配对码（meshly1…）',
    add: '添加',
    decoding: '正在读取配对码…',
    scanning: '正在扫描——请把二维码保持在画面中。',
    failed: '无法读取该配对码：{reason}',
    imported: '已添加 {service}。在下方启用它即可建立隧道。',
    refreshed: '已重新配对 {service}。共享密钥已更新，原有地址保持不变。',
  },
  dsh: {
    open: '打开 DSH',
    opening: '正在打开…',
    openFailed: '无法打开 DSH：{reason}',
  },
  coreUpdate: {
    cardTitle: 'meshly-core',
    bundledLabel: '内置内核',
    unknown: '未知',
    checking: '正在检查…',
    checkAgain: '重新检查',
    upToDate: '已是最新版本。',
    available: 'meshly-core {tag} 已发布 —— 本应用内置的是 {current}。',
    commandLabel: '如需更新另外单独安装的命令行版本，请运行：',
    readOnly:
      '本应用只报告内核更新。该二进制位于已签名的应用包内，更新会随应用发布一起提供 —— 这里不会下载或替换任何文件。',
    failed: '无法检查更新：{reason}',
  },
}
