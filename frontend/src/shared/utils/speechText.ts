export function stripSpeechText(markdown: string): string {
  if (typeof document === 'undefined') return markdown.replace(/[`*_>#\[\]()]/g, '').replace(/\s+/g, ' ').trim()
  const template = document.createElement('template')
  template.innerHTML = markdown
  template.content.querySelectorAll('pre, code, img').forEach((node) => node.remove())
  return (template.content.textContent ?? '').replace(/\s+/g, ' ').trim()
}

export function takeSpeechSentences(input: string, flush = false): { sentences: string[]; remainder: string } {
  let text = input
  const sentences: string[] = []
  let start = 0
  for (let index = 0; index < text.length; index += 1) {
    if (!/[。！？；.!?;\n]/.test(text[index])) continue
    const sentence = text.slice(start, index + 1).trim()
    if (sentence) sentences.push(sentence)
    start = index + 1
  }
  const remainder = text.slice(start).trim()
  if (flush && remainder) return { sentences: [...sentences, remainder], remainder: '' }
  return { sentences, remainder }
}
