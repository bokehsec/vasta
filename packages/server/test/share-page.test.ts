// The page a public link shows (share-page.ts): every kind of block and mark the editor makes,
// escaping, links a reader may follow, other objects by title only.
import { describe, expect, it } from 'vitest'
import { builtinTypeId, createBuiltinTypes, newObject, type DocNode, type ObjectRecord, type SystemTypeKey, type ObjectType } from '@vasta/core'
import { notSharedHtml, shareMediaKeys, sharePageHtml, type SharePageInput } from '../src/share-page.ts'

const at = '2026-12-03T15:30:00.000Z'
const types = new Map(createBuiltinTypes('s', at).concat(createBuiltinTypes('t', at)).map((t) => [t.id, t]))
const typeOf = (system: SystemTypeKey, space = 's') => types.get(builtinTypeId(space, system)) as ObjectType
const make = (id: string, system: SystemTypeKey, data: Partial<ObjectRecord> = {}, space = 's') => newObject(typeOf(system, space), data, id, at)

const objects = new Map<string, ObjectRecord>(
  [
    make('friend', 'page', { title: 'A friend' }),
    make('photo', 'image', { title: 'Photo', media: { file: { key: 'a'.repeat(64) + '.png', name: 'p.png', sizeBytes: 9 }, width: 800, height: 600 } }),
    make('list', 'query', { title: 'Open tasks' }),
    make('board', 'whiteboard', { title: 'Board' }),
    make('gone', 'page', { title: 'Gone page', deletedAt: at }),
    make('far', 'page', { title: 'In another space' }, 't'),
  ].map((o) => [o.id, o])
)
const lookup: SharePageInput['lookup'] = (id) => {
  const object = objects.get(id)
  return object ? { object, type: types.get(object.typeId) } : undefined
}

const page = (content: DocNode[], data: Partial<ObjectRecord> = {}) => make('me', 'page', { title: 'Shared', content: { body: { type: 'doc', content } }, ...data })
const render = (content: DocNode[], data: Partial<ObjectRecord> = {}) => {
  const html = sharePageHtml({ object: page(content, data), type: typeOf('page'), sharedBy: 'Mia', code: 'CODE', timeZone: 'America/Toronto', lookup })
  return html.slice(html.indexOf('<div class="doc">') + 17, html.lastIndexOf('</div></article>'))
}
const text = (value: string, marks?: unknown[]): DocNode => ({ type: 'text', text: value, ...(marks ? { marks: marks as never } : {}) })
const p = (...content: DocNode[]): DocNode => ({ type: 'paragraph', content })

