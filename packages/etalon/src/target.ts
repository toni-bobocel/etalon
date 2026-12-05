import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Target } from './suite.js'

export interface Completion {
  output: string
  ms: number
  tokens?: { input: number; output: number }
}

export interface Call {
  target: Target
  system?: string
  prompt: string
  /** which repeat this is; part of the cache key so repeats are not collapsed */
  attempt: number
}

/**
 * live: use a recorded answer when there is one, otherwise call the model.
 * fresh: always call, and record over what was there.
 * replay: never call; a missing recording is an error. This is the CI mode.
 */
export type Mode = 'live' | 'fresh' | 'replay'

export class ReplayMiss extends Error {}

export function cacheKey(call: Call): string {
  const { target, system, prompt, attempt } = call
  return createHash('sha256')
    .update(
      JSON.stringify([
        target.baseUrl,
        target.model,
        target.temperature,
        target.maxTokens ?? null,
        system ?? null,
        prompt,
        attempt,
      ]),
    )
    .digest('hex')
}

export class Recorder {
  constructor(
    private dir: string,
    private mode: Mode,
    private fetcher: typeof fetch = fetch,
  ) {}

  async complete(call: Call): Promise<Completion & { cached: boolean }> {
    const key = cacheKey(call)
    const file = join(this.dir, key.slice(0, 2), `${key}.json`)
    if (this.mode !== 'fresh') {
      try {
        return { ...(JSON.parse(await readFile(file, 'utf8')) as Completion), cached: true }
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
        if (this.mode === 'replay') {
          throw new ReplayMiss(
            `no recording for ${call.target.id} (attempt ${call.attempt + 1}); run once without --replay`,
          )
        }
      }
    }
    const done = await this.call(call)
    await mkdir(join(this.dir, key.slice(0, 2)), { recursive: true })
    await writeFile(file, `${JSON.stringify(done, null, 2)}\n`)
    return { ...done, cached: false }
  }

  private async call({ target, system, prompt }: Call): Promise<Completion> {
    const key = target.apiKeyEnv ? process.env[target.apiKeyEnv] : undefined
    if (target.apiKeyEnv && !key) throw new Error(`${target.id}: ${target.apiKeyEnv} is not set`)
    const messages = [
      ...(system ? [{ role: 'system', content: system }] : []),
      { role: 'user', content: prompt },
    ]
    const t0 = performance.now()
    let res: Response | undefined
    // two retries on 429 and 5xx, the same answer a careful person gives a flaky vendor
    for (let i = 0; i < 3; i++) {
      res = await this.fetcher(`${target.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(key ? { authorization: `Bearer ${key}` } : {}),
        },
        body: JSON.stringify({
          model: target.model,
          messages,
          temperature: target.temperature,
          ...(target.maxTokens ? { max_tokens: target.maxTokens } : {}),
        }),
        signal: AbortSignal.timeout(120_000),
      })
      if (res.status !== 429 && res.status < 500) break
      await new Promise((r) => setTimeout(r, 400 * 2 ** i))
    }
    if (!res?.ok)
      throw new Error(`${target.id}: ${res?.status} ${(await res?.text())?.slice(0, 200)}`)
    const body = (await res.json()) as {
      choices?: { message?: { content?: string } }[]
      usage?: { prompt_tokens?: number; completion_tokens?: number }
    }
    const output = body.choices?.[0]?.message?.content
    if (typeof output !== 'string') throw new Error(`${target.id}: no message in the response`)
    const done: Completion = { output, ms: Math.round(performance.now() - t0) }
    if (body.usage)
      done.tokens = {
        input: body.usage.prompt_tokens ?? 0,
        output: body.usage.completion_tokens ?? 0,
      }
    return done
  }
}
