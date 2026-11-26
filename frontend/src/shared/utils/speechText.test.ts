import { describe, expect, it } from 'vitest'
import { takeSpeechSentences } from './speechText'

describe('takeSpeechSentences', () => {
  it('returns only complete punctuation-delimited sentences and keeps partial remainder', () => {
    expect(takeSpeechSentences('你好。第二句还')).toEqual({ sentences: ['你好。'], remainder: '第二句还' })
  })
  it('flushes a final remainder only when explicitly requested', () => {
    expect(takeSpeechSentences('你好。最后一句', true)).toEqual({ sentences: ['你好。', '最后一句'], remainder: '' })
  })
})
