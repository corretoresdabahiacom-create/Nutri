import type { ReactNode } from 'react'

/** Renderizador mínimo de Markdown (títulos, listas, tabelas, citação, negrito/código). Sem HTML bruto: tudo vira nós React. */
const inline = (s: string, vars: Record<string, string>): ReactNode[] => {
  const t = s.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? '[a preencher]')
  return t.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean).map((p, i) =>
    p.startsWith('**') ? <b key={i}>{p.slice(2, -2)}</b> : p.startsWith('`') ? <code key={i}>{p.slice(1, -1)}</code> : <span key={i}>{p}</span>)
}
export function Md({ src, vars = {} }: { src: string; vars?: Record<string, string> }) {
  const lines = src.split('\n'), out: ReactNode[] = []
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (!l.trim()) continue
    if (l.startsWith('# ')) out.push(<h1 key={i}>{inline(l.slice(2), vars)}</h1>)
    else if (l.startsWith('## ')) out.push(<h2 key={i}>{inline(l.slice(3), vars)}</h2>)
    else if (l.startsWith('> ')) out.push(<p key={i} className="warnbox">{inline(l.slice(2), vars)}</p>)
    else if (l.startsWith('- ')) {
      const items: string[] = []
      while (i < lines.length && lines[i].startsWith('- ')) items.push(lines[i++].slice(2))
      i--; out.push(<ul key={i}>{items.map((x, j) => <li key={j}>{inline(x, vars)}</li>)}</ul>)
    } else if (l.startsWith('|')) {
      const rows: string[][] = []
      while (i < lines.length && lines[i].startsWith('|')) { if (!/^\|[\s|:-]+\|$/.test(lines[i])) rows.push(lines[i].split('|').slice(1, -1).map((c) => c.trim())); i++ }
      i--; out.push(<div className="tw" key={i}><table><thead><tr>{rows[0].map((c, j) => <th key={j}>{inline(c, vars)}</th>)}</tr></thead>
        <tbody>{rows.slice(1).map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k}>{inline(c, vars)}</td>)}</tr>)}</tbody></table></div>)
    } else out.push(<p key={i}>{inline(l, vars)}</p>)
  }
  return <>{out}</>
}