describe('shared page', () => {
  it('draws every block the editor makes', () => {
    expect(render([p(text('Hi')), { type: 'paragraph' }])).toBe('<p>Hi</p><p></p>')
    expect(render([{ type: 'heading', attrs: { level: 1 }, content: [text('One')] }, { type: 'heading', attrs: { level: 4 }, content: [text('Four')] }])).toBe('<h2>One</h2><h5>Four</h5>')
    expect(render([{ type: 'bulletList', content: [{ type: 'listItem', content: [p(text('a'))] }] }])).toBe('<ul><li><p>a</p></li></ul>')
    expect(render([{ type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [p(text('c'))] }] }])).toBe('<ol start="3"><li><p>c</p></li></ol>')
    expect(render([{ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [p(text('done'))] }, { type: 'taskItem', attrs: { checked: false }, content: [p(text('open'))] }] }])).toBe(
      '<ul class="tasks"><li class="task done"><span class="box">☑</span><div><p>done</p></div></li><li class="task"><span class="box">☐</span><div><p>open</p></div></li></ul>'
    )
    expect(render([{ type: 'blockquote', content: [p(text('q'))] }])).toBe('<blockquote><p>q</p></blockquote>')
    expect(render([{ type: 'callout', attrs: { icon: { kind: 'emoji', value: '💡' } }, content: [p(text('tip'))] }])).toBe('<div class="callout"><span class="callout-icon">💡</span><div class="callout-body"><p>tip</p></div></div>')
    expect(render([{ type: 'callout', content: [p(text('info'))] }])).toMatch(/^<div class="callout"><span class="callout-icon"><svg [^>]*aria-hidden="true"><path/)
    expect(render([{ type: 'codeBlock', attrs: { language: 'mermaid' }, content: [text('graph TD\n  A --> B<script>')] }])).toBe('<pre><code>graph TD\n  A --&gt; B&lt;script&gt;</code></pre>')
    expect(render([{ type: 'horizontalRule' }])).toBe('<hr>')
    expect(render([{ type: 'details', attrs: { open: true }, content: [{ type: 'detailsSummary', content: [text('More')] }, { type: 'detailsContent', content: [p(text('inside'))] }] }])).toBe('<details open><summary>More</summary><p>inside</p></details>')
    expect(render([{ type: 'details', content: [{ type: 'detailsSummary', content: [text('Closed')] }, { type: 'detailsContent', content: [p(text('x'))] }] }])).toBe('<details><summary>Closed</summary><p>x</p></details>')
    expect(render([{ type: 'group', attrs: { color: 'blue' }, content: [p(text('g'))] }, { type: 'group', attrs: { color: 'red" onclick="x' }, content: [p(text('h'))] }])).toBe('<div class="group tint-blue"><p>g</p></div><div class="group"><p>h</p></div>')
    expect(render([{ type: 'columns', content: [{ type: 'column', attrs: { width: 2 }, content: [p(text('L'))] }, { type: 'column', attrs: { width: '1;color:red' }, content: [p(text('R'))] }] }])).toBe(
      '<div class="columns"><div class="column" style="flex: 2 1 0"><p>L</p></div><div class="column" style="flex: 1 1 0"><p>R</p></div></div>'
    )
    expect(render([{ type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableHeader', attrs: { colspan: 2 }, content: [p(text('H'))] }] }, { type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 1, rowspan: '3' }, content: [p(text('c'))] }] }] }])).toBe(
      '<div class="table"><table><tbody><tr><th colspan="2"><p>H</p></th></tr><tr><td><p>c</p></td></tr></tbody></table></div>'
    )
  })

  it('leaves out templates, unsupported blocks and widgets, and shows what unknown containers hold', () => {
    expect(render([{ type: 'templateIf', content: [{ type: 'templateBranch', content: [p(text('branch'))] }] }, { type: 'unsupported', attrs: { source: '<b>x</b>' } }])).toBe('')
    expect(render([p(text('Hi '), { type: 'templatePlaceholder', attrs: { value: 'date' } })])).toBe('<p>Hi </p>')
    expect(render([{ type: 'widget', attrs: { kind: 'habits' } }])).toBe('<div class="left-out">A widget isn’t shown in the shared view.</div>')
    expect(render([{ type: 'futureBox' as never, content: [p(text('kept'))] }, { type: 'futureAtom' as never }])).toBe('<p>kept</p>')
  })

  it('draws marks, and links only to http, https and mailto', () => {
    expect(render([p(text('b', [{ type: 'bold' }]), text('i', [{ type: 'italic' }]), text('s', [{ type: 'strike' }]), text('u', [{ type: 'underline' }]), text('c', [{ type: 'code' }]))])).toBe(
      '<p><strong>b</strong><em>i</em><s>s</s><u>u</u><code>c</code></p>'
    )
    expect(render([p(text('lit', [{ type: 'highlight', attrs: { color: 'green' } }]), text('x', [{ type: 'highlight', attrs: { color: '"><script>' } }]))])).toBe('<p><mark class="tint-green">lit</mark><mark class="tint-yellow">x</mark></p>')
    expect(render([p(text('site', [{ type: 'link', attrs: { href: 'https://example.com/a?b="c"' } }]))])).toBe(
      '<p><a href="https://example.com/a?b=%22c%22" target="_blank" rel="noopener noreferrer nofollow">site</a></p>'
    )
    expect(render([p(text('mail', [{ type: 'link', attrs: { href: 'mailto:a@b.c' } }]))])).toContain('<a href="mailto:a@b.c"')
    for (const href of ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,<b>', 'vasta://o/friend', 'message://x', '/relative', 'vbscript:x']) {
      expect(render([p(text('bad', [{ type: 'link', attrs: { href } }]))])).toBe('<p>bad</p>')
    }
    expect(render([p(text('a'), { type: 'hardBreak' }, text('b'))])).toBe('<p>a<br>b</p>')
  })

  it('escapes every piece of text', () => {
    const html = sharePageHtml({ object: page([p(text('<script>alert("x")</script> & \'q\''))], { title: '"><script>alert(1)</script>' }), type: typeOf('page'), sharedBy: '<img src=x onerror=alert(1)>', code: 'CODE', lookup })
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img src=x')
    expect(html).toContain('<title>&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;</title>')
    expect(html).toContain('<h1>&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;</h1>')
    expect(html).toContain('<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;q&#39;</p>')
    expect(html).toContain('Shared by &lt;img src=x onerror=alert(1)&gt; · updated 3 Dec 2026')
    expect(render([{ type: 'callout', attrs: { icon: { kind: 'emoji', value: '<b>' } }, content: [p()] }])).toContain('<span class="callout-icon">&lt;b&gt;</span>')
    expect(render([{ type: 'callout', attrs: { icon: { kind: 'icon', value: 'ph:"onload' } }, content: [p()] }])).toBe('<div class="callout"><div class="callout-body"><p></p></div></div>')
  })

  it('names other objects by title only, never as links', () => {
    const mention = (objectId: string, label = 'stored label') => p({ type: 'mention', attrs: { objectId, label } })
    expect(render([mention('friend')])).toBe('<p><span class="mention">A friend</span></p>')
    expect(render([mention('gone')])).toBe('<p><span class="mention">stored label</span></p>')
    expect(render([mention('far')])).toBe('<p><span class="mention">stored label</span></p>')
    expect(render([mention('missing', '')])).toBe('<p></p>')
    expect(render([mention('missing', '<i>x</i>')])).toBe('<p><span class="mention">&lt;i&gt;x&lt;/i&gt;</span></p>')
    const embed = (objectId: string, attrs: Record<string, unknown> = {}): DocNode => ({ type: 'objectEmbed', attrs: { objectId, ...attrs } })
    expect(render([embed('friend')])).toBe('<div class="card">A friend</div>')
    expect(render([embed('friend', { display: 'block', blockId: 'abc' })])).toBe('<div class="card">A friend</div>')
    expect(render([embed('list')])).toBe('<div class="left-out">A list from Vasta isn’t shown in the shared view.</div>')
    expect(render([embed('board')])).toBe('<div class="left-out">A whiteboard isn’t shown in the shared view.</div>')
    expect(render([embed('photo')])).toBe(`<figure class="picture"><img src="/s/CODE/media/${'a'.repeat(64)}.png" alt="" width="800" height="600"></figure>`)
    expect(render([embed('gone'), embed('far'), embed('missing')])).toBe('')
  })

  it('shows a stored cover, the object’s own picture, and lists exactly those files', () => {
    const cover = `${'c'.repeat(64)}.jpg`
    const input: SharePageInput = { object: page([{ type: 'objectEmbed', attrs: { objectId: 'photo' } }], { coverUrl: `/media/${cover}` }), type: typeOf('page'), sharedBy: 'Mia', code: 'CODE', lookup }
    expect(sharePageHtml(input)).toContain(`<div class="cover"><img src="/s/CODE/media/${cover}" alt=""></div>`)
    expect([...shareMediaKeys(input)].sort()).toEqual([`${'a'.repeat(64)}.png`, cover])
    // An outside cover is not loaded: the reader should not call others.
    expect(sharePageHtml({ ...input, object: { ...input.object, coverUrl: 'https://example.com/c.png' } })).not.toContain('example.com')
    const own = objects.get('photo')!
    const image = sharePageHtml({ object: own, type: typeOf('image'), sharedBy: 'Mia', code: 'CODE', lookup })
    expect(image).toContain(`<figure class="picture"><img src="/s/CODE/media/${'a'.repeat(64)}.png" alt="" width="800" height="600"></figure><h1>Photo</h1>`)
  })

  it('has the page’s shell: robots, viewport, a daily note’s day, Untitled, the footer', () => {
    const html = sharePageHtml({ object: page([], { title: '  ' }), type: typeOf('page'), sharedBy: 'Mia', code: 'CODE' })
    expect(html).toContain('<meta name="robots" content="noindex,nofollow">')
    expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">')
    expect(html).toContain('<h1>Untitled</h1>')
    expect(html).toContain('Shared from Vasta · read-only')
    expect(html).not.toMatch(/<script/i)
    const daily = make('d', 'daily-note', { title: 'whatever', date: { start: '2026-12-01', resolution: 'day' } as never })
    expect(sharePageHtml({ object: daily, type: typeOf('daily-note'), sharedBy: 'Mia', code: 'CODE' })).toContain('<h1>2026-12-01</h1>')
    expect(notSharedHtml()).toContain('<p>This page is no longer shared.</p>')
  })
})
