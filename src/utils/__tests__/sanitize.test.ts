import { sanitize, sanitizeStrict, trimToNull } from '../sanitize.js'

describe('sanitize utilities', () => {
  describe('sanitize', () => {
    it('keeps allowed formatting tags and href attributes', () => {
      const input = '<p>Hello <strong>world</strong> <a href="https://openbeta.io">link</a></p>'
      expect(sanitize(input)).toBe(input)
    })

    it('removes disallowed tags and attributes', () => {
      const input = '<p onclick="alert(1)">Safe<script>alert(1)</script><img src="x"></p>'
      expect(sanitize(input)).toBe('<p>Safe</p>')
    })

    it('removes javascript hrefs', () => {
      const input = '<a href="javascript:alert(1)">click</a>'
      expect(sanitize(input)).not.toContain('javascript:')
    })

    it('allows lists and normalizes line breaks to self-closing br tags', () => {
      expect(sanitize('<ul><li>one</li></ul><ol><li>two</li></ol><br>'))
        .toBe('<ul><li>one</li></ul><ol><li>two</li></ol><br />')
    })
  })

  describe('sanitizeStrict', () => {
    it('strips all tags and trims whitespace', () => {
      expect(sanitizeStrict('  <b>Hello</b> <i>world</i>  ')).toBe('Hello world')
    })

    it('strips script tags along with their contents', () => {
      expect(sanitizeStrict('<script>evil()</script>Title')).toBe('Title')
    })

    it('handles plain text unchanged except trimming', () => {
      expect(sanitizeStrict('  Route name  ')).toBe('Route name')
    })
  })

  describe('trimToNull', () => {
    it('trims non-empty strings', () => {
      expect(trimToNull('  hello  ')).toBe('hello')
    })

    it('returns null for undefined', () => {
      expect(trimToNull(undefined)).toBeNull()
    })

    it('trims whitespace-only strings to an empty string', () => {
      expect(trimToNull('   ')).toBe('')
    })
  })
})
