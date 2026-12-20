import { House } from 'lucide-react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { repoLucideSvg } from '../../../../shared/repository/appearance/repo-lucide-svg'
import { getRepoLucideIconOptions } from './repo-icon'

it('draws every icon of the picker as lucide-react does', () => {
  const drawings = [...getRepoLucideIconOptions(), { name: 'House', icon: House }]
  expect(drawings).toHaveLength(21)
  for (const { name, icon } of drawings) {
    const rendered = renderToStaticMarkup(createElement(icon))
      .replace(/ (?:class|aria-hidden)="[^"]*"/g, '')
      .replace(/><\/(?:path|rect|circle|line|polyline|ellipse)>/g, '/>')
    expect(repoLucideSvg(name)).toEqual({ name, svg: rendered })
  }
})
