/**
 * Test harness: mounts the plugin into a minimal fake Cordis context so each
 * registered tool can be executed and rendered exactly as the registry does.
 */
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../lib/index.js'

export async function createHarness(config = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-ppt-test-'))
  const registered = new Map()
  const services = new Map()
  const fakeCtx = {
    tools: { register(tool) { registered.set(tool.name, tool); return () => registered.delete(tool.name) } },
    get(name) { return services.get(name) },
    logger: { warn() {} },
  }
  services.set('workingDirectory', { async ensure() { return dir } })
  apply(fakeCtx, { workspaceDir: dir, ...config })
  const controller = new AbortController()
  const exec = { signal: controller.signal, agent: { id: 'test-agent' } }
  const call = async (name, args, opts = {}) => {
    const tool = registered.get(name)
    if (!tool) throw new Error(`tool ${name} is not registered`)
    const value = await tool.execute(args, { ...exec, signal: opts.signal ?? exec.signal })
    const blocks = tool.output.render(args, value)
    const text = blocks.map((b) => (b.type === 'text' ? b.text : '')).join('\n')
    return { value, text }
  }
  return { dir, registered, call, controller, services }
}

export const tinySpec = {
  meta: { title: '测试演示', author: '测试组', theme: 'business-blue', aspect: '16:9' },
  slides: [
    { layout: 'cover', title: '测试演示', subtitle: '自动化验证', author: '测试组', date: '2026 年 12 月' },
    { layout: 'bullets', title: '核心要点', bullets: [{ text: '第一点', detail: '补充说明' }, { text: '第二点' }], notes: '这是备注' },
    { layout: 'closing', title: '谢谢观看', subtitle: '欢迎指正' },
  ],
}
