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
  app: {
    welcome: '欢迎',
    tabs: {
      overview: '概览',
      services: '服务',
      devices: '设备',
      preferences: '偏好',
    },
    signedOutHint:
      '你无需登录即可使用 meshly-client —— 在 {services} 标签页粘贴一个 NodeID 即可直连。右上角的 {signin} 按钮会在你的默认浏览器里打开 {web},回到应用时会自动恢复会话。',
    identityCardTitle: '本地身份',
    nodeIdLabel: 'NodeID',
    identityPathLabel: '身份文件',
    overviewFooter: '通过左侧标签管理服务、查看可消费项,以及启动 sidecar。',
  },
  signIn: {
    topbar: {
      signIn: '登录',
      openingBrowser: '正在打开浏览器…',
      titleAttr: '在你的浏览器中打开 meshly.link',
    },
    nudge: {
      title: '只需登录一次',
      copy: '解锁云端面板、设备同步与 Stripe 账单。隧道和直连 NodeID 不需要登录也能用。',
      cta: '登录',
      learnMore: '了解更多',
      dismissLabel: '关闭登录提示',
    },
  },
  userMenu: {
    cloudDashboard: '云端面板',
    accountSettings: '账户设置',
    signOut: '退出登录',
  },
  errors: {
    openBrowserFailed: '无法打开浏览器。请重试,或直接在 {web} 页面登录。',
  },
}