import type { Locale } from '../home/copy'
import type { ShotName } from '../shots'

type ChangelogShot = ShotName extends infer Name ? Name extends `changelog/${infer Shot}` ? Shot : never : never

export interface Frame {
  shot: ChangelogShot
  /** Width on the 860px stage. */
  width: number
  /** For a shot whose own corners are rounder than the default frame. */
  radius?: string
  label: Record<Locale, string>
}

export interface Entry {
  id: string
  date: string
  version: string
  scene: { kind: 'frames'; frames: Frame[] } | { kind: 'phones'; shots: ChangelogShot[] } | { kind: 'pets' }
  doc?: string
  en: { title: string; body: string; also: string[] }
  zh: { title: string; body: string; also: string[] }
}

const one = (shot: ChangelogShot, width: number, radius?: string): Entry['scene'] => ({ kind: 'frames', frames: [{ shot, width, radius, label: { en: '', zh: '' } }] })

export const entries: Entry[] = [
  {
    id: 'page-previews', date: '2026-12-24', version: '0.24',
    scene: one('preview-card', 640),
    en: {
      title: 'See the page in the chat',
      body: 'When the agent starts a dev server, a picture of your page appears where it happened. Click it to open the page in the built-in browser.',
      also: ['Long and image-heavy chats use less memory', 'Chats idle for seven days are compressed and stay searchable', 'Frame rate and memory at a glance in Desktop']
    },
    zh: {
      title: '在对话里直接看到网页',
      body: 'Agent 启动开发服务器后，页面的画面会出现在当时那条消息下。点一下，就在内置浏览器里打开。',
      also: ['长对话和多图对话占用的内存更少', '闲置七天的对话会自动压缩，仍可搜索和继续', '在 Desktop 里随时查看帧率和内存']
    }
  },
  {
    id: 'memory-journal', date: '2026-12-22', version: '0.23', doc: '/guide/memory',
    scene: { kind: 'frames', frames: [
      { shot: 'journal-day', width: 640, label: { en: 'New today', zh: '今天的新记忆' } },
      { shot: 'journal-night', width: 640, label: { en: 'After tidying', zh: '整理之后' } }
    ] },
    en: {
      title: 'A journal of what it remembers',
      body: 'Browse memories by day, have them tidied when you like, and ask about or add to them in a new chat.',
      also: ['Skills stay loaded when a long chat is compacted', 'Plugin updates no longer fail on files in use']
    },
    zh: {
      title: '它记住了什么，翻日记就知道',
      body: '按天翻看记忆，随时让它整理，也可以在新对话里询问或补充。',
      also: ['长对话压缩后，技能依然可用', '更新插件不再因文件被占用而失败']
    }
  },
  {
    id: 'daily-gifts', date: '2026-12-22', version: '0.23',
    scene: { kind: 'frames', frames: [
      { shot: 'gift', width: 372, label: { en: 'Day 1', zh: '第 1 天' } },
      { shot: 'gift-open', width: 372, label: { en: 'Day 7', zh: '第 7 天' } }
    ] },
    en: { title: 'A daily gift for your pet', body: 'Check in each day for something new to wear. Day 3 brings at least an Epic item, and day 7 a Legendary one.', also: [] },
    zh: { title: '每天给宠物拆一份礼物', body: '每日签到就能拿到新装扮。第 3 天至少是史诗，第 7 天必出传说。', also: [] }
  },
  {
    id: 'spaces', date: '2026-12-20', version: '0.22',
    scene: { kind: 'frames', frames: [
      { shot: 'spaces', width: 720, label: { en: 'Your spaces', zh: '所有空间' } },
      { shot: 'conductor', width: 760, label: { en: 'Inside one', zh: '走进一个空间' } },
      { shot: 'space-usage', width: 720, label: { en: 'Its usage', zh: '它的用量' } }
    ] },
    en: {
      title: 'Spaces for each stream of work',
      body: 'Give a release, a launch or a cleanup its own Conductor, with its own projects, instructions, memory and models.',
      also: ['Track several pull requests from one chat', 'Type @ to mention an installed plugin', 'Theme and language settings on the phone']
    },
    zh: {
      title: '每摊事，一个独立空间',
      body: '发版、上线、清理，各配一个指挥家，项目、指令、记忆和模型都互不干扰。',
      also: ['一个对话可以跟踪多个拉取请求', '输入 @ 就能提及已安装的插件', '手机上可以设置主题和语言']
    }
  },
  {
    id: 'auto-fix', date: '2026-12-17', version: '0.20', doc: '/guide/pull-request-auto-fix',
    scene: { kind: 'frames', frames: [
      { shot: 'autofix-offer', width: 700, label: { en: 'Turn it on', zh: '开启' } },
      { shot: 'autofix-summary', width: 330, label: { en: 'Follow it', zh: '跟进' } }
    ] },
    en: {
      title: 'Pull requests that get fixed while you’re away',
      body: 'Auto-fix watches an open pull request and wakes the chat on failed checks, conflicts or review comments. Waiting costs no tokens.',
      also: ['Task lists appear step by step as they are written', 'Answer a question with one click or a number key']
    },
    zh: {
      title: '你不在，拉取请求也有人修',
      body: '自动修复盯着打开的拉取请求，检查失败、出现冲突或有新评审时唤醒对话。等待期间不消耗 token。',
      also: ['任务清单边写边显示', '点一下或按数字键就能回答问题']
    }
  },
  {
    id: 'live-dictation', date: '2026-12-13', version: '0.19',
    scene: { kind: 'frames', frames: [
      { shot: 'dictation', width: 720, label: { en: 'Live dictation', zh: '实时听写' } },
      { shot: 'floating-chat', width: 780, label: { en: 'Floating chat', zh: '悬浮对话' } },
      { shot: 'persistent', width: 720, label: { en: 'Persistent', zh: 'Persistent 模式' } }
    ] },
    en: {
      title: 'Speak, and watch it type',
      body: 'With a ChatGPT subscription, your words land in the composer as you say them. Chat also floats over a full-size page, so you can keep both in view.',
      also: ['GPT-6.3 Astra with Persistent reasoning for long tasks', 'Google Gemini models, connected natively', 'Chrome, Edge and the in-app browser in one plugin']
    },
    zh: {
      title: '边说，边出字',
      body: '使用 ChatGPT 订阅时，说出的话会实时写进输入框。页面全屏时，对话可以悬浮在上面，两边都看得到。',
      also: ['GPT-6.3 Astra 与适合长任务的 Persistent 推理', '原生接入 Google Gemini 模型', 'Chrome、Edge 和内置浏览器合为一个插件']
    }
  },
  {
    id: 'git-review', date: '2026-12-09', version: '0.18',
    scene: one('changes', 720),
    en: {
      title: 'Review every Git change in place',
      body: 'The Changes panel shows live diffs for the branch, uncommitted, unstaged and staged work, next to the last turn.',
      also: ['Usage by feature shows where tokens go', 'A self-hosted dashboard for team usage']
    },
    zh: {
      title: '就地审阅所有 Git 改动',
      body: '「更改」面板实时显示分支、未提交、未暂存和已暂存的 diff，和上一轮改动放在一起。',
      also: ['按功能查看 token 花在哪里', '可自托管的团队用量看板']
    }
  },
  {
    id: 'conductor', date: '2026-12-06', version: '0.17',
    scene: one('conductor-question', 780),
    en: {
      title: 'Meet the Conductor',
      body: 'One chat that starts work in any project, follows it, and brings you the questions. It is now built into Desktop.',
      also: ['Reopen saved side chats from Summary', 'Choose when each chat compacts its context']
    },
    zh: {
      title: '认识一下指挥家',
      body: '一个对话就能在任意项目开工、跟进进度，并把需要你回答的问题带回来。现已内置在 Desktop 中。',
      also: ['从摘要里重新打开保存过的侧边对话', '为每个对话设定压缩上下文的时机']
    }
  },
  {
    id: 'questions', date: '2026-11-30', version: '0.16',
    scene: one('async-question', 700),
    en: {
      title: 'Questions that don’t stop the work',
      body: 'The agent asks from a card above the composer and carries on with everything that doesn’t depend on your answer.',
      also: ['Install plugins published for Codex, Claude Code and Cursor', 'Set approvals for each MCP tool']
    },
    zh: {
      title: '边问你，边干活',
      body: 'Agent 在输入框上方的卡片里提问，同时继续做不依赖答案的部分。',
      also: ['可安装为 Codex、Claude Code 和 Cursor 发布的插件', '为每个 MCP 工具单独设置审批']
    }
  },
  {
    id: 'next-step', date: '2026-11-18', version: '0.13',
    scene: one('wrap-up', 720),
    en: {
      title: 'The next step is one click away',
      body: 'A turn that ends on a decision asks one question, with the likely answers as buttons.',
      also: ['Browse and edit files on remote machines', 'Desktop installs with one click on Windows']
    },
    zh: {
      title: '下一步，点一下就好',
      body: '一轮工作停在需要你决定的地方时，会给出一个问题，常见答案就是按钮。',
      also: ['浏览和编辑远程机器上的文件', 'Windows 上一键安装 Desktop']
    }
  },
  {
    id: 'themes', date: '2026-11-16', version: '0.12', doc: '/guide/themes',
    scene: one('themes', 680),
    en: { title: 'Make it yours', body: 'Pick a theme, start from your own image, or ask the agent to design one, for the whole app or a single chat.', also: ['Open DotCraft workspaces from the Codex app', 'Reach your devices through a self-hosted relay'] },
    zh: { title: '换成你喜欢的样子', body: '选一个主题、用自己的图片，或让 Agent 设计一个，可用于整个应用或某个对话。', also: ['在 Codex 应用里打开 DotCraft 工作区', '通过自托管中继连接你的设备'] }
  },
  {
    id: 'interactive-replies', date: '2026-10-12', version: '0.8', doc: '/guide/interactive-answers',
    scene: one('interactive-reply', 740),
    en: { title: 'Replies you can use', body: 'Answers can be calculators, quizzes and charts. Adjust them, and the agent works from what you set.', also: ['Standalone chats get their own folder', 'Open files in the apps you have installed'] },
    zh: { title: '能动手用的回复', body: '回复可以是计算器、测验或图表。你调整之后，Agent 会按你的设置继续。', also: ['独立对话拥有自己的文件夹', '用已安装的应用打开文件'] }
  },
  {
    id: 'phone', date: '2026-10-04', version: '0.8', doc: '/start/mobile',
    scene: { kind: 'phones', shots: ['phone-home', 'phone-running', 'phone-approval'] },
    en: { title: 'DotCraft on your phone', body: 'Pair an Android phone to follow chats, approve commands and start new work. Your computer does the rest.', also: ['Formulas are typeset in Desktop'] },
    zh: { title: '手机上的 DotCraft', body: '配对 Android 手机，就能跟进对话、批准命令、发起新任务，活仍由电脑来干。', also: ['Desktop 支持公式排版'] }
  },
  {
    id: 'desktop-pet', date: '2026-09-24', version: '0.7',
    scene: { kind: 'pets' },
    en: { title: 'A pet that dresses up', body: 'Your companion finds things to wear while you work. Dress it, or trade what you don’t need.', also: ['Bring in chats from Claude Code, ChatGPT and Cursor', 'Undo a turn’s file changes from the Changes panel'] },
    zh: { title: '会打扮的桌面宠物', body: '你工作时，它会找到各种穿戴。可以给它换装，也可以把多余的换掉。', also: ['导入 Claude Code、ChatGPT 和 Cursor 的对话', '在「更改」面板里撤销一轮的文件改动'] }
  },
  {
    id: 'satellite', date: '2026-09-11', version: '0.6', doc: '/guide/satellite',
    scene: one('satellite', 520, '5% / 10.9%'),
    en: { title: 'Work on another PC', body: 'Watch the remote screen from the chat. Its owner sees who is connected and approves each request.', also: ['Move files between both machines', 'Create automations by describing them'] },
    zh: { title: '在另一台电脑上干活', body: '在对话里就能看到远程屏幕。对方清楚谁连着，并逐条批准请求。', also: ['在两台机器之间传文件', '描述一下就能创建自动化'] }
  }
]

export function formatDate(date: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', { month: locale === 'zh' ? 'long' : 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(date))
}

export function monthName(date: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', { month: 'long', timeZone: 'UTC' }).format(new Date(date))
}
