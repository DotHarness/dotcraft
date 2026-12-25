export type Locale = 'en' | 'zh'

export interface Product {
  id: ProductId
  label: string
  hint: string
  get: string
  href: string
}

const productHrefs: Record<ProductId, string> = {
  desktop: '/start/desktop',
  mobile: '/start/mobile',
  cli: '/start/entry-points'
}

export type ProductId = 'desktop' | 'mobile' | 'cli'

function products(rows: [ProductId, string, string, string][]): Product[] {
  return rows.map(([id, label, hint, get]) => ({ id, label, hint, get, href: productHrefs[id] }))
}

export const homeCopy = {
  en: {
    hero: {
      eyebrow: 'Windows · macOS · Linux · Android',
      lines: ['The open-source agent', 'built on .NET'],
      stop: '.'
    },
    start: 'Get started',
    download: {
      fallback: 'Download release',
      forPlatform: 'Download for',
      choose: 'Choose platform',
      all: 'All releases',
      detected: 'Detected'
    },
    install: { tablist: 'CLI installation platform', copy: 'Copy', copied: 'Copied', copyLabel: 'Copy install command' },
    demo: {
      try: 'Try the live demo',
      frame: 'DotCraft Desktop live demo'
    },
    story: {
      title: 'From one message to a release.',
      steps: [
        { name: 'Ask once', line: 'Tell the Conductor what you need. It starts the chats and comes to you only when it has to.', href: '/start/desktop', more: 'Desktop', alt: 'One request to the Conductor starts two chats for the 2.4 release' },
        { name: 'Let it fix the rest', line: 'A failed check or a review comment wakes the chat, and it pushes the fix.', href: '/guide/pull-request-auto-fix', more: 'Auto-fix', alt: 'Two failed checks wake the chat, which fixes them and pushes a commit' },
        { name: 'Never explain it twice', line: 'What it learned goes into memory, ready for the next release.', href: '/guide/memory', more: 'Memory', alt: 'The memory journal lists what the release taught it' }
      ],
      team: { name: 'Agents', line: 'Describe one in a sentence, and it gets its own tools and face.', href: '/guide/agent-profiles' },
      plugins: { name: 'Plugins', line: 'Install one, or write your own in C# or TypeScript.', href: '/guide/plugins-tools', names: ['GitHub', 'Playwright', 'Blender', 'Unity', 'Claude Code', 'Telegram', 'Feishu', 'WeCom'] }
    },
    products: {
      title: 'Explore DotCraft',
      rows: products([
        ['desktop', 'Desktop', 'Plans, builds and checks the work in your projects.', 'Download'],
        ['mobile', 'Mobile', 'Follow and answer your chats from your phone.', 'Download'],
        ['cli', 'CLI', 'One command, and the answer is in your terminal.', 'Install script']
      ])
    },
    harness: {
      kicker: 'Agent Harness for .NET',
      title: 'Bring a complete agent runtime into any .NET application.',
      points: [
        { icon: 'cpu', title: 'Runs in your process', text: 'No separate agent service to deploy or operate.' },
        { icon: 'dotnet', title: 'Built the .NET way', text: 'Plugs into the Generic Host and dependency injection.' },
        { icon: 'layers', title: 'More than an agent loop', text: 'Sessions, tools, skills, approvals and providers come wired.' }
      ],
      overview: { text: 'Harness overview', href: '/extend/harness/' },
      nuget: { text: 'NuGet package', href: '/extend/harness/nuget-package' },
      viewer: 'Harness example'
    },
    news: { title: 'What’s new', all: 'All updates' },
    close: { title: 'All set — over to you.' },
    footer: { copyright: 'Copyright © DotHarness', license: 'Apache License 2.0', label: 'Project' }
  },
  zh: {
    hero: {
      eyebrow: 'Windows · macOS · Linux · Android',
      lines: ['基于 .NET 的', '开源 Agent'],
      stop: '。'
    },
    start: '开始使用',
    download: {
      fallback: '下载 Release',
      forPlatform: '下载',
      choose: '选择平台',
      all: '全部版本',
      detected: '当前系统'
    },
    install: { tablist: 'CLI 安装平台', copy: '复制', copied: '已复制', copyLabel: '复制安装命令' },
    demo: {
      try: '试一试 Live Demo',
      frame: 'DotCraft Desktop 交互演示'
    },
    story: {
      title: '从一句话到发布。',
      steps: [
        { name: '交代一次', line: '告诉指挥家要做什么，它来分派对话，需要你时才来找你。', href: '/start/desktop', more: 'Desktop', alt: '对指挥家说一句话，2.4 发布的两个对话同时开工' },
        { name: '剩下的它来修', line: '检查失败或有人评审，对话就会醒来，把修复推上去。', href: '/guide/pull-request-auto-fix', more: '自动修复', alt: '两个检查失败后对话醒来，修好并推送了提交' },
        { name: '下次不用再说', line: '学到的东西会写进记忆，下次发布直接用上。', href: '/guide/memory', more: '记忆', alt: '记忆日记列出这次发布学到的内容' }
      ],
      team: { name: 'Agent', line: '一句话描述一个，它就有自己的工具和形象。', href: '/guide/agent-profiles' },
      plugins: { name: '插件', line: '直接安装，也可以用 C# 或 TypeScript 自己写。', href: '/guide/plugins-tools', names: ['GitHub', 'Playwright', 'Blender', 'Unity', 'Claude Code', 'Telegram', '飞书', '企业微信'] }
    },
    products: {
      title: '探索 DotCraft',
      rows: products([
        ['desktop', 'Desktop', '在你的项目里规划、动手、自己验收。', '下载'],
        ['mobile', '手机 App', '在手机上跟进和处理你的对话。', '下载'],
        ['cli', 'CLI', '一条命令，答案直接回到终端。', '安装脚本']
      ])
    },
    harness: {
      kicker: '面向 .NET 的 Agent Harness',
      title: '将完整的 Agent Runtime 嵌入任何 .NET 应用。',
      points: [
        { icon: 'cpu', title: '运行在你的进程里', text: '无需额外部署和维护 Agent 服务。' },
        { icon: 'dotnet', title: '遵循 .NET 的开发方式', text: '沿用 Generic Host 与依赖注入。' },
        { icon: 'layers', title: '不止一个 Agentic Loop', text: '会话、工具、Skills、审批与模型 Provider 已组合就绪。' }
      ],
      overview: { text: 'Harness 总览', href: '/extend/harness/' },
      nuget: { text: 'NuGet 包', href: '/extend/harness/nuget-package' },
      viewer: 'Harness 示例'
    },
    news: { title: '最近更新', all: '全部更新' },
    close: { title: '一切就绪，就等你了。' },
    footer: { copyright: 'Copyright © DotHarness', license: 'Apache License 2.0', label: '项目' }
  }
} satisfies Record<Locale, unknown>

export type HomeCopy = (typeof homeCopy)['en']

export const installCommands = {
  windows: 'irm https://www.dotcraft.net/install.ps1 | iex',
  unix: 'curl -fsSL https://www.dotcraft.net/install.sh | bash'
}

export const projectLinks = [
  { text: 'GitHub', href: 'https://github.com/DotHarness/dotcraft', icon: 'github' },
  { text: 'Releases', href: 'https://github.com/DotHarness/dotcraft/releases' },
  { text: 'Discussions', href: 'https://github.com/DotHarness/dotcraft/discussions' },
  { text: 'NuGet', href: 'https://www.nuget.org/profiles/DotHarness', icon: 'nuget' },
  { text: 'npm', href: 'https://www.npmjs.com/org/dotcraft', icon: 'npm' }
]
