import test from 'node:test'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { readFile, access, readdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const output = join(root, 'out')
const baseline = JSON.parse(await readFile(join(import.meta.dirname, 'fixtures/content-baseline.json'), 'utf8'))
const decode = value => value.replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
const text = html => decode(html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, ' ')).replaceAll('needs — powered', 'needs, powered').replaceAll('incubators — developed by Embrace Global — are', 'incubators, developed by Embrace Global, are').replace(/\s+([,:;.])/g, '$1').replace(/\s+/g, ' ').trim()
const attrs = (html, name) => [...html.matchAll(new RegExp(`\\b${name}="([^"]*)"`, 'g'))].map(m => decode(m[1]))

for (const [route, source] of Object.entries(baseline)) {
  test(`${route} preserves content, destinations, metadata and local media`, async () => {
    const html = await readFile(join(output, route, 'index.html'), 'utf8')
    const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)?.[1]
    assert.ok(main, 'Rendered main content')
    assert.equal((main.match(/<h1\b/g) || []).length, 1)
    for (const paragraph of source.paragraphs) assert.ok(text(main).includes(text(paragraph)), `Missing source paragraph: ${paragraph}`)
    assert.ok(!/—|&mdash;|&#(?:8212|x2014);|\\u2014/i.test(html), 'No em dashes in copy, metadata, or image descriptions')
    const hrefs = attrs(html, 'href')
    for (const href of source.links) assert.ok(hrefs.includes(href), `Missing destination: ${href}`)
    assert.ok(html.includes(`rel="canonical" href="https://www.saarahsfund.com${route}"`), 'Canonical URL')
    assert.ok(!html.includes('noindex'), 'Production must be indexable')
    assert.ok(!html.includes('chatgpt.site') && !hrefs.some(href => /^\/(?:design-)?concepts(?:[/?#]|$)/.test(href)), 'No preview-only destinations')
    assert.ok(!/\b(?:view|show) design concepts\b/i.test(text(html)), 'No design-review controls')
    assert.ok(!/style="[^"]*opacity:0/.test(main), 'Initial page content must not wait for JavaScript to become visible')
    for (const src of attrs(html, 'src').concat(attrs(html, 'poster'))) {
      if (!src.startsWith('/')) continue
      await access(join(output, decodeURIComponent(src.split('?')[0])))
    }
    for (const href of hrefs.filter(h => h.startsWith('/'))) {
      const destination = decodeURIComponent(href.split(/[?#]/)[0])
      await access(join(output, destination))
    }
  })
}

test('approved palette is included in production CSS', async () => {
  const files = await readdir(join(output, '_next/static/css'))
  const css = (await Promise.all(files.filter(f=>f.endsWith('.css')).map(f=>readFile(join(output, '_next/static/css', f),'utf8')))).join('')
  assert.ok(/#fbeef1/i.test(css), "Blush token")
  assert.ok(/#52283e/i.test(css), "Plum token")
  assert.ok(/#9b3658/i.test(css), "Raspberry token")
})

test('production package contains no concept gallery or mockup images', async () => {
  const files = await readdir(output, { recursive: true })
  const reviewAssets = files.filter(file => /(?:^|[/\\])(?:concepts|design-concepts)(?:[/\\]|$)|(?:a-blush-plum|b-pink-navy|c-rose-sage)\.png$/i.test(file))
  assert.deepEqual(reviewAssets, [], 'Do not ship archived design concepts')
})

// Byte-for-byte comparison against the original public assets captured before redesign.
test('original photographs, documents and videos are unchanged', async () => {
  const media = JSON.parse(await readFile(join(import.meta.dirname, 'fixtures/media-baseline.json'), 'utf8'))
  for (const [asset, expected] of Object.entries(media)) {
    const bytes = await readFile(join(output, asset))
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, asset)
  }
})

// Confirmed by Talib on 8 and 19 October 2026; campaign destinations are distinct.
test('Gaza and Sudan each show the three confirmed donation links', async () => {
  const campaigns = JSON.parse(await readFile(join(import.meta.dirname, 'fixtures/donation-links.json'), 'utf8'))
  for (const [route, campaign] of [['/', 'gaza'], ['/gaza-incubator-appeal/', 'gaza'], ['/sudan-incubator-appeal/', 'sudan']]) {
    const html = await readFile(join(output, route, 'index.html'), 'utf8')
    const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)[1]
    const links = [...main.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)]
      .filter(match => /^Donate via /.test(text(match[2])))
      .map(match => ({ label: text(match[2]), href: decode(match[1]) }))
    const unique = [...new Map(links.map(link => [link.href, link])).values()]
    assert.deepEqual(unique, campaigns[campaign], route)
  }
  for (const file of (await readdir(output, { recursive: true })).filter(file => file.endsWith('.html'))) {
    assert.ok(!attrs(await readFile(join(output, file), 'utf8'), 'href').some(href => /paypal|kindlink/i.test(href)), `Retired donation link in ${file}`)
  }
})

test('homepage shows the thank-you video and Sudan retains both project videos', async () => {
  const home = await readFile(join(output, 'index.html'), 'utf8')
  const players = [...home.matchAll(/<(video|iframe)\b[^>]*>/g)]
  assert.deepEqual(players.map(player => player[1]), ['video', 'video', 'video'])
  assert.ok(home.includes('src="/videos/embrace-thank-you-subtitled.mp4"'))
  assert.ok(!home.includes('Ny8_nsc-rL4'))
  const supplied = await readFile(join(root, 'public/videos/embrace-thank-you-subtitled.mp4'))
  const exported = await readFile(join(output, 'videos/embrace-thank-you-subtitled.mp4'))
  assert.deepEqual(exported, supplied)
  assert.ok(!home.includes('/videos/embraceglobal.mp4'), 'Sudan film belongs on the Sudan appeal')
  const sudan = await readFile(join(output, 'sudan-incubator-appeal/index.html'), 'utf8')
  assert.ok(sudan.includes('src="/videos/embraceglobal.mp4"'))
  assert.ok(sudan.includes('src="/videos/dongola-hospital-feedback.mp4"'))
})
