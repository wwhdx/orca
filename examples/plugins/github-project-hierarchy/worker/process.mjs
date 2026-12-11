import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

export function runTool(
  command,
  args,
  { cwd, input, timeout, maxOutput = 8 * 1024 * 1024, credential }
) {
  if (process.platform === 'win32') {
    throw new Error('此插件需要在 Linux 或 macOS 上运行 Orca。')
  }

  const env = {
    ...process.env,
    PATH: [
      process.env.PATH,
      join(homedir(), '.local', 'bin'),
      '/usr/local/bin',
      '/opt/homebrew/bin'
    ]
      .filter(Boolean)
      .join(delimiter),
    GH_PROMPT_DISABLED: '1'
  }
  if (credential) {
    env.GH_TOKEN = credential
  }
  delete env.ELECTRON_RUN_AS_NODE

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe']
    })
    let remaining = maxOutput
    let problem
    const stdout = []
    const stderr = []

    function stop(error) {
      if (problem) {
        return
      }
      problem = error
      child.kill('SIGKILL')
    }

    function collect(chunks, data) {
      remaining -= data.length
      if (remaining < 0) {
        stop(new Error(`${command} 输出超出限制。`))
        return
      }
      chunks.push(data)
    }

    const timer = setTimeout(() => stop(new Error(`${command} 运行超时。`)), timeout)
    child.stdout.on('data', (data) => collect(stdout, data))
    child.stderr.on('data', (data) => collect(stderr, data))
    child.stdin.on('error', (error) => {
      if (error.code !== 'EPIPE') {
        stop(error)
      }
    })
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error.code === 'ENOENT' ? new Error(`找不到本机的 ${command} 命令。`) : error)
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      if (problem) {
        reject(problem)
      } else if (code !== 0) {
        const detail =
          command === 'gh' ? Buffer.concat(stderr).toString('utf8').trim().slice(0, 400) : ''
        reject(new Error(`${command} 退出码 ${code}。${detail || '请检查本机工具的登录状态。'}`))
      } else {
        resolve(Buffer.concat(stdout).toString('utf8'))
      }
    })
    child.stdin.end(input)
  })
}
